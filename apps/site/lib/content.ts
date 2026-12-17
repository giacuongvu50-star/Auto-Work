import { promises as fs } from "node:fs";
import path from "node:path";
import { DEFAULT_CONTENT, type SiteContent } from "./siteContent";
import { getSiteContentFromDb, saveSiteContentToDb } from "./db/contentRepo";

/**
 * 官网内容存储选择(技术方案 §3.9):
 * - DATABASE_URL 已配置 → PostgreSQL(生产唯一数据源);
 * - 未配置且非生产 → 回退 data/site-content.json(本地开发零配置);
 * - 未配置且生产 → 直接报错,拒绝静默回退,避免线上服务陈旧 JSON。
 */
export type { SiteContent };
export { DEFAULT_CONTENT };

const DATA_FILE = path.join(process.cwd(), "data", "site-content.json");

function usePg(): boolean {
  if (process.env.DATABASE_URL) return true;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "生产环境缺少 DATABASE_URL:官网内容必须存 PostgreSQL(技术方案 §3.9),拒绝回退 JSON",
    );
  }
  return false;
}

async function readJson(): Promise<SiteContent> {
  try {
    const raw = await fs.readFile(DATA_FILE, "utf8");
    return { ...DEFAULT_CONTENT, ...(JSON.parse(raw) as Partial<SiteContent>) };
  } catch {
    return DEFAULT_CONTENT;
  }
}

async function writeJson(content: SiteContent): Promise<void> {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  await fs.writeFile(DATA_FILE, JSON.stringify(content, null, 2), "utf8");
}

export async function getSiteContent(): Promise<SiteContent> {
  if (usePg()) return getSiteContentFromDb();
  return readJson();
}

export async function saveSiteContent(content: SiteContent): Promise<void> {
  if (usePg()) {
    await saveSiteContentToDb(content);
    return;
  }
  await writeJson(content);
}
