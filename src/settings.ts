import { App, PluginSettingTab, Setting, Notice } from "obsidian";
import TroveSyncPlugin from "./main";

export class TroveSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: TroveSyncPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Trove AI Sync" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text:
        "把 Trove AI 知识库的文章一次性同步到本仓库。每篇文章只同步一次，之后服务端 AI 重处理 / 本地 Obsidian 编辑都不会被覆盖。",
    });

    new Setting(containerEl)
      .setName("服务器地址")
      .setDesc("Trove AI 后端的访问地址，例如 http://trove.yourdomain.com")
      .addText((t) =>
        t
          .setPlaceholder("http://trove.yourdomain.com")
          .setValue(this.plugin.settings.upstreamUrl)
          .onChange(async (v) => {
            this.plugin.settings.upstreamUrl = v.trim().replace(/\/+$/, "");
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("同步 Token")
      .setDesc(
        "在网页 Trove AI 的 设置 → Obsidian 备份 → 生成本地同步 Token 中获取。一年有效。"
      )
      .addText((t) => {
        t.inputEl.type = "password";
        t.setPlaceholder("eyJ...")
          .setValue(this.plugin.settings.token)
          .onChange(async (v) => {
            this.plugin.settings.token = v.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("文件夹")
      .setDesc("vault 根目录下用于存放 Trove AI 文章的子目录")
      .addText((t) =>
        t
          .setPlaceholder("Trove")
          .setValue(this.plugin.settings.subfolder)
          .onChange(async (v) => {
            this.plugin.settings.subfolder = v.trim() || "Trove";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("自动同步间隔（秒）")
      .setDesc("0 = 仅手动同步；建议 300 (5 分钟)")
      .addText((t) =>
        t
          .setPlaceholder("300")
          .setValue(String(this.plugin.settings.intervalSeconds))
          .onChange(async (v) => {
            const n = parseInt(v, 10);
            this.plugin.settings.intervalSeconds = isNaN(n) || n < 0 ? 0 : n;
            await this.plugin.saveSettings();
            this.plugin.restartLoop();
          })
      );

    new Setting(containerEl)
      .setName("启用自动同步")
      .setDesc("关掉只保留 command palette 里的手动 Sync Now")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.enabled).onChange(async (v) => {
          this.plugin.settings.enabled = v;
          await this.plugin.saveSettings();
          this.plugin.restartLoop();
        })
      );

    new Setting(containerEl)
      .setName("回写本地修改（双向同步）")
      .setDesc(
        "开启后,你在 Obsidian 里改过的文章「正文」和标题会回写到 Trove AI。若服务器在你编辑期间也变过,会判为冲突并跳过(保留服务器版本)。摘要/标签不回写。"
      )
      .addToggle((t) =>
        t.setValue(this.plugin.settings.pushLocalEdits).onChange(async (v) => {
          this.plugin.settings.pushLocalEdits = v;
          await this.plugin.saveSettings();
        })
      );

    // Stats / actions
    containerEl.createEl("h3", { text: "状态与操作" });

    const statsDiv = containerEl.createDiv({ cls: "trove-stat-row" });
    statsDiv.createSpan({
      text: `已同步：${this.plugin.settings.totalSynced} 篇`,
    });
    statsDiv.createSpan({
      text: `上次同步：${this.plugin.settings.lastSyncAt ?? "从未"}`,
    });

    new Setting(containerEl)
      .setName("立即同步一次")
      .setDesc("拉取所有尚未同步的文章，写入本仓库")
      .addButton((b) =>
        b
          .setButtonText("Sync Now")
          .setCta()
          .onClick(async () => {
            b.setDisabled(true).setButtonText("同步中…");
            try {
              const s = await this.plugin.runOnce();
              new Notice(
                `Trove AI: 写入 ${s.written}, 回写 ${s.pushed}` +
                  (s.conflicts ? `, 冲突 ${s.conflicts}` : "")
              );
              this.display();
            } catch (e: any) {
              new Notice(`同步失败: ${e?.message ?? e}`, 8000);
            } finally {
              b.setDisabled(false).setButtonText("Sync Now");
            }
          })
      );

    new Setting(containerEl)
      .setName("测试连接")
      .setDesc("调用 /api/sync/stats，验证服务器 + token 是否可用")
      .addButton((b) =>
        b.setButtonText("测试").onClick(async () => {
          try {
            const stats = await this.plugin.testConnection();
            new Notice(
              `服务器可达 ✓ 你账户共 ${stats.total_articles} 篇 (${stats.eligible_articles} 篇可同步)`
            );
          } catch (e: any) {
            new Notice(`连接失败: ${e?.message ?? e}`, 8000);
          }
        })
      );
  }
}
