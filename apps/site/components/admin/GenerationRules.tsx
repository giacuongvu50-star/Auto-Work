'use client';
import { type Branch, type Rule, type Workflow } from '../../../../packages/core/src/admin/vedmaxWorkflow';
import styles from './VedmaxGraph.module.css';

export default function GenerationRules({kind, graph, update}:{
  kind:Branch; graph:Workflow; update:(rules:Rule[])=>void;
}) {
  const rules = graph[kind].rules ?? [];
  function move(index:number, offset:number) {
    const next = [...rules];
    [next[index],next[index+offset]] = [next[index+offset],next[index]];
    update(next);
  }
  return <div className={styles.rules}>
    {rules.length>0 && <h4>追加到提示词的要求</h4>}
    {rules.map((rule,index)=><div key={rule.id} className={styles.rule}>
      <label>要求 {index+1}<textarea maxLength={1000} value={rule.text}
        placeholder={kind==='image'?'例如：保持同组图片中的人物造型一致':'例如：镜头运动平稳，避免突然变焦'}
        onChange={e=>update(rules.map((item,i)=>i===index?{...item,text:e.target.value}:item))}/></label>
      <div><button type="button" disabled={index===0} onClick={()=>move(index,-1)}>上移</button>
        <button type="button" disabled={index===rules.length-1} onClick={()=>move(index,1)}>下移</button>
        <button type="button" onClick={()=>update(rules.filter((_,i)=>i!==index))}>移除要求 {index+1}</button></div>
    </div>)}
    <button type="button" className="production-button" disabled={rules.length>=12}
      onClick={()=>update([...rules,{id:crypto.randomUUID(),text:''}])}>添加生成要求</button>
  </div>;
}
