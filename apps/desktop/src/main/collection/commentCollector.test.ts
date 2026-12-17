import {expect,it,vi} from 'vitest';
import {CommentCollector} from './commentCollector';
const account={id:'a',profileId:'p',channel:'xiaohongshu',profileUrl:'https://www.xiaohongshu.com/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa',autoDisabled:false} as any;
const record={id:'r',accountId:'a',profileId:'p',channel:'xiaohongshu',url:'https://www.xiaohongshu.com/explore/bbbbbbbbbbbbbbbbbbbbbbbb'} as any;
const scope=()=>({profileId:'p',account:{...account},record:{...record},check:vi.fn()});
it('能力协商后读取，并拒绝在途并发、错来源和断线',async()=>{
 const c=new CommentCollector(),send=vi.fn();c.connect(send);await expect(c.read(scope())).rejects.toThrow('插件');c.receive({type:'COMMENT_CAPABILITIES',version:1});
 const one=c.read(scope());await Promise.resolve();await expect(c.read(scope())).rejects.toThrow('正在读取');const task=send.mock.calls[0][0].task;c.receive({type:'COMMENT_RESULT',taskId:task.taskId,result:{...task,loggedAccountId:'foreign',sourceAccountId:task.expectedAccountId,capturedAt:Date.now(),items:[],complete:true}});await expect(one).rejects.toThrow('不一致');
 const second=c.read(scope());await Promise.resolve();c.disconnect();await expect(second).rejects.toThrow('断开');
});
it('连接更换发生在归属检查等待中时不发送旧任务',async()=>{const c=new CommentCollector(),send=vi.fn();c.connect(send);c.receive({type:'COMMENT_CAPABILITIES',version:1});let release!:()=>void;const first=c.read({...scope(),check:()=>new Promise<void>(r=>release=r)});c.connect(send);release();await expect(first).rejects.toThrow('变化');expect(send).not.toHaveBeenCalled();});
it('返回后再次验证当前空间，避免采用切换前的结果',async()=>{const c=new CommentCollector();let task:any;c.connect(m=>task=(m as any).task);c.receive({type:'COMMENT_CAPABILITIES',version:1});const check=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('空间变化'));const one=c.read({...scope(),check});await Promise.resolve();c.receive({type:'COMMENT_RESULT',taskId:task.taskId,result:{...task,loggedAccountId:task.expectedAccountId,sourceAccountId:task.expectedAccountId,capturedAt:Date.now(),items:[],complete:true}});await expect(one).rejects.toThrow('空间变化');});
