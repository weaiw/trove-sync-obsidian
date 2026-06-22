import { Plugin, Notice } from "obsidian";
import { DEFAULT_SETTINGS, PluginSettings, SyncStats } from "./types";
import { TroveClient } from "./api";
import { SyncStateStore } from "./sync_state";
import { writeArticle, computeFilename } from "./writer";
import { parseNote } from "./parse";
import { TroveSettingTab } from "./settings";

export default class TroveSyncPlugin extends Plugin {
  settings!: PluginSettings;
  private loopHandle: number | null = null;
  private running = false;
  private statusBar: HTMLElement | null = null;

  async onload() {
    await this.loadSettings();

    this.statusBar = this.addStatusBarItem();
    this.statusBar.addClass("trove-status-bar");
    this.updateStatusBar("idle");

    this.addSettingTab(new TroveSettingTab(this.app, this));

    this.addCommand({
      id: "trove-sync-now",
      name: "Sync Now (Trove AI)",
      callback: async () => {
        try {
          const s = await this.runOnce();
          new Notice(
            `Trove AI: 写入 ${s.written}, 回写 ${s.pushed}` +
              (s.conflicts ? `, 冲突 ${s.conflicts}(服务器较新已跳过)` : "")
          );
        } catch (e: any) {
          new Notice(`Trove AI 同步失败: ${e?.message ?? e}`, 8000);
        }
      },
    });

    this.addCommand({
      id: "trove-test-connection",
      name: "Test Connection (Trove AI)",
      callback: async () => {
        try {
          const s = await this.testConnection();
          new Notice(
            `Trove AI 可达 ✓ ${s.total_articles} 篇 (${s.eligible_articles} 可同步)`
          );
        } catch (e: any) {
          new Notice(`Trove AI 连接失败: ${e?.message ?? e}`, 8000);
        }
      },
    });

    this.restartLoop();
  }

  onunload() {
    this.stopLoop();
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  private updateStatusBar(state: "idle" | "syncing" | "ok" | "error", detail?: string) {
    if (!this.statusBar) return;
    const labels: Record<string, string> = {
      idle: "Trove AI: 未配置",
      syncing: "Trove AI: 同步中…",
      ok: `Trove AI: ${detail ?? "已同步"}`,
      error: `Trove AI: ${detail ?? "错误"}`,
    };
    this.statusBar.setText(labels[state]);
  }

  private buildClient(): TroveClient {
    if (!this.settings.upstreamUrl) throw new Error("服务器地址未配置");
    if (!this.settings.token) throw new Error("Token 未配置");
    return new TroveClient(this.settings.upstreamUrl, this.settings.token);
  }

  async testConnection(): Promise<SyncStats> {
    return this.buildClient().getStats();
  }

  /** One full sweep — pull all not-yet-synced articles, write them. */
  async runOnce(): Promise<{ pulled: number; written: number; skipped: number; pushed: number; conflicts: number }> {
    if (this.running) {
      throw new Error("已经在同步中，请稍候");
    }
    this.running = true;
    this.updateStatusBar("syncing");

    const subfolder = this.settings.subfolder || "Trove";
    const store = new SyncStateStore(this.app, subfolder);
    const state = await store.load();

    // Union with frontmatter scan — defends against accidental sync_state.json loss
    try {
      const scanned = await store.scanExistingIds(subfolder);
      for (const sid of scanned) {
        if (!state.synced[sid]) {
          state.synced[sid] = {
            file: "(discovered-via-scan)",
            synced_at: new Date().toISOString(),
          };
        }
      }
    } catch (e) {
      console.warn("Trove AI: frontmatter scan failed (non-fatal):", e);
    }

    const idToFilename = new Map<string, string>();
    for (const [sid, info] of Object.entries(state.synced)) {
      idToFilename.set(sid, (info.file || "").split("/").pop() || "");
    }

    const client = this.buildClient();
    let pulled = 0,
      written = 0,
      skipped = 0;
    let cursor: string | null = null;
    let serverTime: string | null = null;

    try {
      while (true) {
        const page = await client.listArticles({
          since: this.settings.lastSyncServerTime,
          cursor,
          limit: 200,
        });
        serverTime = page.server_time || serverTime;
        const arts = page.articles || [];
        pulled += arts.length;

        // Pre-compute filenames for this batch so wikilinks inside the batch resolve
        for (const a of arts) {
          if (!idToFilename.has(a.id)) {
            idToFilename.set(a.id, computeFilename(a));
          }
        }

        for (const a of arts) {
          if (state.synced[a.id]) {
            skipped++;
            continue;
          }
          try {
            const rel = await writeArticle(this.app, subfolder, a, idToFilename);
            state.synced[a.id] = {
              file: rel,
              synced_at: new Date().toISOString(),
              server_updated_at: a.updated_at,
            };
            written++;
          } catch (e) {
            console.error("Trove AI: write failed", a.id, e);
          }
        }

        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }

      // ── Push 阶段:把本地改动回写到服务器(双向同步)──────────────────
      let pushed = 0;
      let conflicts = 0;
      if (this.settings.pushLocalEdits) {
        for (const [id, info] of Object.entries(state.synced)) {
          const rel = info.file;
          if (!rel || rel === "(discovered-via-scan)") continue;
          let stat: { mtime: number } | null = null;
          try {
            stat = (await this.app.vault.adapter.stat(rel)) as any;
          } catch {
            continue;
          }
          if (!stat) continue;
          const syncedMs = info.synced_at ? Date.parse(info.synced_at) : 0;
          // 3s 容差:刚写入的文件 mtime≈synced_at,避免误判为"本地改动"
          if (!(stat.mtime > syncedMs + 3000)) continue;

          let rawMd: string;
          try {
            rawMd = await this.app.vault.adapter.read(rel);
          } catch {
            continue;
          }
          const parsed = parseNote(rawMd);
          if (!parsed.id || parsed.id !== id) continue; // 防呆:id 对不上不回写

          const base = info.server_updated_at || parsed.updatedAt || null;
          try {
            const res = await client.updateArticle(id, {
              title: parsed.title || undefined,
              clean_content: parsed.content,
              base_updated_at: base,
            });
            if (res.status === 409) {
              conflicts++;
              console.warn("Trove: 回写冲突(服务器较新),跳过", rel);
              continue;
            }
            if (res.status >= 400) {
              console.error("Trove: 回写失败", rel, res.text?.slice(0, 160));
              continue;
            }
            if (res.json?.updated_at) info.server_updated_at = res.json.updated_at;
            info.synced_at = new Date().toISOString();
            pushed++;
          } catch (e) {
            console.error("Trove: 回写异常", rel, e);
          }
        }
      }

      if (serverTime) state.last_sync_at = serverTime;
      await store.save(state);

      this.settings.totalSynced = Object.keys(state.synced).length;
      this.settings.lastSyncAt = new Date().toISOString();
      this.settings.lastSyncServerTime = serverTime;
      await this.saveSettings();

      this.updateStatusBar("ok", `+${written} 篇` + (pushed ? ` ↑${pushed}` : ""));
      return { pulled, written, skipped, pushed, conflicts };
    } catch (e: any) {
      this.updateStatusBar("error", e?.message ?? "失败");
      throw e;
    } finally {
      this.running = false;
    }
  }

  restartLoop() {
    this.stopLoop();
    if (!this.settings.enabled) {
      this.updateStatusBar("idle");
      return;
    }
    if (!this.settings.upstreamUrl || !this.settings.token) {
      this.updateStatusBar("idle");
      return;
    }
    const intervalMs = Math.max(60, this.settings.intervalSeconds) * 1000;
    // Kick off first run shortly after enable (5s delay so settings UI doesn't hang)
    this.loopHandle = window.setTimeout(async function tick(this: TroveSyncPlugin) {
      try {
        await this.runOnce();
      } catch (e) {
        console.error("Trove AI auto-sync error:", e);
      }
      if (this.settings.enabled) {
        this.loopHandle = window.setTimeout(
          tick.bind(this),
          Math.max(60, this.settings.intervalSeconds) * 1000
        );
      }
    }.bind(this), 5000);
    // Register so Obsidian clears it on plugin unload
    this.register(() => this.stopLoop());
    this.updateStatusBar("ok", "已启用");
  }

  stopLoop() {
    if (this.loopHandle !== null) {
      window.clearTimeout(this.loopHandle);
      this.loopHandle = null;
    }
  }
}
