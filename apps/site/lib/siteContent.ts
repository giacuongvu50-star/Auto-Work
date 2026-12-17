/** 官网内容(管理员后台可编辑)。存储见 lib/content.ts:生产走 PostgreSQL,开发无库回退 JSON。 */

export interface SiteContent {
  /** 首页顶部公告,留空则不显示 */
  announcement: string;
  /** 客户端版本号 */
  version: string;
  /** Windows 安装包链接,留空则显示「即将发布」 */
  downloadWinUrl: string;
  /** macOS 安装包链接,留空则显示「即将发布」 */
  downloadMacUrl: string;
}

export const DEFAULT_CONTENT: SiteContent = {
  announcement: "",
  version: "0.2.1",
  downloadWinUrl: "",
  downloadMacUrl: "",
};
