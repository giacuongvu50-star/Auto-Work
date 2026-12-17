import {afterAll,beforeAll,it,expect,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
vi.mock('electron',()=>({BrowserWindow:class{},nativeImage:{}}));
vi.mock('../video/explainerSpeech',()=>({synthesizeNarration:vi.fn()}));
// 可用与 Windows 随包编码器同期的本机二进制复查旧版滤镜兼容性。
vi.mock('../video/videoEncoderPath', async importOriginal => {
 const actual = await importOriginal<typeof import('../video/videoEncoderPath')>();
 return { videoEncoderPath: () => process.env.GRAVITY_TEST_FFMPEG_PATH || actual.videoEncoderPath() };
});
import {runVideoEncoder} from '../video/explainerRender';
import {probeReplicaVideo,analysisReplicaMedia,generationReplicaMedia,renderReplicaShot,composeReplicaMedia} from './replicaMedia';
import {DEFAULT_REPLICA_OPTIONS,type ReplicaShot} from '@gravity/core';
const dir=mkdtempSync(join(tmpdir(),'复刻 Windows 空格 #-')),source=join(dir,'原片 #1.mp4');
const shot:ReplicaShot={id:'s',start:.2,end:1.7,title:'测试',observed:{picture:'测试图',action:'',camera:'',speech:'',sound:'正弦测试音',uncertainty:''},target:{picture:'测试图',action:'',camera:'',dialogue:'',sound:'',subtitle:''}};
beforeAll(async()=>{await runVideoEncoder(['-f','lavfi','-i','testsrc=size=320x240:rate=24','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',source],dir);},20000);
afterAll(()=>rmSync(dir,{recursive:true,force:true}));
it('实际编码：保留分析音轨，短参考补齐服务最小时长，成片严格回到原镜头节奏',async()=>{
 const original=await probeReplicaVideo(source);expect(original.hasAudio).toBe(true);expect(Math.abs(original.duration-2)).toBeLessThan(.05);
 const analysis=await analysisReplicaMedia(source,join(dir,'analysis'));expect((await probeReplicaVideo(analysis)).hasAudio).toBe(true);
 const ref=await generationReplicaMedia(source,join(dir,'reference'),shot);expect((await probeReplicaVideo(ref.path)).duration).toBeCloseTo(2,1);expect((await probeReplicaVideo(ref.path)).hasAudio).toBe(false);
 const edit=await renderReplicaShot(source,undefined,shot,{...DEFAULT_REPLICA_OPTIONS,mode:'edit'},join(dir,'edit'),null);expect((await probeReplicaVideo(edit)).duration).toBeCloseTo(1.5,1);
 const rebuilt=await renderReplicaShot(source,source,shot,{...DEFAULT_REPLICA_OPTIONS,audio:'generated'},join(dir,'rebuilt'),null);expect((await probeReplicaVideo(rebuilt)).duration).toBeCloseTo(1.5,1);
 const final=await composeReplicaMedia([edit,rebuilt],join(dir,'final'),[1.5,1.5]);expect((await probeReplicaVideo(final)).duration).toBeCloseTo(3,1);
},30000);
it('连续短镜头不会累计帧取整和音频填充造成的时长漂移',async()=>{
 const short=await renderReplicaShot(source,undefined,{...shot,start:0,end:.41},{...DEFAULT_REPLICA_OPTIONS,mode:'edit'},join(dir,'short'),null);
 const final=await composeReplicaMedia(Array(30).fill(short),join(dir,'fractional-final'),Array(30).fill(.41));
 expect(Math.abs((await probeReplicaVideo(final)).duration-12.3)).toBeLessThan(.05);
},30000);

it('按原片时间取切点前末帧和切点后首帧，支持非整帧时间',async()=>{
  const {readReplicaCutFrames}=await import('./replicaCutFrames');
  const file=join(dir,'cut-colors.mp4');
  await runVideoEncoder(['-f','lavfi','-i','color=red:size=64x64:rate=4:duration=1','-f','lavfi','-i','color=blue:size=64x64:rate=4:duration=1','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[out]','-map','[out]','-c:v','libx264',file],dir);
  const [early,exact,late,last]=await readReplicaCutFrames(file,[.5,1,1.01,1.99],()=>{});
  expect(early!.before).toMatch(/^data:image\/jpeg;base64,/);
  expect(early!.before).toBe(early!.after);
  expect(exact!.before).toBe(early!.after);
  expect(exact!.after).not.toBe(exact!.before);
  expect(late!.before).toBe(exact!.after);
  expect(late!.after).toBe(late!.before);
  expect(last!.after).toBeUndefined();
});
