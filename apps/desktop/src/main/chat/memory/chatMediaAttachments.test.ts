import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { copyChatMedia } from './chatMediaAttachments';
import { buildExpandedUserContent } from '../../agent/attachmentContent';
const roots:string[]=[];
function fixture(){const dir=mkdtempSync(join(tmpdir(),'gravity-chat-media-'));roots.push(dir);return dir;}
afterEach(()=>roots.splice(0).forEach(dir=>rmSync(dir,{recursive:true,force:true})));
it('图片与视频独立复制到附件目录，保留名称类型和大小',()=>{const root=fixture();const image=join(root,'参考 图片.PNG'),video=join(root,'视频.mp4');writeFileSync(image,'image');writeFileSync(video,'video');const result=copyChatMedia([image,video],join(root,'copy'));expect(result.map(a=>a.ext)).toEqual(['png','mp4']);expect(result[0].name).toBe('参考 图片.PNG');expect(readFileSync(result[1].filePath,'utf8')).toBe('video');expect(result[0].size).toBe(5);});
it('任意一个文件无效时不留下半份导入结果',()=>{const root=fixture(),dest=join(root,'copy');mkdirSync(dest);const valid=join(root,'ok.png'),invalid=join(root,'bad.txt');writeFileSync(valid,'image');writeFileSync(invalid,'text');expect(()=>copyChatMedia([valid,invalid],dest)).toThrow('请选择');expect(readdirSync(dest)).toEqual([]);expect(()=>copyChatMedia(Array(5).fill(valid),dest)).toThrow('最多添加 4');});
it('媒体二进制不作为文本发送，也不声称已分析画面',()=>{const root=fixture(),filePath=join(root,'ref.png');writeFileSync(filePath,'SECRET BINARY');const text=buildExpandedUserContent('想借鉴节奏',[{id:'a',name:'ref.png',ext:'png',filePath,size:13}]);expect(text).not.toContain('SECRET BINARY');expect(text).toContain('尚未分析');expect(text).toContain('一次只问一个问题');expect(text).toContain('想借鉴节奏');});
it('原有文本附件继续传递内容',()=>{const root=fixture(),filePath=join(root,'plan.md');writeFileSync(filePath,'计划书正文');expect(buildExpandedUserContent('帮我看看',[{id:'a',name:'plan.md',ext:'md',filePath,size:18}])).toContain('计划书正文');});
