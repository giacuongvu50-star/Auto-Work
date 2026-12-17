import { expect, it } from "vitest";
import { normalizeAsset, readableAsset, safeReferenceUrl } from "./asset-input";
import { readableCompliance } from "../../publishing/review/compliance-input";
it("Windows 绝对路径原样保存，标签只接受字符串",()=>{
  const path=String.raw`C:\Users\用户\素材 图片.mp4`;
  const value=normalizeAsset({id:"a",title:"视频",filePath:path,tags:["video"],createdAt:1});
  expect(value).toMatchObject({ok:true,value:{filePath:path}});
  expect(normalizeAsset({id:"a",title:"视频",tags:[{}]}).ok).toBe(false);
  expect(readableAsset({tags:["保留",{},null]}).tags).toEqual(["保留"]);
});
it("原文不放行本地程序、凭据 URL 或畸形协议",()=>{
  for(const url of ["file:///C:/secret","search-ms:query=x","javascript:alert(1)","https://user:pass@example.com",{},null]) expect(safeReferenceUrl(url)).toBeNull();
  expect(safeReferenceUrl("https://www.xiaohongshu.com/explore/abc")).toBe("https://www.xiaohongshu.com/explore/abc");
});
it("坏报告不能被兜底成合规通过",()=>{
  expect(readableCompliance({passed:true})).toBeNull();
  expect(readableCompliance({passed:false,issues:[{kind:"ai_label",detail:"需要标识"}]})).toEqual({passed:false,issues:[{kind:"ai_label",detail:"需要标识"}]});
});
