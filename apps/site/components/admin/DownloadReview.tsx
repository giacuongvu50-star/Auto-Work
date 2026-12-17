"use client";
import { useRef, useState } from "react";
export default function DownloadReview({current}:{current:{downloadWinUrl:string;downloadMacUrl:string}}) {
  const trigger=useRef<HTMLButtonElement>(null);
  const [preview,setPreview]=useState<string[]|null>(null);
  const [pending,setPending]=useState(false);
  const read=()=>{const form=trigger.current?.form;if(!form||!form.reportValidity())return null;const data=new FormData(form);return [String(data.get("downloadWinUrl")??""),String(data.get("downloadMacUrl")??""),String(data.get("version")??"")];};
  return <div className="console-download-review">
    <button ref={trigger} className="gravity-primary-button" type="button" hidden={!!preview} onClick={()=>setPreview(read())}>核对并保存</button>
    {preview&&<div className="console-action-confirmation" role="region" aria-label="核对公开下载链接">
      <p>保存后公开页面立即使用以下链接。客户端版本：{preview[2]}</p>
      {["Windows","macOS"].map((platform,i)=><div key={platform}><strong>{platform}</strong><p>当前：{[current.downloadWinUrl,current.downloadMacUrl][i]||"即将发布"}</p><p>保存后：{preview[i]||"即将发布"}</p></div>)}
      <div><button autoFocus type="button" className="gravity-primary-button" disabled={pending} onClick={()=>{const latest=read();if(!latest)return;if(JSON.stringify(latest)!==JSON.stringify(preview)){setPreview(latest);return;}setPending(true);trigger.current?.form?.requestSubmit();}}>{pending?"保存中…":"确认保存"}</button>
      <button type="button" className="gravity-admin-mini-button" disabled={pending} onClick={()=>{setPreview(null);requestAnimationFrame(()=>trigger.current?.focus());}}>返回修改</button></div>
    </div>}
    <noscript><button className="gravity-primary-button" type="submit">保存当前内容</button></noscript>
  </div>;
}
