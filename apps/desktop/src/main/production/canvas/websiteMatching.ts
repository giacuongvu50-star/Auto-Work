import {isH3Model, resolveVideoModel, type Asset, type CanvasDetail, type PlanTask} from '@gravity/core';

type Graph=Pick<CanvasDetail,'nodes'|'edges'>;
type Task=Pick<PlanTask,'topic'|'angle'>;
const concepts=[
  /提醒|通知|闹钟|日程|待办|remind/i,
  /记忆|偏好|记得|记住|memory/i,
  /比价|到手价|低价|价格对比|全网搜价|price comparison/i,
  /周报|报告|报表|report/i,
  /聊天|问答|对话|助手|chat/i,
  /幻灯片|演示文稿|ppt/i,
  /表格|excel/i,
  /文档|word/i,
  /下载|安装|download/i,
];
const brand=/品牌|标志|片尾|片头|收尾|落版|封面|定格|logo/i;
const logo=/品牌标志|商标|logo/i;
const ui=/屏幕|手机|界面|操作|功能|演示|页面|对话框|截图|app\b/i;
const exclude=/二维码|客服|企业微信|收款|扫码|qrcode|qr[-_. ]|头像|条形码/i;

function terms(text:string){
  return new Set((text.toLowerCase().match(/[a-z0-9]{3,}/g)??[]).filter(Boolean)
    .concat(Array.from(text.matchAll(/(?=([\u4e00-\u9fff]{2}))/g),m=>m[1])));
}

export function matchWebsiteReferences(graph:Graph, task:Task, assets:Asset[], profileId:string){
  const {nodes,edges}=graph;
  const available=assets.filter(a=>a.profileId===profileId&&a.kind==='real'&&a.id.startsWith('web_')&&a.tags.includes('官网素材'));
  const intro=available.find(a=>a.title==='官网产品介绍')?.body?.split('来源 ')[0].slice(0,350)??'';
  const pictures=available.filter(a=>a.type==='image'&&a.filePath&&!exclude.test(a.title+' '+a.body?.split('来源 ').at(-1)));
  if(!pictures.length)return false;
  const title=task.topic+' '+(task.angle??'');
  const pool=pictures.map(a=>{
    const label=a.title+' '+(a.body?.split('来源 ')[0]??'');
    const home=a.title==='官网首页截图';
    return {a,home,label,description:label+(home?intro:''),words:terms(label),mark:logo.test(a.title)};
  });
  const targets=nodes.filter(n=>n.type==='ImageGenNode'||(n.type==='VideoGenNode'&&isH3Model(resolveVideoModel(n.data.params?.model))));
  const shots=targets.filter(n=>/^镜\s*\d/.test(n.data.snapshot?.name??''));
  const lastShot=shots.at(-1)?.data.snapshot?.name?.match(/^镜\s*(\d+)/)?.[1];
  const x=Math.min(0,...nodes.filter(n=>!n.data.websiteReference).map(n=>n.position.x))-390;
  let y=Math.min(...targets.map(n=>n.position.y));
  let changed=false;
  for(const node of targets){
    const name=node.data.snapshot?.name??'';
    if(node.data.websiteMode==='off'||node.data.websiteAutoId||/^(角色|人物|主角)|定妆|肖像|角色设定/.test(name))continue;
    const inputs=edges.filter(e=>e.target===node.id&&e.targetHandle==='ref_images');
    // Respect hand-picked files and never replace a first/last frame.
    if(inputs.some(e=>{
      const src=nodes.find(n=>n.id===e.source);
      return !src||src.type!=='ImageGenNode'||src.data.ref_id;
    }) || (node.type==='VideoGenNode'&&inputs.length))continue;
    const prompt=name+' '+(node.data.params?.prompt??'');
    const style=/风格基准|品牌风格/.test(name);
    const shot=name.match(/^镜\s*(\d+)/)?.[1];
    if(/^场景/.test(name)&&!ui.test(name))continue;
    const feature=concepts.some(re=>re.test(prompt));
    const screen=ui.test(prompt)||feature;
    const bookend=shot&&(shot==='1'||shot===lastShot);
    const closing=brand.test(name)||/展示标志|品牌露出|logo/i.test(prompt);
    const comparison=/比价|到手价|价格对比/.test(name)||(/比价|到手价|价格对比/.test(title)&&!concepts.some(re=>re.test(name)));
    if(!screen&&!closing&&!style&&!bookend&&!/场景|产品|封面|画面/.test(name))continue;
    const words=terms(prompt);
    const ranked=pool.map(p=>{
      if(p.mark)return {p,score:closing||style?100:bookend?4:0};
      // Do not represent an unrelated homepage as evidence of a price comparison.
      if(comparison&&!/比价|到手价|价格对比|price comparison/i.test(p.label))return {p,score:0};
      let score=0;
      for(const re of concepts)if(re.test(p.description)){
        if(re.test(name))score+=32;
        if(re.test(prompt))score+=12;
        if(re.test(title))score+=5;
      }
      let overlap=0;
      for(const word of p.words)if(words.has(word))overlap++;
      score+=Math.min(overlap,8);
      if(p.home&&(screen||style))score+=3;
      if(!screen&&!style&&!closing&&score<9)score=0;
      if(!p.home&&score>0)score+=2;
      return {p,score};
    }).sort((a,b)=>b.score-a.score||a.p.a.id.localeCompare(b.p.a.id));
    const best=ranked[0];
    if(!best||best.score<3)continue;
    const asset=best.p.a;
    let ref=nodes.find(n=>n.data.websiteReference&&n.data.ref_id===asset.id);
    if(!ref){
      while(nodes.some(n=>Math.abs(n.position.x-x)<340&&Math.abs(n.position.y-y)<380))y+=420;
      ref={id:'site_'+asset.id,type:'AssetCard',position:{x,y},data:{
        websiteReference:true,ref_type:'asset',ref_id:asset.id,
        snapshot:{name:asset.title,media_url:asset.filePath,thumbnail_url:asset.filePath}}};
      nodes.push(ref);
    }
    // The image provider consumes reference #1. Video keeps its generated first frame first.
    edges.unshift({id:ref.id+'_'+node.id,source:ref.id,target:node.id,sourceHandle:'image',
      targetHandle:'ref_images',type:'default',style:{stroke:'#0d9488',strokeWidth:2},
      data:{role:'reference',portType:'image',websiteAuto:true}});
    // Preserve a deliberate disconnect across reloads.
    node.data.websiteAutoId=asset.id;
    changed=true;
  }
  return changed;
}
