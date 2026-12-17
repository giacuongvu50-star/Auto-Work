import {useState,type ReactNode} from 'react';
import {Button} from '@/components/ui/button';

/** Independent drafts remain available, but opening advanced settings must not activate an old script. */
export default function ManualVideoBoundary({children,enabled=true}:{children:ReactNode;enabled?:boolean}){
 const [confirmed,setConfirmed]=useState(false);
 if(!enabled)return <>{children}</>;
 return <section className="manual-video-boundary" aria-label="独立手动版本">
  <h3>单独制作另一个版本</h3>
  <p>这里保留的是手动脚本，可能与上方参考分镜不同。手动生成不会沿用或替换上方已确认的方案，也不会接着制作试片。</p>
  {confirmed?<><p role="status">正在编辑独立版本。生成前请核对下方完整描述；要继续原方案，请返回上方引导流程。</p>{children}</>:<Button variant="outline" onClick={()=>setConfirmed(true)}>我了解，打开独立手动版本</Button>}
 </section>;
}
