import {afterEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({create:vi.fn(),send:vi.fn(),remove:vi.fn(),get:vi.fn(),query:vi.fn(),identity:vi.fn()}));
vi.mock('./douyin-self-identity',()=>({readDouyinSelfIdentity:h.identity}));
import {readCommentsTab} from './readComments';
const task={protocolVersion:'1.0',taskId:'t',profileId:'p',accountId:'a',publishRecordId:'r',platform:'xiaohongshu',expectedAccountId:'aaaaaaaaaaaaaaaaaaaaaaaa',noteId:'bbbbbbbbbbbbbbbbbbbbbbbb',url:'https://www.xiaohongshu.com/explore/bbbbbbbbbbbbbbbbbbbbbbbb',maxItems:60} as const;
function setup(){vi.stubGlobal('chrome',{windows:{create:h.create,remove:h.remove},tabs:{sendMessage:h.send,remove:h.remove,get:h.get,query:h.query}});h.create.mockResolvedValue({id:42,tabs:[{id:7}]});h.remove.mockResolvedValue(undefined);h.query.mockResolvedValue([{id:7}]);}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.resetAllMocks();});
it('评论窗口独立于可随时被关闭的指标采集窗口；成功仅关闭自己的窗口',async()=>{setup();h.send.mockResolvedValue({result:{...task,loggedAccountId:task.expectedAccountId,sourceAccountId:task.expectedAccountId,capturedAt:Date.now(),items:[],complete:true}});expect((await readCommentsTab(task)).complete).toBe(true);expect(h.create).toHaveBeenCalledWith({url:task.url,focused:false,state:'minimized'});expect(h.remove).toHaveBeenCalledWith(42);});
it('窗口被关闭时保留具体原因，不伪装成插件版本问题',async()=>{setup();h.send.mockRejectedValue(Error('No tab with id: 7.'));await expect(readCommentsTab({...task,publishRecordId:'closed'})).rejects.toThrow('读取页已关闭');expect(h.remove).toHaveBeenCalledWith(42);});

it('作品页超过第五轮才连接时仍核验本人身份，不跳过后备校验',async()=>{
 setup();vi.useFakeTimers();
 const own={...task,taskId:'late',publishRecordId:'late',platform:'douyin' as const,expectedAccountId:'MS4wLjABAAAAabcdefghijklmnop',noteId:'7438245640313883923',url:'https://www.douyin.com/video/7438245640313883923'};
 h.identity.mockResolvedValue(own.expectedAccountId);
 let calls=0;h.send.mockImplementation(async(_id,message)=>{
  if(calls++<5)throw Error('Receiving end does not exist');
  if(!message.verifiedDouyinId)return {error:'无法确认抖音登录身份'};
  return {result:{...own,loggedAccountId:own.expectedAccountId,sourceAccountId:own.expectedAccountId,capturedAt:Date.now(),items:[],complete:true}};
 });
 const pending=readCommentsTab(own);await vi.runAllTimersAsync();
 expect((await pending).complete).toBe(true);expect(h.identity).toHaveBeenCalledOnce();expect(h.identity).toHaveBeenCalledWith(12_000);
});

it('登录失败仍回收自建评论窗口，不为重试留下页面',async()=>{setup();h.send.mockResolvedValue({error:'尚未登录'});await expect(readCommentsTab(task)).rejects.toThrow('尚未登录');expect(h.remove).toHaveBeenCalledExactlyOnceWith(42);});
it('临时窗口未创建出标签也回收窗口',async()=>{setup();h.query.mockResolvedValue([]);await expect(readCommentsTab(task)).rejects.toThrow('无法打开');expect(h.remove).toHaveBeenCalledExactlyOnceWith(42);});
