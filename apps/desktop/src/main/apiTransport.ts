import { app } from "electron";

/** Validate before saving AND before sending credentials; old settings cannot bypass this. */
export function validateApiBaseUrl(raw: string): string {
  const value = raw.trim().replace(/\/+$/, "").replace(/\/api\/v\d+$/i, "");
  if (!value) return "";
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("请输入有效的服务地址"); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("服务地址须为不含账号、密码或查询参数的 HTTPS 地址");
  }
  const production = Boolean(app?.isPackaged) || process.env.NODE_ENV === "production";
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol === "http:" && (production || !loopback)) {
    throw new Error("服务地址必须使用 HTTPS；只有本机开发连接允许 HTTP");
  }
  return url.href.replace(/\/+$/, "");
}
