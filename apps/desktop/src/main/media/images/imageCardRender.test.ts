import { afterEach, expect, it, vi } from "vitest";
import { readFile, access } from 'node:fs/promises';
import { dirname } from 'node:path';
const state=vi.hoisted(()=>({closed:false,overflow:false,loadError:false,documentPath:'',html:'',png:Buffer.from('png'),windows:[] as unknown[]}));
vi.mock('electron',()=>({BrowserWindow:class {
 constructor(options:unknown){state.windows.push(options);}
 async loadFile(path:string){state.documentPath=path;state.html=await readFile(path,'utf8');if(state.loadError)throw new Error('load failed');}
 isDestroyed(){return state.closed;}
 webContents={executeJavaScript:vi.fn(async(code:string)=>code.startsWith('Array.from')?state.overflow:undefined),capturePage:vi.fn(async()=>({toPNG:()=>state.png}))};
 destroy(){state.closed=true;}
}}));
import { imageCardHtml,renderImageCard } from './imageCardRender';
const art='data:image/png;base64,aGVsbG8=';
const copy={heading:'做一个小程序多少钱',takeaway:'需求范围决定开发工作量',points:['登录与支付功能需要明确','接口集成要结合实际业务','维护边界也要事先确认']};
afterEach(()=>{state.closed=false;state.overflow=false;state.loadError=false;state.documentPath='';state.html='';state.windows=[];});
it('用真实中文排版而不是模型画字，用户文本不能注入网页',()=>{
 const html=imageCardHtml({...copy,heading:'<script>中文</script>'},false,art);
 expect(html).toContain('lang="zh-CN"');expect(html).toContain(copy.takeaway);expect(html).toContain('&lt;script&gt;中文&lt;/script&gt;');expect(html).not.toContain('<script>');
 expect(html).toContain('PingFang SC');
});
it('导出高清 PNG 并关闭渲染窗口',async()=>{
 expect(await renderImageCard(copy,false,art)).toEqual(state.png);expect(state.windows[0]).toMatchObject({width:1600,height:1200,show:false});expect(state.closed).toBe(true);
});
it('文字溢出时拒绝保存被裁切的图片并关闭窗口',async()=>{
 state.overflow=true;await expect(renderImageCard(copy,false,art)).rejects.toThrow('精简文字');expect(state.closed).toBe(true);
 await expect(access(dirname(state.documentPath))).rejects.toThrow();
});

it('大图使用本地文档加载，导航地址不包含图片，完成后删除临时文件',async()=>{
 const largeArt='data:image/png;base64,'+'A'.repeat(4*1024*1024);
 expect(await renderImageCard(copy,true,largeArt)).toEqual(state.png);
 expect(state.html).toContain(largeArt);
 expect(state.documentPath).not.toContain('data:');
 expect(state.documentPath.length).toBeLessThan(1024);
 expect(state.windows[0]).toMatchObject({width:1080,height:1920,webPreferences:{sandbox:true,nodeIntegration:false}});
 await expect(access(dirname(state.documentPath))).rejects.toThrow();
});

it('加载失败也关闭窗口并删除临时文档',async()=>{
 state.loadError=true;
 await expect(renderImageCard(copy,false,art)).rejects.toThrow('load failed');
 expect(state.closed).toBe(true);
 await expect(access(dirname(state.documentPath))).rejects.toThrow();
});

it('插画为主体，只印标题和一句观点，不输出三列要点',()=>{
 const html=imageCardHtml(copy,false,art);expect(html).toContain('class="art"');expect(html).not.toContain('<article>');expect(html).not.toContain(copy.points[0]);
 expect(()=>imageCardHtml(copy)).toThrow('需要有效的插画');
 expect(()=>imageCardHtml(copy,false,'https://example.com/a.png')).toThrow('需要有效的插画');
});
it('总览准确印出全部五项，中文转义且保留图文分层',()=>{
 const points=['备份：确认可恢复','环境变量：核对配置','关键路径：验证主流程','回滚：准备退回步骤','监控：检查日志与告警'];
 const html=imageCardHtml({heading:'软件上线前检查五件事',takeaway:'先总览，再逐项检查',points,showPoints:true},true,art);
 for(const point of points)expect(html).toContain(point);
 expect(html.match(/<li>/g)).toHaveLength(5);
 expect(html).toContain('class="art"');
});
it('统一排版编号，不重复文案序号，也不删正文中的数值',()=>{
 const html=imageCardHtml({...copy,showPoints:true,points:['1. 备份数据','2、环境变量','3.5 秒内检查完成']},true,art);
 expect(html).toContain('<b>1</b><span>备份数据');
 expect(html).toContain('<b>2</b><span>环境变量');
 expect(html).toContain('3.5 秒内检查完成');
});
it('旧版密集列表和制作指令不挤占插画，也不截断目录',()=>{
 const html=imageCardHtml({...copy,showPoints:true,points:['总目录：备份、环境变量、关键路径、回滚、监控','本页展开：回滚','手保持悬停不按下','画面用剪贴板表示可复制']},true,art);
 expect(html).not.toContain('<ol');expect(html).toContain(copy.takeaway);
 const dense=imageCardHtml({...copy,showPoints:true,points:Array.from({length:9},(_,i)=>`第${i+1}项检查`)},true,art);
 expect(dense).not.toContain('<ol');
});
it('分项保留三条简短行动说明，总览完整短目录使用两列',()=>{
 const html=imageCardHtml({...copy,showPoints:true,points:['准备回滚步骤','确认命令可复制','发布前完成核对']},true,art);
 expect(html.match(/<li>/g)).toHaveLength(3);
 expect(html).toContain('grid-template-columns:repeat(1,');
 const overview=imageCardHtml({...copy,showPoints:true,points:['备份','环境变量','关键路径','回滚','监控']},true,art);
 expect(overview.match(/<li>/g)).toHaveLength(5);
 expect(overview).toContain('grid-template-columns:repeat(2,');
});
