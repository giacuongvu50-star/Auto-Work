import {describe,expect,it} from 'vitest';
import {resolveUpstreamInputs,type Asset,type CanvasDetail,type CanvasNodeRecord} from '@gravity/core';
import {matchWebsiteReferences as match} from './websiteMatching';

const task={topic:'记忆提醒',angle:'设置日程'};
function asset(title:string,body=''):Asset {
 return {id:'web_'+title,kind:'real',profileId:'p',type:'image',filePath:title+'.png',tags:['官网素材'],title,body,createdAt:1};
}
const library=[asset('官网首页截图','助手提醒'),asset('提醒设置界面'),asset('品牌标志'),asset('提醒二维码'),asset('全网比价界面')];
function graph(...names:string[]):Pick<CanvasDetail,'nodes'|'edges'> {
 return {nodes:names.map((name,i)=>({id:String(i),type:name.includes('视频')?'VideoGenNode':'ImageGenNode',position:{x:100,y:i*400},data:{snapshot:{name}}})),edges:[]};
}
describe('官网参考图',()=>{
 it('selects according to the shot, reuses one card and preserves a manual disconnect',()=>{
  const g=graph('镜1 提醒设置界面','镜2 提醒设置界面 视频','角色 · 小林','场景 · 办公室','镜3 品牌落版');
  expect(match(g,task,library,'p')).toBe(true);
  expect(g.nodes).toHaveLength(7);
  expect(g.edges).toHaveLength(3);
  expect(resolveUpstreamInputs('0',g.nodes,g.edges).imageUrls).toEqual(['提醒设置界面.png']);
  expect(resolveUpstreamInputs('4',g.nodes,g.edges).imageUrls).toEqual(['品牌标志.png']);
  expect(match(g,task,library,'p')).toBe(false);
  g.edges.pop();
  expect(match(g,task,library,'p')).toBe(false);
 });
 it('keeps the first frame while matching a dedicated comparison asset',()=>{
  const g=graph('镜1 全网比价 视频','角色');
  g.nodes[1].data.snapshot!.media_url='first.png';
  g.edges.push({source:'1',target:'0',id:'first',targetHandle:'first_frame'});
  match(g,{topic:'全网比价'},library,'p');
  const up=resolveUpstreamInputs('0',g.nodes,g.edges);
  expect(up.firstFrameUrl).toBe('first.png');
  expect(up.imageUrls).toContain('全网比价界面.png');
 });
 it('does not invent feature screenshots or use other profiles or QR codes',()=>{
  const g=graph('镜2 全网比价界面','镜3 角色');
  expect(match(g,{topic:'比价'},[asset('官网首页截图'),asset('比价二维码'),{...asset('比价'),profileId:'q'}],'p')).toBe(false);
 });
 it('preserves personal choices and manual input files',()=>{
  const g=graph('提醒设置界面','提醒通知');
  g.nodes[1].data.websiteMode='off';
  g.nodes.push({id:'manual',type:'ImageCard',position:{x:1,y:1},data:{}} as CanvasNodeRecord);
  g.edges.push({id:'e',source:'manual',target:'0',targetHandle:'ref_images'});
  expect(match(g,task,library,'p')).toBe(false);
 });
});
