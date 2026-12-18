import {expect,it,vi} from "vitest";
import type {CanvasDetail,CanvasNodeRecord,PlanTask} from "@gravity/core";
import {noteHtml,noteSlides,parseNote,planNote} from "./notePlan";

const raw=JSON.stringify({title:"咖啡怎么点",body:"先说口味，再约时间。",hashtags:["#提醒"],pages:[{heading:"下午三点",line:"提醒我取咖啡",scene:"一杯咖啡"}]});
const slide:CanvasNodeRecord={id:"pic",type:"ImageGenNode",position:{x:0,y:0},data:{params:{prompt:"口味"}}};
const task={topic:"咖啡"} as PlanTask;
it("excludes the style seed and skips video graphs",()=>{
 const nodes=[slide,{...slide,id:'photo_style_seed'}];
 expect(noteSlides({nodes} as CanvasDetail)).toEqual([slide]);
 expect(noteSlides({nodes:[...nodes,{...slide,type:'VideoCard'}]} as CanvasDetail)).toEqual([]);
});
it("rejects missing pages or tags",()=>{
 expect(()=>parseNote(raw,2,"k")).toThrow();
 expect(()=>parseNote(raw.replace('["#提醒"]','[]'),1,"k")).toThrow();
});
it("escapes copy and blocks external image URLs",()=>{
 const plan=parseNote(raw.replace("下午三点","<script>"),1,"k");
 expect(noteHtml(plan,0,"","",false)).toContain("&lt;script&gt;");
 expect(()=>noteHtml(plan,0,"https://example.com","",false)).toThrow();
});
it("reuses copy on a retry and replans when the brief changes",async()=>{
 const ask=vi.fn(async()=>raw);
 const plan=await planNote(task,[slide],"",ask,false,"测试品牌");
 expect(plan.body).toContain("测试品牌");
 const v={id:"v",url:"x",notePlan:plan,created_at:"now"};
 const cached={...slide,data:{...slide.data,versions:[v],active_version_id:"v"}};
 await planNote(task,[cached],"",ask,false,"测试品牌");
 expect(ask).toHaveBeenCalledTimes(1);
 await planNote({...task,topic:"新选题"},[cached],"",ask,false,"测试品牌");
 expect(ask).toHaveBeenCalledTimes(2);
});