import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile, access} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {homedir} from 'node:os';
import {videoEncoderPath} from '../video/videoEncoderPath';

const execute = promisify(execFile);
export interface RedubLine {
  kind: 'dialogue'|'voiceover';
  text: string;
  referenceText: string;
  direction: string;
  start: number;
  end: number;
  speed: number;
  voice: 'Serena'|'Ryan';
}
interface VoiceConfig {
  cosy?: {cli:string; model:string; tokenizer:string; campplus:string};
  qwen?: {python:string; model:string};
}
export function validateLine(line: RedubLine, duration: number) {
  if (!line || !['dialogue','voiceover'].includes(line.kind) ||
    !Number.isFinite(line.start) || !Number.isFinite(line.end) || line.start < 0 ||
    line.end > duration + 0.03 || line.end-line.start < 0.35 || line.end-line.start > 30 ||
    !Number.isFinite(line.speed) || line.speed < 0.75 || line.speed > 1.35 ||
    !['Serena','Ryan'].includes(line.voice)) throw Error('请选择片内 0.35 至 30 秒的单句区间');
  for (const value of [line.text,line.referenceText,line.direction]) {
    if (typeof value !== 'string' || value.length>350 || value.includes('\0')) throw Error('台词或表演要求过长');
  }
  if (!line.text.trim() || (line.kind==='dialogue'&&!line.referenceText.trim())) throw Error('请填写台词及对应的原声文本');
}

const mlxScript = `
import sys, soundfile as sf, numpy as np
from mlx_audio.tts.utils import load_model
model, text, voice, direction, output = sys.argv[1:]
engine = load_model(model)
chunks = [np.asarray(r.audio) for r in engine.generate_custom_voice(text=text, speaker=voice, language="Chinese", instruct=direction, max_tokens=1024)]
sf.write(output, np.concatenate(chunks), 24000)
`;

const torchScript = `
import sys, soundfile as sf, torch
from qwen_tts import Qwen3TTSModel
model, text, voice, direction, output = sys.argv[1:]
device = "cuda:0" if torch.cuda.is_available() else "cpu"
dtype = torch.float32 if device == "cpu" else (torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16)
engine = Qwen3TTSModel.from_pretrained(model, device_map=device, dtype=dtype, attn_implementation="eager", local_files_only=True)
audio, rate = engine.generate_custom_voice(text=text, speaker=voice, language="Chinese", instruct=direction)
sf.write(output, audio[0], rate)
`;

export function qwenVoiceScript(platform: NodeJS.Platform, arch: string) {
  return platform === 'darwin' && arch === 'arm64' ? mlxScript : torchScript;
}

export async function renderRedub(source:string, original:string, dir:string, line:RedubLine, duration:number, hasAudio:boolean) {
  validateLine(line,duration);
  const configPath=process.env.GRAVITY_VOICE_CONFIG || join(homedir(),'.gravity','voice.json');
  const config:VoiceConfig=await readFile(configPath,'utf8').then(text => JSON.parse(text.replace(/^\uFEFF/, ''))).catch(()=>{throw Error('未配置本机配音引擎，请检查 Gravity 配音配置文件 '+configPath);});
  const ff=videoEncoderPath().replace(/app\.asar([/\\])/,'app.asar.unpacked$1');
  const options={cwd:dir,timeout:300000,maxBuffer:4*1024*1024,windowsHide:true};
  const encode=(args:string[])=>execute(ff,['-nostdin','-v','error','-y',...args],options);
  const length=line.end-line.start, wav=join(dir,'line.wav'), output=join(dir,'video.mp4');
  if(line.kind==='dialogue'){
    const c=config.cosy;
    if(!c)throw Error('未配置 CosyVoice 3 对白引擎');
    if(!hasAudio)throw Error('原片没有角色参考音轨，请选择助手或旁白');
    const ref=join(dir,'reference.wav');
    await encode(['-ss',String(line.start),'-i',original,'-t',String(length),'-vn','-ar','24000','-ac','1',ref]);
    const args=['--cpu','--threads','4','--model',c.model,'--speech-tokenizer',c.tokenizer,'--campplus',c.campplus,
      '--prompt-audio',ref,'--prompt-text',line.referenceText,'--text',line.text,'--speed',String(line.speed),'--seed','43','--output',wav];
    if(line.direction.trim())args.push('--mode','instruct','--instruction',line.direction);
    await execute(c.cli,args,process.platform === 'darwin' ? {...options,env:{...process.env,DYLD_LIBRARY_PATH:dirname(c.cli)}} : options);
  }else{
    const q=config.qwen;
    if(!q)throw Error('未配置 Qwen3-TTS 旁白引擎');
    await execute(q.python,['-c',qwenVoiceScript(process.platform, process.arch),q.model,line.text,line.voice,line.direction,wav],
      {...options,env:{...process.env,HF_HUB_OFFLINE:'1',PYTHONUTF8:'1'}});
  }
  await access(wav);
  const {stderr}=await execute(ff,['-hide_banner','-i',wav,'-f','null','-'],options);
  const match=stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const seconds=match?3600*Number(match[1])+60*Number(match[2])+Number(match[3]):0;
  const tempo=line.kind==='voiceover'?line.speed:1;
  if(!seconds || seconds/tempo>length+0.04)throw Error('生成台词超过所选区间，请缩短台词、加快语速或调整结束时间');
  const delay=Math.round(line.start*1000);
  const track='[1:a]atempo='+tempo+',aresample=48000,aformat=channel_layouts=stereo,adelay='+delay+'|'+delay+',apad[voice]';
  // The shared stereo centre includes dialogue and may include music. Preserve the side signal in the chosen interval.
  const bed=hasAudio?"[0:a]aformat=channel_layouts=stereo,aeval='if(between(t,"+line.start+","+line.end+"),(val(0)-val(1))/2,val(0))|if(between(t,"+line.start+","+line.end+"),(val(1)-val(0))/2,val(1))'[bed]":'anullsrc=r=48000:cl=stereo[bed]';
  await encode(['-i',source,'-i',wav,'-filter_complex',bed+';'+track+';[bed][voice]amix=inputs=2:normalize=0,alimiter=level=0:limit=0.98[a]',
    '-map','0:v:0','-map','[a]','-c:v','copy','-c:a','aac','-b:a','192k','-t',String(duration),'-movflags','+faststart',output]);
  return output;
}
