import { expect, it } from 'vitest';
import { adapterRecovery, samePublishedWork } from './adapter-recovery';
import type { PublishJob } from '../../types';
const job={id:'j',taskId:'t',accountId:'a',channel:'xiaohongshu',status:'waiting_user_action',payload:{title:'作品',variantId:'v'}} as PublishJob;
const url='https://www.xiaohongshu.com/explore/675000000000000000000001';
it('必须明确核对，补录链接保留原任务、账号和方案',()=>{
 expect(()=>adapterRecovery(job,{outcome:'not_published'})).toThrow('确认');
 expect(adapterRecovery(job,{outcome:'published',url,confirmed:true})).toMatchObject({record:{taskId:'t',accountId:'a',variantId:'v',url}});
});
it.each(['javascript:alert(1)','file:///C:/test','https://example.com/post','https://www.xiaohongshu.com/user/profile/675000000000000000000001'])('拒绝非当前渠道作品链接 %s',url=>{
 expect(()=>adapterRecovery(job,{outcome:'published',url,confirmed:true})).toThrow('作品链接');
});
it('运行中或插件任务不可走人工适配器恢复',()=>{
 expect(()=>adapterRecovery({...job,status:'uploading'},{outcome:'not_published',confirmed:true})).toThrow('状态');
 expect(()=>adapterRecovery({...job,payload:{...job.payload,extension:{phase:'unknown'} as never}},{outcome:'not_published',confirmed:true})).toThrow('状态');
});

it('不同分享参数识别为同一作品，不接受主页冒充作品',()=>{
 expect(samePublishedWork('xiaohongshu',url,url+'?xsec_token=changed')).toBe(true);
 expect(samePublishedWork('xiaohongshu',url,'https://example.com/explore/675000000000000000000001')).toBe(false);
});
