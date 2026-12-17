import {useEffect,useState} from 'react';

export default function WebsiteAssets({id,url,visible,onImport}:{id:string;url:string;visible:boolean;onImport:()=>void}){
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  useEffect(()=>window.gravity.assets.onWebsiteSynced?.((event:{id:string;message:string})=>{
    if(event.id!==id)return;
    setNotice(event.message);
    onImport();
  }),[id,onImport]);
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>setNotice(''),8000);
    return ()=>clearTimeout(timer);
  },[notice]);
  async function sync(){
    setBusy(true);
    try{setNotice(await window.gravity.assets.syncWebsite(id))}
    catch(e){setNotice(String(e))}
    finally{setBusy(false)}
  }
  if(!visible)return null;
  return <><button type="button" className="wb-link shrink-0 whitespace-nowrap" style={{WebkitAppRegion:'no-drag'} as React.CSSProperties}
    disabled={busy} title={'读取产品网址时自动入库，点击重新同步 '+url} onClick={()=>void sync()}>
    {busy?'正在同步…':'同步官网素材'}</button>
    {notice&&<div role="status" className="fixed right-6 top-20 z-50 rounded-xl border bg-background text-foreground p-3 shadow-lg text-sm max-w-sm">{notice}</div>}</>
}
