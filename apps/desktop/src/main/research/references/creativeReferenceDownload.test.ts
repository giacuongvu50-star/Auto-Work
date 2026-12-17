import { expect, it } from 'vitest';
import { publicMediaAddress, referenceUrl, referenceMediaLinks, mediaExtension } from './creativeReferenceDownload';
it('拒绝回环、内网、映射IPv6和特殊地址',()=>{
  for(const ip of ['127.0.0.1','10.2.3.4','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','::1','::ffff:127.0.0.1','fe80::1','2001:db8::1'])expect(publicMediaAddress(ip)).toBe(false);
  expect(publicMediaAddress('8.8.8.8')).toBe(true);expect(publicMediaAddress('2606:4700::1111')).toBe(true);
});
it('拒绝凭据、本地协议及任意端口',()=>{for(const url of ['file:///etc/passwd','https://u:p@site.test','https://site.test:8888/'])expect(()=>referenceUrl(url)).toThrow();});
it('视频只读视频来源，不能把封面作为成片',()=>{
  expect(referenceMediaLinks('<meta property="og:image" content="https://cdn.test/cover.jpg">','https://example.com','video')).toEqual([]);
  expect(referenceMediaLinks('<meta content="/movie.mp4?a=1&amp;b=2" property="og:video">','https://example.com','video')).toEqual(['https://example.com/movie.mp4?a=1&b=2']);
});
it('解析公开原媒体、相对地址和JSON内容，过滤脚本协议',()=>{
  expect(referenceMediaLinks('<video src="javascript:alert(1)"></video><script type="application/ld+json">{"@type":"VideoObject","contentUrl":"/demo.webm"}</script>','https://example.com','video')).toEqual(['https://example.com/demo.webm']);
  expect(referenceMediaLinks('<meta property="og:image" content="/poster.png">','https://example.com','image')).toEqual(['https://example.com/poster.png']);
});
it('根据真实文件签名判定类型，HTML和伪扩展名不能通过',()=>{
  expect(mediaExtension(Buffer.from('<html>login</html>'),'video')).toBeNull();
  const bytes=Buffer.from([137,80,78,71,13,10,26,10]);expect(mediaExtension(bytes,'image')).toBe('.png');expect(mediaExtension(bytes,'video')).toBeNull();
});
