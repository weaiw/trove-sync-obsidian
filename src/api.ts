// Thin wrapper around /api/sync/* using Obsidian's requestUrl (CORS-bypassing).
import { requestUrl } from "obsidian";
import { SyncArticlesResponse, SyncStats, SyncUpdateResponse } from "./types";

export class TroveClient {
  constructor(private upstream: string, private token: string) {
    this.upstream = this.upstream.replace(/\/+$/, "");
  }

  private headers() {
    return {
      Authorization: `Bearer ${this.token}`,
      "Content-Type": "application/json",
    };
  }

  async getStats(): Promise<SyncStats> {
    const r = await requestUrl({
      url: `${this.upstream}/api/sync/stats`,
      method: "GET",
      headers: this.headers(),
      throw: false,
    });
    if (r.status >= 400) {
      throw new Error(this._formatError(r.status, r.text));
    }
    return r.json as SyncStats;
  }

  async listArticles(opts: {
    since?: string | null;
    cursor?: string | null;
    limit?: number;
  }): Promise<SyncArticlesResponse> {
    const params = new URLSearchParams();
    if (opts.since) params.set("since", opts.since);
    if (opts.cursor) params.set("cursor", opts.cursor);
    params.set("limit", String(opts.limit ?? 200));
    const r = await requestUrl({
      url: `${this.upstream}/api/sync/articles?${params.toString()}`,
      method: "GET",
      headers: this.headers(),
      throw: false,
    });
    if (r.status >= 400) {
      throw new Error(this._formatError(r.status, r.text));
    }
    return r.json as SyncArticlesResponse;
  }

  /** 回写本地编辑(双向同步)。返回 status 让调用方区分 409 冲突 / 其它失败。 */
  async updateArticle(
    id: string,
    payload: { title?: string; clean_content?: string; base_updated_at?: string | null }
  ): Promise<{ status: number; json: SyncUpdateResponse | null; text: string }> {
    const r = await requestUrl({
      url: `${this.upstream}/api/sync/articles/${id}`,
      method: "PATCH",
      headers: this.headers(),
      body: JSON.stringify(payload),
      throw: false,
    });
    return {
      status: r.status,
      json: r.status < 400 ? (r.json as SyncUpdateResponse) : null,
      text: r.text,
    };
  }

  private _formatError(status: number, text: string): string {
    if (status === 401) return "Token 已被撤销或失效，请到网页 设置 → Obsidian 备份 重新生成";
    try {
      const j = JSON.parse(text);
      return j.detail || `HTTP ${status}`;
    } catch {
      return `HTTP ${status}: ${text.slice(0, 120)}`;
    }
  }
}
