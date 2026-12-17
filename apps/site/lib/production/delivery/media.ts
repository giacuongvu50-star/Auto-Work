import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {parseReferenceRegion,type ReferenceRegion} from '@gravity/core';
import { mediaRuntime } from './mediaRuntime';
const exec = promisify(execFile);
export interface AnalysisMedia { data: string; duration: number; hasAudio: boolean }
export function validateReferenceVideo(value: unknown): string {
  if(typeof value!=='string'||value.length>10_000_024||!/^data:video\/mp4;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error('INVALID_REFERENCE');
  const b64=value.slice(22),bytes=Buffer.from(b64,'base64');
  if(b64.length%4||bytes.length<12||bytes.toString('ascii',4,8)!=='ftyp')throw Error('INVALID_REFERENCE');
  return value;
}
export async function analysisMediaFile(source: string, window?: {start:number;end:number},region?:ReferenceRegion,options?:{timeoutMs?:number;editPreview?:boolean}): Promise<AnalysisMedia> {
  const root=path.resolve(process.cwd(),'../..');
  const runtime=mediaRuntime(root);
  const args=[runtime.script,source];
  if(options?.editPreview)args.push('--edit-preview');
  if(window)args.push('--start',String(window.start),'--end',String(window.end));
  const crop=parseReferenceRegion(region);if(crop)args.push('--region',JSON.stringify(crop));
  const {stdout}=await exec(runtime.executable,args,{...runtime.options,...(options?.timeoutMs?{timeout:options.timeoutMs}:{})});
  const result=JSON.parse(stdout) as AnalysisMedia;
  validateReferenceVideo(result.data);
  if(!Number.isFinite(result.duration)||result.duration<2||result.duration>(options?.editPreview?127:120.15)||typeof result.hasAudio!=='boolean')throw Error('INVALID_MEDIA_PROBE');
  return result;
}
export async function analysisMediaData(data: string, window?: {start:number;end:number},region?:ReferenceRegion) {
  const directory=await mkdtemp(path.join(tmpdir(),'gravity-production-'));
  try {
    const source=path.join(directory,'source.mp4');
    await writeFile(source,Buffer.from(validateReferenceVideo(data).slice(22),'base64'),{mode:0o600});
    return await analysisMediaFile(source,window,region);
  } finally { await rm(directory,{recursive:true,force:true}); }
}

export interface ContinuityFrames {first:string;last:string;duration:number;hasAudio:boolean;width:number;height:number}
export async function continuityFrames(source:string,cut?:{target:string;start:number;end:number}):Promise<ContinuityFrames> {
  const runtime=mediaRuntime(path.resolve(process.cwd(),'../..'));
  const args=[runtime.script,source,...(cut?['--shot-output',cut.target,'--start',String(cut.start),'--end',String(cut.end)]:['--frames'])];
  const {stdout}=await exec(runtime.executable,args,{...runtime.options,maxBuffer:12*1024*1024});
  const result=JSON.parse(stdout);
  if(![result.first,result.last].every(x=>typeof x==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(x))||!Number.isFinite(result.duration))throw Error('INVALID_CONTINUITY_FRAMES');
  return result;
}

export async function fitProviderShot(bytes:Buffer,duration:number):Promise<Buffer>{
  const runtime=mediaRuntime(path.resolve(process.cwd(),'../..'));
  const dir=await mkdtemp(path.join(tmpdir(),'gravity-fit-'));
  try{
    const source=path.join(dir,'source.mp4'),target=path.join(dir,'fitted.mp4');
    await writeFile(source,bytes,{mode:0o600});
    const {stdout}=await exec(runtime.executable,[runtime.script,source,'--fit-output',target,'--end',String(duration)],runtime.options);
    return JSON.parse(stdout).adjusted?await readFile(target):bytes;
  }finally{await rm(dir,{recursive:true,force:true});}
}

export async function renderLocalCard(plan:{text:string;width:number;height:number;duration:number;audio:boolean;roomTone:boolean}){
  const runtime=mediaRuntime(path.resolve(process.cwd(),'../..'));
  const directory=await mkdtemp(path.join(tmpdir(),'gravity-card-'));
  try{
    const input=path.join(directory,'plan.json'),target=path.join(directory,'card.mp4');
    await writeFile(input,JSON.stringify(plan),{mode:0o600});
    await exec(runtime.executable,[path.join(path.dirname(runtime.script),'production-edit.py'),'--card-clip',input,target],runtime.options);
    return await readFile(target);
  }finally{await rm(directory,{recursive:true,force:true});}
}
