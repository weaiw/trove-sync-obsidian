// Persisted store of which article ids we've already written.
// Lives at `<subfolder>/_meta/sync_state.json` inside the vault.
//
// Why store this AND scan frontmatter? Either signal alone marks an article
// as "already synced":
//   - sync_state.json present → file may have been deleted by user (don't resync)
//   - frontmatter trove_id found in vault → sync_state.json may have been lost
//     (don't overwrite the existing file)
//
// See backend/app/services/obsidian_writer.py — same semantics.
import { App, normalizePath, TFile } from "obsidian";
import { SyncStateFile } from "./types";

const FRONTMATTER_ID_RE = /^trove_id:\s*([0-9a-fA-F-]{20,})\s*$/m;

export class SyncStateStore {
  private statePath: string;

  constructor(private app: App, subfolder: string) {
    this.statePath = normalizePath(`${subfolder}/_meta/sync_state.json`);
  }

  async load(): Promise<SyncStateFile> {
    if (await this.app.vault.adapter.exists(this.statePath)) {
      try {
        const raw = await this.app.vault.adapter.read(this.statePath);
        const parsed = JSON.parse(raw) as Partial<SyncStateFile>;
        return {
          version: parsed.version ?? 1,
          last_sync_at: parsed.last_sync_at ?? null,
          synced: parsed.synced ?? {},
        };
      } catch (e) {
        console.warn("Trove AI: sync_state.json corrupt, starting fresh", e);
      }
    }
    return { version: 1, last_sync_at: null, synced: {} };
  }

  async save(state: SyncStateFile): Promise<void> {
    const dir = this.statePath.substring(0, this.statePath.lastIndexOf("/"));
    if (!(await this.app.vault.adapter.exists(dir))) {
      await this.app.vault.adapter.mkdir(dir);
    }
    await this.app.vault.adapter.write(
      this.statePath,
      JSON.stringify(state, null, 2)
    );
  }

  /** Walk vault under `subfolder`, return set of trove_id values found in
   *  the frontmatter of any .md file. Cheap defense against losing sync_state. */
  async scanExistingIds(subfolder: string): Promise<Set<string>> {
    const found = new Set<string>();
    const root = normalizePath(subfolder);
    if (!(await this.app.vault.adapter.exists(root))) return found;

    const stack: string[] = [root];
    while (stack.length) {
      const cur = stack.pop()!;
      let listing: { files: string[]; folders: string[] };
      try {
        listing = await this.app.vault.adapter.list(cur);
      } catch {
        continue;
      }
      for (const sub of listing.folders) stack.push(sub);
      for (const f of listing.files) {
        if (!f.endsWith(".md")) continue;
        try {
          const text = await this.app.vault.adapter.read(f);
          // Only scan the first ~2KB — frontmatter is at the top.
          const head = text.slice(0, 2048);
          const m = FRONTMATTER_ID_RE.exec(head);
          if (m) found.add(m[1]);
        } catch {
          // ignore unreadable
        }
      }
    }
    return found;
  }
}
