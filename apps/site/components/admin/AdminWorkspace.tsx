"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { DRAFT_PREFIX, readDraft, type AdminDraft } from "@/lib/admin/drafts";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** 非敏感编辑草稿只留在本标签页；不会自动重放任何管理操作。 */
export default function AdminWorkspace({scope,recent=false,children}:{scope:string;recent?:boolean;children:ReactNode}) {
  const pathname=usePathname(), search=useSearchParams();
  const [notice,setNotice]=useState("");
  const [canDiscard,setCanDiscard]=useState(false);
  useEffect(()=>{
    const forms=Array.from(document.querySelectorAll<HTMLFormElement>("form[data-admin-draft]"));
    let storage:Storage|undefined;
    try { storage=sessionStorage; storage.setItem(`${DRAFT_PREFIX}probe`,"1"); storage.removeItem(`${DRAFT_PREFIX}probe`);
      for(const key of Object.keys(storage)) if(key.startsWith(DRAFT_PREFIX) && !key.startsWith(`${DRAFT_PREFIX}${scope}:`)) storage.removeItem(key);
    } catch { setNotice("此浏览器无法保留编辑草稿，离开页面前请保存或复制输入。"); }
    const lastFocus=new Map<HTMLFormElement,string>();
    const baselines=new Map<HTMLFormElement,Record<string,string>>();
    const fields=(form:HTMLFormElement)=>Array.from(form.querySelectorAll<Field>("input:not([type=hidden]):not([type=password]),select,textarea")).filter(field=>(form.dataset.adminFields??"").split(",").includes(field.name));
    const hidden=(form:HTMLFormElement,name:string,value:string)=>{
      let input=form.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if(!input){input=document.createElement("input");input.type="hidden";input.name=name;form.append(input);}input.value=value;
    };
    let restored=false, changed=false, focus:Field|undefined;
    for(const form of forms){
      form.querySelectorAll("[data-draft-error]").forEach(node=>node.remove());
      const controls=fields(form), baseline=Object.fromEntries(controls.map(field=>[field.name,field instanceof HTMLSelectElement ? Array.from(field.options).find(option=>option.defaultSelected)?.value??field.value : field.defaultValue]));
      baselines.set(form,baseline);
      const key=`${DRAFT_PREFIX}${scope}:${form.dataset.adminDraft}`;
      const success=(search.has("ok")||search.has("saved"))&&search.get("_form")===form.dataset.adminDraft;
      let draft:AdminDraft|null=null;
      try{if(success)storage?.removeItem(key);else draft=readDraft(storage?.getItem(key)??null,pathname,controls.map(field=>field.name));}catch{storage=undefined;}
      if(draft){
        let dirty=false;
        for(const field of controls){ if(draft.values[field.name]!==undefined){
          if(draft.baseline[field.name]!==baseline[field.name])changed=true;
          field.value=draft.values[field.name];dirty=dirty||field.value!==baseline[field.name];
          if(field.name===draft.focus){focus=field;lastFocus.set(form,field.name);}
        }}
        if(dirty){restored=true;const details=form.closest("details");if(details)details.open=draft.open;}
        if(search.has("error")){form.closest("details")?.setAttribute("open","");
          const error=document.createElement("p");error.className="console-field-error";error.setAttribute("role","alert");error.dataset.draftError="true";error.textContent="本次修改未保存，请核对上方错误说明和当前输入后重试。";
          if(!form.querySelector("[data-draft-error]"))form.append(error);
        }
      }
      hidden(form,"draftKey",form.dataset.adminDraft??"");
    }
    setCanDiscard(restored);
    if(restored)setNotice(changed?"编辑草稿已恢复。当前生效配置已有变化，请核对页面中的生效值与输入后再保存。":"编辑草稿已恢复，本次修改尚未保存，请核对后再次提交。");
    else if(storage)setNotice(search.get("_verified")==="1"&&recent
      ? (pathname==="/admin/ai"||pathname==="/admin/production/services")?"身份已验证，可以填写服务配置。":"身份已验证，本次操作尚未执行，请核对后再次提交。"
      : "");
    if(restored)focus?.focus({preventScroll:true});
    const save=(form:HTMLFormElement)=>{
      if(!storage)return;const controls=fields(form);
      const draft:AdminDraft={at:Date.now(),route:pathname,values:Object.fromEntries(controls.map(field=>[field.name,field.value])),baseline:baselines.get(form)??{},open:form.closest("details")?.open??false,focus:lastFocus.get(form)};
      try{storage.setItem(`${DRAFT_PREFIX}${scope}:${form.dataset.adminDraft}`,JSON.stringify(draft));}catch{setNotice("草稿保存失败，离开页面前请保存或复制输入。");}
    };
    const edit=(event:Event)=>{const form=(event.target as Field).closest<HTMLFormElement>("form[data-admin-draft]");if(form){lastFocus.set(form,(event.target as Field).name);save(form);}};
    const submit=(event:Event)=>{
      const form=event.target as HTMLFormElement;
      if(form.action.includes("/api/admin/logout")){try{for(const key of Object.keys(sessionStorage))if(key.startsWith(DRAFT_PREFIX))sessionStorage.removeItem(key);}catch{}return;}
      if(form.dataset.adminDraft)save(form);
      if(form.method.toLowerCase()==="post"){
        const params=new URLSearchParams(location.search);for(const name of ["ok","error","saved","_form","summary","cleared","_verified"])params.delete(name);
        const details=form.closest("details");if(details&&!details.id)details.id=`edit-${form.dataset.adminDraft??"action"}`;
        hidden(form,"returnTo",pathname+(params.size?`?${params}`:"")+(details?.id?`#${details.id}`:location.hash));
      }
    };
    document.addEventListener("input",edit);document.addEventListener("change",edit);document.addEventListener("submit",submit,true);
    return()=>{document.removeEventListener("input",edit);document.removeEventListener("change",edit);document.removeEventListener("submit",submit,true);};
  },[scope,recent,pathname,search,children]);
  const discard=()=>{
    document.querySelectorAll<HTMLFormElement>("form[data-admin-draft]").forEach(form=>{
      form.reset();form.dispatchEvent(new Event("change",{bubbles:true}));
      try{sessionStorage.removeItem(`${DRAFT_PREFIX}${scope}:${form.dataset.adminDraft}`);}catch{}
      form.querySelectorAll("[data-draft-error]").forEach(node=>node.remove());
    });
    setCanDiscard(false);setNotice("已放弃本页恢复的草稿，输入已恢复为当前生效值。");
  };
  return <>{notice&&<div className="gravity-admin-tip" role="status">{notice}{canDiscard&&<button type="button" className="gravity-admin-mini-button" onClick={discard}>放弃本页草稿</button>}</div>}{children}</>;
}
