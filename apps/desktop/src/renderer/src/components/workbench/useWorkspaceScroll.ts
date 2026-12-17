import { useEffect, type RefObject } from 'react';
/** Remember each task/stage and each nested editor independently; async content may arrive later. */
export function useWorkspaceScroll(ref:RefObject<HTMLElement|null>,scope:string){
 useEffect(()=>{
  const root=ref.current;if(!root||!scope)return;
  const tracked=new Map<HTMLElement,{key:string;desired:number;ready:boolean;save:()=>void;unlock:()=>void}>();
  const read=(key:string)=>{try{const value=Number(localStorage.getItem(key));return Number.isFinite(value)&&value>=0?value:0;}catch{return 0;}};
  const flush=(element:HTMLElement,record:ReturnType<typeof tracked.get>)=>{if(!record)return;element.removeEventListener('scroll',record.save);element.removeEventListener('wheel',record.unlock);element.removeEventListener('pointerdown',record.unlock);element.removeEventListener('keydown',record.unlock);tracked.delete(element);};
  const sync=()=>{
   const location=[...root.querySelectorAll<HTMLElement>('[data-work-location]')].find(el=>!el.closest('[hidden]'))?.dataset.workLocation??'page';
   const targets=[root,...root.querySelectorAll<HTMLElement>('[data-scroll-memory]')].filter(el=>!el.closest('[hidden]'));
   for(const [element,record] of tracked)if(!targets.includes(element))flush(element,record);
   for(const element of targets){
    const key=`gravity:scroll:${scope}:${location}:${element===root?'main':element.dataset.scrollMemory}`;
    let record=tracked.get(element);if(record?.key!==key){flush(element,record);const desired=read(key);
     record={key,desired,ready:false,save:()=>{},unlock:()=>{}};
     const current=record;current.save=()=>{if(current.ready)try{localStorage.setItem(key,String(element.scrollTop));}catch{}};current.unlock=()=>{current.ready=true;};tracked.set(element,current);
     element.addEventListener('scroll',current.save,{passive:true});element.addEventListener('wheel',current.unlock,{passive:true});element.addEventListener('pointerdown',current.unlock);element.addEventListener('keydown',current.unlock);
    }
    if(!record.ready){element.scrollTop=record.desired;if(element.scrollHeight-element.clientHeight>=record.desired)record.ready=true;}
   }
  };
  const observer=new MutationObserver(sync);observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['data-work-location','hidden']});sync();
  const resize=typeof ResizeObserver==='undefined'?null:new ResizeObserver(sync);resize?.observe(root);
  return()=>{observer.disconnect();resize?.disconnect();for(const [element,record]of tracked)flush(element,record);};
 },[ref,scope]);
}
