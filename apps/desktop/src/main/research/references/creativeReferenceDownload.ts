import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { CreativeKind } from '@gravity/core';

/** 下载前固定已验证的公网地址；跳转每跳重新验证，不带登录凭据。 */
export function publicMediaAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a,b] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >=16 && b <=31) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b ===19)));
  }
  return isIP(ip) === 6 && /^[23]/.test(ip) && !ip.toLowerCase().startsWith('2001:db8:');
}
export function referenceUrl(raw: string): URL {
  if (typeof raw !== 'string' || raw.length > 4000) throw new Error('参考链接无效');
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && !['80','443'].includes(url.port))) throw new Error('仅支持不含凭据的公开 HTTP(S) 参考链接');
  return url;
}
/** 接受平台复制的整段分享文字，保留作品签名参数。 */
export function sharedReferenceUrl(raw: string): string {
  if(typeof raw!=='string'||raw.length>4000)throw Error('参考链接无效');
  const match=raw.trim().match(/https?:\/\/[^\s<>"“”]+/i)?.[0];
  if(!match)throw Error('请粘贴包含 HTTP(S) 网址的作品分享链接');
  return referenceUrl(match.replace(/[，。；！、）】」』》)\],;!]+$/u,'')).href;
}
export async function publicReferenceAddresses(raw:string) {
  const url = referenceUrl(raw), hostname = url.hostname.replace(/^\[|\]$/g,'');
  let addresses = await lookup(hostname, { all: true });
  // 部分系统代理使用 198.18/15 假 IP。不能放开保留网段，改用公共 DNS 获得真实地址并固定连接。
  if (!isIP(hostname) && addresses.length && addresses.every(a=>/^198\.(18|19)\./.test(a.address))) {
    const response = await fetch('https://cloudflare-dns.com/dns-query?type=A&name='+encodeURIComponent(hostname), {headers:{Accept:'application/dns-json'},signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw new Error('当前代理返回虚拟地址，公网解析失败，请稍后重试');
    const data = await response.json() as {Answer?: {type:number;data:string}[]};
    addresses = (data.Answer??[]).filter(a=>a.type===1&&isIP(a.data)===4).map(a=>({address:a.data,family:4}));
  }
  if (!addresses.length || addresses.some(a => !publicMediaAddress(a.address))) throw new Error('参考链接必须指向公网媒体，不能读取本机或内网');
  return addresses;
}
export async function readPublicReference(raw: string, maxBytes: number, redirects = 0, referer?: string, timeoutMs = 60000): Promise<{ bytes: Buffer; url: string; type: string }> {
  if (redirects > 5) throw new Error('参考链接跳转过多');
  const url=referenceUrl(raw),addresses=await publicReferenceAddresses(raw);
  const address = addresses[0];
  return new Promise((resolve,reject) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      lookup: ((_host: unknown, opts: any, callback: any) => opts?.all ? callback(null,[address]) : callback(null,address.address,address.family)) as any,
      headers: { 'User-Agent':'Mozilla/5.0', Accept:'text/html,image/*,video/*;q=0.9,*/*;q=0.5', ...(referer?{Referer:referenceUrl(referer).origin+'/'}:{}) },
    }, response => {
      if ([301,302,303,307,308].includes(response.statusCode ?? 0) && response.headers.location) {
        response.resume(); clearTimeout(timer);
        resolve(readPublicReference(new URL(response.headers.location,url).href,maxBytes,redirects+1,referer,timeoutMs)); return;
      }
      if (response.statusCode !== 200) { response.resume(); clearTimeout(timer); reject(new Error(`参考网站返回 ${response.statusCode}，可能需要登录或验证；可改用公开来源或导入原文件`)); return; }
      if (Number(response.headers['content-length']) > maxBytes) { response.destroy(); clearTimeout(timer); reject(new Error('参考文件超过大小限制')); return; }
      const chunks: Buffer[] = []; let size = 0;
      response.on('data',(chunk: Buffer) => { size += chunk.length; if(size > maxBytes) { response.destroy(new Error('参考文件超过大小限制')); return; } chunks.push(chunk); });
      response.on('error',reject);
      response.on('end',()=>resolve({bytes:Buffer.concat(chunks),url:url.href,type:String(response.headers['content-type']??'')}));
      response.on('close',()=>clearTimeout(timer));
    });
    const timer = setTimeout(()=>req.destroy(new Error('读取参考超时，请换一个来源或重试')),timeoutMs);
    req.on('error',error=>{clearTimeout(timer);reject(error);}); req.end();
  });
}
const decode = (s: string) => s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Math.min(0x10ffff,+n))).replace(/\\u002[fF]/g,'/').replace(/\\\//g,'/');
export function referenceMediaLinks(html: string, base: string, kind: CreativeKind): string[] {
  const links: string[] = [];
  const push = (raw: unknown) => { if(typeof raw !== 'string')return; try { const u = referenceUrl(new URL(decode(raw),base).href); if(!links.includes(u.href))links.push(u.href); } catch {} };
  for (const tag of html.match(/<(?:meta|video|source|img)\b[^>]*>/gi)??[]) {
    const attrs = Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)].map(m=>[m[1].toLowerCase(),decode(m[3])]));
    const property = attrs.property ?? attrs.name ?? '';
    if (kind==='video' && /^(og:video(?::(?:url|secure_url))?|twitter:player:stream)$/.test(property)) push(attrs.content);
    if (kind==='image' && /^(og:image(?::(?:url|secure_url))?|twitter:image)$/.test(property)) push(attrs.content);
    if (kind==='video' && /^<(video|source)\b/i.test(tag)) push(attrs.src);
  }
  for (const script of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const walk = (v: any, depth=0) => { if(!v || depth>12)return; if(Array.isArray(v)){v.slice(0,40).forEach(x=>walk(x,depth+1));return;} if(typeof v!=='object')return; if(v['@type']===(kind==='video'?'VideoObject':'ImageObject'))push(v.contentUrl); Object.values(v).forEach(x=>walk(x,depth+1)); }; walk(JSON.parse(script[1])); } catch {}
  }
  // 官方产品页常把 MP4 放在静态 JSON 中；只接受完整媒体链接，不用封面代替视频。
  if(kind==='video') for(const m of decode(html).matchAll(/https?:\/\/[^\s"'<>\\]+\.mp4(?:\?[^\s"'<>\\]*)?/gi)) push(m[0]);
  return links.slice(0,8);
}
export function mediaExtension(bytes: Buffer, kind: CreativeKind): string | null {
  if(kind==='video') { if(bytes.toString('ascii',4,8)==='ftyp')return '.mp4'; if(bytes.subarray(0,4).equals(Buffer.from([26,69,223,163])))return '.webm'; return null; }
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return '.png';
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return '.jpg';
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return '.webp';
  return null;
}
export async function downloadCreativeReference(url: string, kind: CreativeKind) {
  const first = await readPublicReference(url,200*1024*1024);
  const ext = mediaExtension(first.bytes,kind);
  if(ext)return {...first,ext,title:''};
  if(!/html|text/.test(first.type)||first.bytes.length>5*1024*1024)throw new Error(`链接没有返回有效${kind==='video'?'视频':'图片'}或网页`);
  const title=decode(first.bytes.toString('utf8').match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]??'').trim().slice(0,200);
  const candidates = referenceMediaLinks(first.bytes.toString('utf8'),first.url,kind);
  for(const candidate of candidates.slice(0,4)) {
    try { const media = await readPublicReference(candidate,200*1024*1024), extension = mediaExtension(media.bytes,kind); if(extension)return {...media,ext:extension,title}; } catch { /* 下一个真实媒体候选 */ }
  }
  throw new Error(`网页未提供可公开读取的${kind==='video'?'原视频（封面不能代替视频）':'图片'}。可选择其他来源，或导入原文件；不会跳过参考拆解。`);
}
