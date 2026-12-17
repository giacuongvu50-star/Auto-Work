import { useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import GeneratedImagePreview from '../content/images/GeneratedImagePreview';
import OpenInPlayer from '../content/generation/OpenInPlayer';
import { Button } from '@/components/ui/button';
/** Preview the actual next payload; a submitted job always keeps its original snapshot. */
export default function PublishReview({account,channel,title,body,hashtags,paths,videoPath,mediaNames,stored,blocker,category,declaration,expectedImages,onInvalid}:{account:string;channel:string;title:string;body:string;hashtags:string[];paths:string[];videoPath?:string;mediaNames:Record<string,string>;stored:boolean;blocker:string;category?:string;declaration?:string;expectedImages?:number;onInvalid?:(reason:string)=>void}) {
 const [active,setActive]=useState(0),[missing,setMissing]=useState<string[]>([]);
 const signature=JSON.stringify([paths,videoPath]);
 useEffect(()=>{setActive(0);setMissing([]);},[signature]);
 const duplicates=paths.length-new Set(paths).size;
 const invalid=duplicates?'同一图片重复选择，请调整素材顺序。':missing.length?(stored?'历史投稿素材在本机不可用，请到平台核对原作品。':'有素材在本机无法读取，请重新选择可用文件。'):'';
 useEffect(()=>{onInvalid?.(stored?'':invalid);},[invalid,stored,onInvalid]);
 const failed=(path:string)=>setMissing(previous=>previous.includes(path)?previous:[...previous,path]);
 const index=Math.min(active,Math.max(0,paths.length-1));
 return <section aria-label="发布内容核对" className="space-y-3 border-t border-border pt-3">
  <h4 className="text-sm font-medium">{stored?'上次投稿内容':'本次发布内容'}</h4>
  <p className="text-sm">{channel} · {account || '尚未选择账号'} · {videoPath?'视频':`${paths.length} 张图片`}</p>
  {stored&&<p className="text-xs text-muted-foreground">继续或核对使用上次保存的投稿内容，当前编辑不会替换它。</p>}
  <details key={videoPath} open={videoPath&&!stored?true:undefined}><summary className="cursor-pointer text-sm">{title || '无标题'} · 查看完整配文与素材顺序</summary>
   <article className="mx-auto my-4 max-w-2xl space-y-3" aria-label="完整作品预览">
    <p className="text-xs text-muted-foreground">投稿内容预览 · 平台最终排版为准</p>
    {videoPath ? (
      <div className="space-y-2.5 rounded-xl border border-border bg-muted/40 p-4">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Film className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-foreground">
              {mediaNames[videoPath] ?? videoPath.split(/[\\/]/).pop() ?? '待发布视频'}
            </div>
            <p className="text-xs text-muted-foreground">
              为避免内置播放器不支持 H.264 导致误报，请使用系统播放器核对完整画面与音画同步。
            </p>
          </div>
        </div>
        <OpenInPlayer filePath={videoPath} label="用系统播放器核对视频" />
      </div>
    ) : paths.length>0&&<><GeneratedImagePreview key={paths[index]} filePath={paths[index]} title={`第 ${index+1} 张配图`} onUnavailable={()=>failed(paths[index])} unavailableText="原图片在本机不可用，请在平台核对。"/><div className="flex items-center justify-between gap-2"><Button size="sm" variant="ghost" disabled={index===0} onClick={()=>setActive(index-1)}>上一张</Button><span className="text-xs">{index+1} / {paths.length}{index===0?' · 首图':''}</span><Button size="sm" variant="ghost" disabled={index===paths.length-1} onClick={()=>setActive(index+1)}>下一张</Button></div></>}
    <h3 className="text-lg font-semibold break-words">{title || '无标题'}</h3><p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{body || '配文为空'}</p>
    {hashtags.length>0&&<p className="text-sm text-muted-foreground">{hashtags.join(' ')}</p>}
   </article>
   {!videoPath&&<ol className="my-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3 lg:grid-cols-6" aria-label="本次投稿素材">{paths.map((path,i)=><li key={`${i}:${path}`} className="min-w-0 space-y-1"><button type="button" className="text-left hover:underline" onClick={()=>setActive(i)}>第 {i+1} 张 · {mediaNames[path]??'原投稿配图'}</button><GeneratedImagePreview filePath={path} title={`投稿配图 ${i+1}`} onUnavailable={()=>failed(path)} unavailableText="原图片在本机不可用，请在平台核对。"/></li>)}</ol>}
   {category&&<p className="text-xs">分区：{category} · 创作声明：{declaration || '待选择'}</p>}
  </details>
  {invalid&&<p role="alert" className="text-sm text-destructive">{invalid}</p>}
  {!stored&&!videoPath&&!!expectedImages&&paths.length!==expectedImages&&<p role="status" className="text-xs text-muted-foreground">方案规划 {expectedImages} 张，本次选择 {paths.length} 张，请确认是否需要补齐。</p>}
  {!title.trim()&&<p className="text-xs text-muted-foreground">标题为空，请确认目标平台允许无标题投稿。</p>}
  {blocker&&<p role="status" className="text-sm text-muted-foreground">下一步：{blocker}</p>}
 </section>;
}
