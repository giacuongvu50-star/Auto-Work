import { expect, it, vi } from 'vitest';
import { resolveVideoEncoderPath } from './videoEncoderPath';
it.each(['x64','arm64'])('Windows %s 中文空格资源目录使用随包编码器', arch=>{
 const path=String.raw`C:\用户\张 三\Gravity\resources\ffmpeg\ffmpeg.exe`,loadInstaller=vi.fn(()=>{throw Error('不支持该架构');});
 expect(resolveVideoEncoderPath({platform:'win32',arch,resourcesPath:String.raw`C:\用户\张 三\Gravity\resources`,exists:p=>p===path,loadInstaller})).toBe(path);
 expect(loadInstaller).not.toHaveBeenCalled();
});
it('ARM64 资源缺失时在请求编码器时给出可恢复错误',()=>{
 const loadInstaller=vi.fn();expect(()=>resolveVideoEncoderPath({platform:'win32',arch:'arm64',exists:()=>false,loadInstaller})).toThrow('重新安装');expect(loadInstaller).not.toHaveBeenCalled();
});
it('其他平台仍使用本机依赖，并检查文件存在',()=>{
 expect(resolveVideoEncoderPath({platform:'darwin',arch:'arm64',exists:()=>true,loadInstaller:()=>({path:'/工具/ffmpeg'})})).toBe('/工具/ffmpeg');
 expect(()=>resolveVideoEncoderPath({platform:'win32',arch:'x64',exists:()=>false,loadInstaller:()=>({path:'missing'})})).toThrow('缺失');
});
