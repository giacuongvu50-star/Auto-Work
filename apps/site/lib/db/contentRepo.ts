import { eq, sql } from "drizzle-orm";
import { DEFAULT_CONTENT, type SiteContent } from "@/lib/siteContent";
import { getDb } from "./client";
import { siteContent } from "./schema";

/** 官网内容单行表的固定 id */
const ROW_ID = 1;

export async function getSiteContentFromDb(): Promise<SiteContent> {
  const rows = await getDb().select().from(siteContent).where(eq(siteContent.id, ROW_ID)).limit(1);
  const row = rows[0];
  if (!row) return { ...DEFAULT_CONTENT };
  return {
    announcement: row.announcement,
    version: row.version,
    downloadWinUrl: row.downloadWinUrl,
    downloadMacUrl: row.downloadMacUrl,
  };
}

export async function saveSiteContentToDb(content: SiteContent): Promise<void> {
  await getDb()
    .insert(siteContent)
    .values({
      id: ROW_ID,
      announcement: content.announcement,
      version: content.version,
      downloadWinUrl: content.downloadWinUrl,
      downloadMacUrl: content.downloadMacUrl,
    })
    .onConflictDoUpdate({
      target: siteContent.id,
      set: {
        announcement: content.announcement,
        version: content.version,
        downloadWinUrl: content.downloadWinUrl,
        downloadMacUrl: content.downloadMacUrl,
        updatedAt: sql`now()`,
      },
    });
}
