import { expect, it, vi } from 'vitest';
import { generateReviewedImage } from './generateReviewedImage';
import { GeneratedImageTextError } from './imageTextInspection';
import { prepareImageVisualPrompt, IMAGE_PROMPT_MAX } from '@gravity/core';
const image = (n: number) => ({buffer:new Uint8Array([n]),mimeType:'image/png',prompt:'scene'} as const);
const request = {prompt:'桌上三张空白卡片',modelId:'image-01' as const,aspectRatio:'4:3' as const};
it('only replaces rejected text artwork and preserves generation options',async()=>{
 const generate=vi.fn().mockResolvedValueOnce(image(1)).mockResolvedValueOnce(image(2));
 const inspect=vi.fn().mockRejectedValueOnce(new GeneratedImageTextError()).mockResolvedValueOnce(undefined);
 expect(await generateReviewedImage({name:'test',generate},request,inspect)).toMatchObject(image(2));
 expect(generate).toHaveBeenCalledTimes(2);
 expect(generate.mock.calls[1][0]).toMatchObject({modelId:request.modelId,aspectRatio:'4:3'});
 expect(generate.mock.calls[1][0].prompt).toContain(request.prompt);
 expect(inspect.mock.calls.map(call=>call[0][0])).toEqual([1,2]);
});
it('repair keeps count and anatomy rules and stays within the provider prompt limit',async()=>{
 const generate=vi.fn().mockResolvedValue(image(1));
 const inspect=vi.fn().mockRejectedValueOnce(new GeneratedImageTextError()).mockResolvedValueOnce(undefined);
 await generateReviewedImage({name:'test',generate},{...request,prompt:prepareImageVisualPrompt(request.prompt)},inspect);
 const prompt=generate.mock.calls[1][0].prompt;
 expect(prompt).toContain('卡片恰好 3 个');
 expect(prompt).toContain('不能把左臂接成右手');
 expect(prompt.length).toBeLessThanOrEqual(IMAGE_PROMPT_MAX);
});
it('accepts a good original without an extra paid call',async()=>{
 const generate=vi.fn().mockResolvedValue(image(1));
 await generateReviewedImage({name:'test',generate},request,vi.fn().mockResolvedValue(undefined));
 expect(generate).toHaveBeenCalledTimes(1);
});
it('does not loop when the repaired artwork is still invalid',async()=>{
 const generate=vi.fn().mockResolvedValue(image(1));
 await expect(generateReviewedImage({name:'test',generate},request,vi.fn().mockRejectedValue(new GeneratedImageTextError()))).rejects.toBeInstanceOf(GeneratedImageTextError);
 expect(generate).toHaveBeenCalledTimes(2);
});
it('never retries infrastructure errors or text-bearing real references',async()=>{
 for(const [reference,error] of [[undefined,new Error('inspector unavailable')],['data:image/png;base64,AA',new GeneratedImageTextError()]] as const){
  const generate=vi.fn().mockResolvedValue(image(1));
  await expect(generateReviewedImage({name:'test',generate},{...request,referenceImageDataUrl:reference},vi.fn().mockRejectedValue(error))).rejects.toBe(error);
  expect(generate).toHaveBeenCalledTimes(1);
 }
});

it('repairs actual anatomy findings and rechecks the replacement',async()=>{
 const generate=vi.fn().mockResolvedValue(image(1));
 const inspect=vi.fn().mockResolvedValue(undefined);
 const review=vi.fn().mockResolvedValueOnce({verdict:'reject',defects:[{category:'anatomy',evidence:'左臂连接了右手',repair:'让左肩肘腕和左手拇指方向一致'}]}).mockResolvedValueOnce({verdict:'pass',defects:[]});
 const result=await generateReviewedImage({name:'test',generate},request,inspect,review);
 expect(result.attempts).toBe(2);
 expect(result.visualReview?.verdict).toBe('pass');
 expect(generate.mock.calls[1][0].prompt).toContain('左肩肘腕');
 expect(review).toHaveBeenCalledTimes(2);
});
it('uncertain visual review is retained for preview without claiming a pass or paid retries',async()=>{
 const generate=vi.fn().mockResolvedValue(image(1));
 await expect(generateReviewedImage({name:'test',generate},request,vi.fn().mockResolvedValue(undefined),vi.fn().mockResolvedValue({verdict:'uncertain',defects:[]}))).resolves.toMatchObject({attempts:1,visualReview:{verdict:'uncertain'}});
 expect(generate).toHaveBeenCalledTimes(1);
});

it('composition repair can change the defective pose and records both rejected attempts',async()=>{
 const generate=vi.fn().mockResolvedValue(image(1));
 const review=vi.fn().mockResolvedValue({verdict:'reject',defects:[{category:'anatomy',evidence:'右手接在左臂',repair:'改变手腕朝向使左臂与左手一致'}]});
 const rejected=vi.fn();
 await expect(generateReviewedImage({name:'test',generate},request,vi.fn().mockResolvedValue(undefined),review,rejected)).rejects.toThrow('人物手部或肢体结构');
 expect(generate).toHaveBeenCalledTimes(2);
 expect(generate.mock.calls[1][0].prompt).toContain('修复优先于原描述中冲突');
 expect(generate.mock.calls[1][0].prompt).not.toContain('保持主体、动作、构图');
 expect(rejected.mock.calls.map(call=>call[1])).toEqual([1,2]);
});

it('横竖排列与正常裁切保留原图，不增加重绘费用',async()=>{
 const generate=vi.fn().mockResolvedValue(image(1));
 const review=vi.fn().mockResolvedValue({verdict:'reject',defects:[
 {category:'composition',evidence:'卡片纵向排列而非横向',repair:'改为横向'},
 {category:'anatomy',evidence:'前臂入镜，肘部不可见，画面边缘截断且无肩部连接',repair:'让肘部可见'},
 {category:'relevance',evidence:'手从上方入镜而非右上方',repair:'改入镜方向'}]});
 await expect(generateReviewedImage({name:'test',generate},request,vi.fn(),review)).resolves.toMatchObject({attempts:1,buffer:new Uint8Array([1])});
 expect(generate).toHaveBeenCalledTimes(1);
});
it('裁切同时存在可见错接仍阻断',async()=>{
 const review=vi.fn().mockResolvedValue({verdict:'reject',defects:[{category:'anatomy',evidence:'肩部出框，右手接在左臂',repair:'纠正错接'}]});
 await expect(generateReviewedImage({name:'test',generate:vi.fn().mockResolvedValue(image(1))},request,vi.fn(),review)).rejects.toThrow('肢体结构');
});
it('预算不足时首次请求和自动修复都在服务商调用前拦截',async()=>{
 const provider={generate:vi.fn(async()=>({buffer:new Uint8Array([1]),mimeType:'image/png'}))} as any;
 const blocked=()=>{throw new Error('任务预算达到上限');};
 await expect(generateReviewedImage(provider,{prompt:'scene'},async()=>{},undefined,undefined,undefined,blocked)).rejects.toThrow('预算');
 expect(provider.generate).not.toHaveBeenCalled();
 const gate=vi.fn((repair:boolean)=>{if(repair)blocked();});
 await expect(generateReviewedImage(provider,{prompt:'scene'},async()=>{throw new GeneratedImageTextError();},undefined,undefined,undefined,gate)).rejects.toThrow('预算');
 expect(provider.generate).toHaveBeenCalledTimes(1);expect(gate).toHaveBeenLastCalledWith(true);
});

it('肤质与眼神问题保留为预览建议，不自动增加付费重绘',async()=>{
 const generate=vi.fn().mockResolvedValue(image(1));
 const review=vi.fn().mockResolvedValue({verdict:'reject',defects:[{category:'realism',evidence:'面部蜡感，眼神僵硬',repair:'减少磨皮，调整眼部光线'}]});
 const result=await generateReviewedImage({name:'test',generate},request,vi.fn(),review);
 expect(result.attempts).toBe(1);
 expect(result.visualReview?.defects[0].category).toBe('realism');
 expect(generate).toHaveBeenCalledTimes(1);
});
