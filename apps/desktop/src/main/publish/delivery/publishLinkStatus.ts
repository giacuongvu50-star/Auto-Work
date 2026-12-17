import type { Channel, PublishLinkStatus } from "@gravity/core";

export type { PublishLinkStatus };

/**
 * 这些渠道**根本不探测** —— 探了也是零信息量,不如省掉这次请求,直接告诉用户自己去开链接。
 *
 * 小红书(2026-09-23 实测):无登录态 HEAD 一律 **302 → `/404/sec_...`,
 * `error_code=300031&error_msg=当前笔记暂时无法浏览`**,跟随重定向后最终 404。
 * 对照 —— **连 `https://www.xiaohongshu.com/` 首页都是 404**。所以 404 在这条链上
 * 不表示「作品被删了」,它表示「这个请求没带浏览器指纹」。原先 `404 → broken` 对该平台
 * **恒真**:作品还在不在都显示「✗ 链接失效」,用户据此确信链接已死、转去走插件读取
 * —— 而那正是接下来一切困惑的起点。
 *
 * 佐证(同一天,换一种探法):`HEAD` 对真实存在的 note id 与随手编的
 * `0123456789abcdef01234567` **一律 404**;`GET` 对两者**一律 200**,都是约 96 KB 的
 * 客户端渲染壳,正文里只有「登录」字样。那个页面是客户端渲染的,内容只出现在已登录的
 * 浏览器里 —— 这正是小红书那条链路必须走浏览器插件的原因。
 *
 * 其它渠道尚未实测,别照抄这里的判断。知乎实测一律 403(反爬),走下面的 `unknown`。
 */
const UNVERIFIABLE_CHANNELS: ReadonlySet<string> = new Set(["xiaohongshu"]);

/**
 * 用未登录的桌面端请求检查公开链接,只接受平台能明确给出的结论。
 *
 * - `2xx` → `active`
 * - `404` / `410` → `broken`(内容没了)
 * - `5xx` / `429` / 网络错误 / 超时 → `unknown`(不动状态,下次再查)
 *
 * 误判成本是不对称的:**标成 broken 会让界面给出「删除」入口,而用户照着清理不可逆**;
 * 漏判只是下次再查。所以拿不准的一律 `unknown`。
 */
export async function checkPublishLinkStatus(
  url: string,
  channel: Channel,
  request: typeof fetch = fetch,
): Promise<PublishLinkStatus> {
  if (UNVERIFIABLE_CHANNELS.has(channel)) return "unverifiable";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await request(url, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; Gravity-LinkCheck/1.0)" },
    });
    if (response.ok) return "active";
    if (response.status === 404 || response.status === 410) return "broken";
    return "unknown";
  } catch {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}
