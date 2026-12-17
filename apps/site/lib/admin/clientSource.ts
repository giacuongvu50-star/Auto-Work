import { isIP } from "node:net";

/** 仅在 Next 仅监听回环、反代覆盖专用头的部署中启用。 */
export function adminClientIp(headers: Headers): string {
  if (process.env.ADMIN_TRUST_PROXY !== "caddy") return "unknown";
  const raw = headers.get("x-gravity-client-ip")?.trim() ?? "";
  if (!isIP(raw)) return "unknown";
  // IPv6 同一地址的大小写与零压缩写法不能创建不同限流桶。
  return isIP(raw) === 6 ? new URL(`http://[${raw}]/`).hostname.slice(1,-1) : raw;
}
export function maskedAdminSource(headers: Headers): string {
  const ip = adminClientIp(headers);
  if (ip === "unknown") return "来源未知";
  if (isIP(ip) === 4) return ip.split(".").slice(0,3).join(".") + ".*";
  return ip.split(":").slice(0,2).join(":") + ":…";
}
export function adminDeviceLabel(headers: Headers): string {
  const ua = (headers.get("user-agent") ?? "").slice(0,1024);
  const os = /Windows/i.test(ua) ? "Windows" : /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iOS" : /Macintosh|Mac OS X/i.test(ua) ? "macOS" : /Linux/i.test(ua) ? "Linux" : "系统未知";
  const browser = /Edg(e|A|iOS)?\//i.test(ua) ? "Edge" : /Firefox\//i.test(ua) ? "Firefox" : /Chrome\//i.test(ua) ? "Chrome" : /Safari\//i.test(ua) ? "Safari" : "浏览器未知";
  return `${os} · ${browser}`;
}
