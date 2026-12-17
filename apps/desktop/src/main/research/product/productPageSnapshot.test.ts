import {expect,it,vi} from 'vitest';
import {collectProductPage} from './productPageSnapshot';
it('到达页底后读取轮播场景，即使页面正文持续变化也按场景采集',async()=>{
 let reads=0;
 const capture=vi.fn(async()=>{});
 const raw=await collectProductPage(async step=>{
   const n=reads++,active=n<3?'做周报':'生成演示';
   return {url:'https://example.com/',bodyLength:60,clipped:false,atEnd:true,text:'动态正文'+n,links:[],active,tabCount:2,sceneText:active+'的内容'+n};
 },async()=>{},true,capture);
 expect(capture.mock.calls).toHaveLength(2);
 expect(raw.text).toContain('【官网场景：做周报】');
 expect(raw.text).toContain('【官网场景：生成演示】');
 expect(raw.incomplete).toBe(false);
});
