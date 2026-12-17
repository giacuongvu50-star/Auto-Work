import {afterEach,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({empty:false,pixels:Buffer.alloc(96*96*4,255)}));
vi.mock('electron',()=>({nativeImage:{createFromBuffer:()=>({isEmpty:()=>state.empty,resize:()=>({toBitmap:()=>state.pixels})})}}));
import {assertUsableGeneratedImage} from './imageQuality';
afterEach(()=>{state.empty=false;state.pixels=Buffer.alloc(96*96*4,255)});
it('白图和近白图不能标为成功',()=>{
 expect(()=>assertUsableGeneratedImage(new Uint8Array([1]))).toThrow('近乎空白');
 state.pixels[0]=250;expect(()=>assertUsableGeneratedImage(new Uint8Array([1]))).toThrow('近乎空白');
});
it('正常主体与白背景有明显对比的画面允许保存',()=>{
 for(let i=0;i<state.pixels.length/3;i+=4){state.pixels[i]=40;state.pixels[i+1]=80;state.pixels[i+2]=130;}
 expect(()=>assertUsableGeneratedImage(new Uint8Array([1]))).not.toThrow();
});
it('图片无法解码时返回明确错误',()=>{state.empty=true;expect(()=>assertUsableGeneratedImage(new Uint8Array([1]))).toThrow('无法读取')});
