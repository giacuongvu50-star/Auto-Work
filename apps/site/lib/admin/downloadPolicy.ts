/** 下载来源属于部署配置，不能由请求 Host 或控制台表单扩充。 */
export function downloadPrefixes():string[] {
  const values=["https://github.com/giacuongvu50-star/Auto-Work/releases/download/"];
  const site=process.env.NEXT_PUBLIC_SITE_URL;
  if (site) { try { const url=new URL(site); if(url.protocol==="https:"&&!url.username&&!url.password)values.push(`${url.origin}/downloads/`); } catch {} }
  values.push(...(process.env.ADMIN_DOWNLOAD_PREFIXES??"").split(",").map(x=>x.trim()).filter(Boolean));
  return [...new Set(values.filter(value=>{
    try { const url=new URL(value); return url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash&&url.pathname!=="/"&&value.endsWith("/")&&!/[\\\s]|%(?:2f|5c|2e|25)/i.test(value); } catch{return false;}
  }))];
}
export type DownloadError="format"|"source"|null;
export function downloadUrlError(value:string):DownloadError {
  if(!value)return null;
  if(value.length>2048 || /[\\\u0000-\u0020]|%(?:2f|5c|2e|25|00|0a|0d)/i.test(value) || /\/\.{1,2}(?:\/|$)/.test(value))return "format";
  try {
    const url=new URL(value);
    if(url.protocol!=="https:"||url.username||url.password||url.port||url.search||url.hash)return "format";
    decodeURIComponent(url.pathname); // 拒绝畸形编码，不请求该 URL。
    return downloadPrefixes().some(prefix=>{const allowed=new URL(prefix);return url.origin===allowed.origin&&url.pathname.startsWith(allowed.pathname)&&url.pathname.length>allowed.pathname.length;}) ? null : "source";
  } catch { return "format"; }
}
