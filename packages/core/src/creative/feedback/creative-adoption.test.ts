import {it,expect} from 'vitest';
import {adoptedCreativeAssets} from './creative-adoption';
const variant={body:'正文',notes:'参考制作单：brief'} as any;
const assets=[{id:'brief',taskId:'t',tags:['creative-draft'],body:'{"plan":{"body":"正文"}}'},{id:'out',taskId:'t',filePath:'/out.png',tags:['creative-output','brief:brief']},{id:'r',taskId:'t',createdAt:1,tags:['creative-review'],body:'{"outputId":"out","accepted":true}'}] as any[];
it('只采用对应制作单、正文及通过记录的成品',()=>{expect(adoptedCreativeAssets(assets,'t',variant).map(a=>a.id)).toEqual(['out']);expect(adoptedCreativeAssets(assets,'other',variant)).toEqual([]);expect(adoptedCreativeAssets(assets,'t',{...variant,body:'新正文'})).toEqual([]);});
it.each([{source:'reference'},{deletedAt:1},{filePath:''},{tags:['creative-output','brief:brief','placeholder']}])('不可用文件不进入发布推荐 %j',patch=>{expect(adoptedCreativeAssets([assets[0],{...assets[1],...patch},assets[2]],'t',variant)).toEqual([]);});
it('最新拒收覆盖旧通过记录',()=>{expect(adoptedCreativeAssets([...assets,{...assets[2],id:'new',createdAt:2,body:'{"outputId":"out","accepted":false}'}],'t',variant)).toEqual([]);});

it('原创六图按整组验收顺序进入发布，缺页不返回半组',()=>{
 const pages=Array.from({length:6},(_,i)=>({id:i?'p'+i:'out',taskId:'t',type:'image',filePath:'/page'+i+'.png',tags:['creative-output',i?'series:brief':'brief:brief']}));
 const data=[{...assets[0],body:JSON.stringify({plan:{body:'正文',imageDelivery:{count:6,cover:true}}})},...pages.map((p,i)=>({...p,body:i?'{}':JSON.stringify({pages:pages.map(a=>({assetId:a.id}))})})),assets[2]];
 const original={...variant,notes:'自主创作方案：brief'};
 expect(adoptedCreativeAssets(data,'t',original).map(a=>a.id)).toEqual(pages.map(a=>a.id));
 expect(adoptedCreativeAssets(data.filter(a=>a.id!=='p3'),'t',original)).toEqual([]);
});
