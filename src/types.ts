// Shared types between API + writer.

export interface PluginSettings {
  upstreamUrl: string;         // e.g. http://trove.yourdomain.com
  token: string;               // long-lived sync JWT from /settings
  subfolder: string;           // under vault root, default "Trove"
  intervalSeconds: number;     // 0 = manual only, else auto-poll
  enabled: boolean;
  pushLocalEdits: boolean;     // 双向:把本地改动回写到服务器
  lastSyncAt: string | null;   // ISO; persisted across restarts
  lastSyncServerTime: string | null;  // server `server_time` from last response
  totalSynced: number;         // counter shown in settings
}

export const DEFAULT_SETTINGS: PluginSettings = {
  upstreamUrl: "",
  token: "",
  subfolder: "Trove",
  intervalSeconds: 300,
  enabled: false,
  pushLocalEdits: true,
  lastSyncAt: null,
  lastSyncServerTime: null,
  totalSynced: 0,
};

export interface SyncUpdateResponse {
  id: string;
  updated_at: string;
  changed: boolean;
  reembedded: boolean;
}

export interface SyncArticle {
  id: string;
  title: string;
  summary?: string;
  key_points: string[];
  tags: string[];
  author?: string;
  source_url?: string;
  source_platform?: string;
  content_type: string;
  clean_content: string;
  folder_path?: string;
  related_article_ids: string[];
  reading_time: number;
  created_at: string;
  updated_at: string;
}

export interface SyncArticlesResponse {
  articles: SyncArticle[];
  next_cursor: string | null;
  server_time: string;
}

export interface SyncStats {
  total_articles: number;
  eligible_articles: number;
}

export interface SyncStateFile {
  version: number;
  last_sync_at: string | null;
  synced: Record<string, { file: string; synced_at: string; server_updated_at?: string }>;
}
