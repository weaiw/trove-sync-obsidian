// Mirror of backend services/obsidian_writer.py. Writes one .md per article.
import { App, normalizePath } from "obsidian";
import { SyncArticle } from "./types";

const PLATFORM_FOLDER: Record<string, string> = {
  zhihu: "知乎",
  toutiao: "头条",
  douyin: "抖音",
  xiaohongshu: "小红书",
  xhs: "小红书",
  bilibili: "B站",
  wechat: "公众号",
  weixin: "公众号",
  note: "笔记",
  spark: "Spark",
  pdf: "上传",
  word: "上传",
  excel: "上传",
  powerpoint: "上传",
  image: "上传",
  text: "上传",
  web: "上传",
  epub: "上传",
  markdown: "上传",
  upload: "上传",
};
const DEFAULT_FOLDER = "其他";

function resolveSubfolder(platform: string | undefined): string {
  if (!platform) return DEFAULT_FOLDER;
  return PLATFORM_FOLDER[platform.toLowerCase()] ?? DEFAULT_FOLDER;
}

/** Keep the ORIGINAL title — only strip chars that filesystems forbid.
 *  Collapse whitespace runs to a single space so Obsidian shows the title
 *  cleanly as the file name. */
function slugifyForFilename(s: string, maxLen = 120): string {
  if (!s) return "";
  let out = s.replace(/[\\\/:\*\?"<>\|\n\r\t]+/g, " ");
  out = out.replace(/\s+/g, " ").trim();
  return out.slice(0, maxLen);
}

function yamlEscape(s: string | undefined | null): string {
  if (s == null) return "";
  return String(s)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\n\r]/g, " ");
}

function yamlList(items: string[]): string {
  const cleaned = items.map((x) =>
    String(x).replace(/\n/g, " ").replace(/\[/g, "(").replace(/\]/g, ")")
  );
  return `[${cleaned.join(", ")}]`;
}

/** Filename is just the original title. Collisions get a ` (2)` / ` (3)` suffix
 *  at write time. Empty-title articles fall back to a short id-based name. */
export function computeFilename(article: SyncArticle): string {
  const title = slugifyForFilename(article.title || "");
  if (title) return `${title}.md`;
  const id8 = article.id.replace(/-/g, "").slice(0, 8);
  return `trove-${id8}.md`;
}

function nextCollisionFilename(baseName: string, n: number): string {
  return baseName.endsWith(".md")
    ? `${baseName.slice(0, -3)} (${n}).md`
    : `${baseName} (${n}).md`;
}

function relatedWikilinks(
  relatedIds: string[],
  idToFilename: Map<string, string>
): string[] {
  return relatedIds.map((rid) => {
    const fname = idToFilename.get(rid);
    if (fname) {
      const link = fname.endsWith(".md") ? fname.slice(0, -3) : fname;
      return `- [[${link}]]`;
    }
    return `- [[trove-${rid.slice(0, 8)}]]`;
  });
}

export function renderArticleMd(
  article: SyncArticle,
  idToFilename: Map<string, string>
): string {
  const title = article.title || "Untitled";
  const summary = (article.summary || "").trim();
  const keyPoints = article.key_points || [];
  const tags = article.tags || [];
  const related = article.related_article_ids || [];

  const fm: string[] = ["---", `trove_id: ${article.id}`, `title: "${yamlEscape(title)}"`];
  if (article.source_url) fm.push(`source_url: "${yamlEscape(article.source_url)}"`);
  if (article.source_platform) fm.push(`source_platform: ${article.source_platform}`);
  if (article.author) fm.push(`author: "${yamlEscape(article.author)}"`);
  if (article.content_type) fm.push(`content_type: ${article.content_type}`);
  if (article.reading_time) fm.push(`reading_time: ${article.reading_time}`);
  if (tags.length) fm.push(`tags: ${yamlList(tags)}`);
  if (summary) fm.push(`summary: "${yamlEscape(summary)}"`);
  fm.push(`created_at: ${article.created_at || ""}`);
  fm.push(`updated_at: ${article.updated_at || ""}`);
  fm.push(`synced_at: ${new Date().toISOString()}`);
  fm.push("---");

  const body: string[] = ["", `# ${title}`, ""];

  if (summary) {
    body.push("> [!info] 摘要", `> ${summary}`, "");
  }

  if (keyPoints.length) {
    body.push("## 关键点", "");
    for (const kp of keyPoints) body.push(`- ${kp}`);
    body.push("");
  }

  body.push("## 正文", "", (article.clean_content || "").trim(), "");

  if (related.length) {
    const wikilinks = relatedWikilinks(related, idToFilename);
    if (wikilinks.length) body.push("## 相关", ...wikilinks, "");
  }

  if (article.source_url) {
    body.push("---", `原文链接: ${article.source_url}`);
  }

  return [...fm, ...body].join("\n");
}

/** Write one article. Returns the path relative to vault root.
 *  Will NOT overwrite an existing file — picks a `-2.md` suffix instead. */
export async function writeArticle(
  app: App,
  subfolder: string,
  article: SyncArticle,
  idToFilename: Map<string, string>
): Promise<string> {
  const folder = normalizePath(
    `${subfolder}/${resolveSubfolder(article.source_platform)}`
  );
  if (!(await app.vault.adapter.exists(folder))) {
    await app.vault.adapter.mkdir(folder);
  }
  const baseFilename = computeFilename(article);
  let filename = baseFilename;
  let target = normalizePath(`${folder}/${filename}`);
  let n = 2;
  while (await app.vault.adapter.exists(target)) {
    filename = nextCollisionFilename(baseFilename, n);
    target = normalizePath(`${folder}/${filename}`);
    n++;
  }
  const content = renderArticleMd(article, idToFilename);
  await app.vault.adapter.write(target, content);
  return target;
}
