import {useEffect,useState} from 'react';
import type {Asset} from '@gravity/core';
export default function WebsiteReference({value,onChange}:{value:string;onChange:(id:string)=>void}){
 const [items,set]=useState<Asset[]>([]);
 useEffect(()=>{
   let live=true;
   const refresh=async()=>{
     try{
       const assets:Asset[]=await window.gravity.assets.list('real');
       if(live)set(assets.filter(a=>a.id.startsWith('web_')&&a.tags.includes('官网素材')&&a.type==='image'&&a.filePath))
     }catch{if(live)set([])}
   };
   void refresh();window.addEventListener('gravity:site-import',refresh);
   return ()=>{live=false;window.removeEventListener('gravity:site-import',refresh)}
 },[]);
 if(!items.length)return null;
 return <label className="block text-sm py-2">官网参考图
  <select className="mx-2 border rounded-lg p-1 bg-background max-w-full" value={value} onChange={e=>onChange(e.target.value)}>
   <option value="">自动匹配任务与镜头</option><option value="none">不引用</option>{items.map(i=><option key={i.id} value={i.id}>{i.title}</option>)}
  </select>
  {value!=='none'&&<small>执行时会将已连接的参考图交给生成服务。可在画布中断开连线。</small>}
 </label>
}