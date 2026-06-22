// 从同步下来的 .md 里解析回写所需字段(双向同步用)。
// 与 writer.ts renderArticleMd 的结构对应:frontmatter + "## 正文" 段。

export interface ParsedNote {
  id: string | null;        // frontmatter trove_id
  title: string | null;     // frontmatter title
  updatedAt: string | null; // frontmatter updated_at(回写冲突检测的 base 兜底)
  content: string;          // "## 正文" 段正文(= 服务器的 clean_content)
}

const FM_RE = /^---\n([\s\S]*?)\n---\n?/;

function fmField(fm: string, key: string): string | null {
  const m = fm.match(new RegExp(`^${key}:\\s*(.*)$`, "m"));
  if (!m) return null;
  let v = m[1].trim();
  // 去掉成对引号
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return v;
}

/** 抽取 "## 正文" 段正文,剥掉 renderArticleMd 追加的尾部「## 相关」和「原文链接」页脚。 */
export function extractMainContent(body: string): string {
  const marker = "## 正文";
  const i = body.indexOf(marker);
  let s = i === -1 ? body : body.slice(i + marker.length);
  // 尾部页脚:--- \n 原文链接: ...
  s = s.replace(/\n+---\n+原文链接:[\s\S]*$/, "");
  // 尾部「## 相关」段(wikilinks)
  s = s.replace(/\n+## 相关\n[\s\S]*$/, "");
  return s.trim();
}

export function parseNote(raw: string): ParsedNote {
  let id: string | null = null;
  let title: string | null = null;
  let updatedAt: string | null = null;
  let body = raw;

  const fmMatch = raw.match(FM_RE);
  if (fmMatch) {
    const fm = fmMatch[1];
    id = fmField(fm, "trove_id");
    title = fmField(fm, "title");
    updatedAt = fmField(fm, "updated_at");
    body = raw.slice(fmMatch[0].length);
  }

  return { id, title, updatedAt, content: extractMainContent(body) };
}
