import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../browserWorkspace',()=>({activeBrowserWorkspace:vi.fn()}));
vi.mock('../embeddedBrowserVision',()=>({runEmbeddedVision:vi.fn()}));
import { CommentScreens, readEmbeddedComments, verifyCommentIdentity } from './embeddedComments';
import { activeBrowserWorkspace } from '../browserWorkspace';
import { runEmbeddedVision } from '../embeddedBrowserVision';
const comment={author:'读者',text:'能分享模板吗？'};
it('merges overlapping screenshots and keeps exact original words',()=>{
  const s=new CommentScreens();expect(s.accept({items:[comment],end:false,empty:false})).toBe(false);
  expect(s.accept({items:[comment,{author:'另一位',text:'我想看具体步骤。'}],end:true,empty:false})).toBe(true);
  expect(s.items.map(i=>i.text)).toEqual(['能分享模板吗？','我想看具体步骤。']);expect(s.complete).toBe(true);
});
it('only accepts an explicit empty screen as zero',()=>{
  const s=new CommentScreens();expect(()=>s.accept({items:[],end:true,empty:false})).toThrow('零条');
  const empty=new CommentScreens();expect(empty.accept({items:[],end:true,empty:true})).toBe(true);expect(empty.complete).toBe(true);
});
it('rejects invented or conflicting comment payloads',()=>{
  for(const data of [{items:[{author:'a',text:''}],end:true,empty:false},{items:[comment],end:true,empty:true},{items:[],end:'true',empty:false}]) expect(()=>new CommentScreens().accept(data)).toThrow();
});
it('ends repeated screens as partial, not complete',()=>{
  const s=new CommentScreens();const d={items:[comment],end:false,empty:false};s.accept(d);s.accept(d);expect(s.accept(d)).toBe(true);expect(s.complete).toBe(false);
});
it('caps collection without pretending all comments were read',()=>{const s=new CommentScreens(1);expect(s.accept({items:[comment],end:true,empty:false})).toBe(true);expect(s.complete).toBe(false);});
const task={protocolVersion:'1.0' as const,taskId:'t',profileId:'p',accountId:'a',publishRecordId:'r',platform:'zhihu' as const,expectedAccountId:'owner',noteId:'123456789',url:'https://zhuanlan.zhihu.com/p/123456789',maxItems:60};
function fixture(){
  const page:any={check:vi.fn(async()=>{}),signal:new AbortController().signal,contents:{getURL:()=>task.url,executeJavaScript:vi.fn(async()=>({author:['https://www.zhihu.com/people/owner']})),session:{fetch:vi.fn(async()=>({ok:true,json:async()=>({url_token:'owner'})}))}}};
  vi.mocked(activeBrowserWorkspace).mockResolvedValue({profileId:'p',task:vi.fn(async(_u,_a,_s,work)=>work(page))} as any);
  vi.mocked(runEmbeddedVision).mockImplementation(async(_p,t)=>{await t.verify();t.observation!.accept({items:[comment],end:true,empty:false});return {};});
  return {page,scope:{profileId:'p',account:{id:'a',profileId:'p',channel:'zhihu',profileUrl:'https://www.zhihu.com/people/owner'},record:{id:'r',taskId:'task',profileId:'p',channel:'zhihu',accountId:'a',url:task.url},check:vi.fn(async()=>{})} as any};
}
beforeEach(()=>vi.clearAllMocks());
it('reads through account-isolated native workspace and returns bound screenshot evidence',async()=>{const {scope}=fixture();const result=await readEmbeddedComments(scope);expect(result).toMatchObject({accountId:'a',publishRecordId:'r',sourceAccountId:'owner',items:[comment],complete:true});expect(runEmbeddedVision).toHaveBeenCalledOnce();});
it('rejects wrong account, wrong author and wrong work before screenshot reading',async()=>{
  for(const mode of ['account','author','work']){const {page}=fixture();if(mode==='account')page.contents.session.fetch.mockResolvedValue({ok:true,json:async()=>({url_token:'other'})});if(mode==='author')page.contents.executeJavaScript.mockResolvedValue({author:['https://www.zhihu.com/people/other']});if(mode==='work')page.contents.getURL=()=>task.url+'0';await expect(verifyCommentIdentity(page,task)).rejects.toThrow();}
});
it('rejects profile changes before opening the page',async()=>{const {scope}=fixture();vi.mocked(activeBrowserWorkspace).mockResolvedValue({profileId:'other'} as any);await expect(readEmbeddedComments(scope)).rejects.toThrow('工作空间');expect(runEmbeddedVision).not.toHaveBeenCalled();});
it('rechecks ownership after screenshot collection',async()=>{const {scope}=fixture();vi.mocked(runEmbeddedVision).mockImplementation(async()=>{scope.check.mockRejectedValue(Error('作品已变化'));return {};});await expect(readEmbeddedComments(scope)).rejects.toThrow('作品已变化');});
it('waits for the author section instead of misreporting a cold page as a mismatch', async () => {
  vi.useFakeTimers();
  try {
    const {page}=fixture();
    page.contents.executeJavaScript.mockResolvedValueOnce({author:[]});
    const result=verifyCommentIdentity(page,task);
    await vi.advanceTimersByTimeAsync(500);
    await result;
    expect(page.contents.executeJavaScript).toHaveBeenCalledTimes(2);
  } finally {vi.useRealTimers();}
});
it('reports missing author information after a bounded wait without saving comments', async () => {
  vi.useFakeTimers();
  try {
    const {page}=fixture(); page.contents.executeJavaScript.mockResolvedValue({author:[]});
    const assertion=expect(verifyCommentIdentity(page,task)).rejects.toThrow('作者信息尚未加载');
    await vi.advanceTimersByTimeAsync(8000); await assertion;
  } finally {vi.useRealTimers();}
});
