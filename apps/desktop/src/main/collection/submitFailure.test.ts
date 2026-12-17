import {expect,it} from 'vitest';
import {collectionSubmitFailure} from './submitFailure';
const apiError=(status:number,message:string)=>Object.assign(new Error(message),{status});
it('字段不兼容明确提示服务端升级，重复提交不能恢复的错误不伪装为网络失败',()=>{
  expect(collectionSubmitFailure(apiError(400,'采集字段不合法'))).toMatchObject({retryable:false,message:expect.stringContaining('服务端')});
  expect(collectionSubmitFailure(apiError(409,'作品属于另一个媒体账号'))).toMatchObject({retryable:false,message:expect.stringContaining('作品属于另一个媒体账号')});
  expect(collectionSubmitFailure(apiError(401,'未登录'))).toMatchObject({retryable:false,message:expect.stringContaining('Gravity 登录已失效')});
});
it('断网、服务端暂时失败和限流保留同批次重试',()=>{
  for(const error of [new Error('network'),apiError(0,'无法连接服务端'),apiError(503,'服务端提交失败'),apiError(429,'请求过于频繁')]) {
    expect(collectionSubmitFailure(error)).toMatchObject({retryable:true,message:expect.stringContaining('重新提交')});
  }
});
