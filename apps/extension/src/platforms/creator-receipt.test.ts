// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { inspectCreatorReceipt, inspectPublish } from './xiaohongshu-publish';
const id = 'b'.repeat(24), accountId = 'a'.repeat(24);
const cmd = {jobId:'receipt',executionId:'receipt',channel:'xiaohongshu',expectedAccountId:accountId,title:'匿名测试作品',body:'正文',images:[],submittedAt:Date.parse('2026-09-16T10:01:26+08:00')};
// 来自用户保存页面的结构，账号、作品、图片均匿名化；不包含完整 HTML。
function card(status='', channel='all', noteId=id) {return `<div class="note-card" data-impression='${JSON.stringify({index:{value:{channelTabName:channel}},noteTarget:{value:{noteId}}})}'><div class="note-card__cover"><img src="cover.png"></div><div class="note-card__body"><div class="note-card__row note-card__row--header"><div class="note-card__title-group"><span>${status}</span><span class="note-card__title">匿名测试作品</span></div><div class="note-card__actions"><img class="note-card__action-btn-icon"></div></div><div class="note-card__row note-card__row--time"><span class="note-card__time">2026-09-16 10:01</span></div></div></div>`;}
let sequence = 0;
function setup(){cmd.executionId = String(++sequence);document.body.innerHTML='<div class="tab-bar"><div class="tab-item tab-item--active">全部 3</div><div class="tab-item">已发布</div></div><div id="list">'+card()+'</div>';return document.querySelectorAll<HTMLElement>('.tab-item')[1];}
afterEach(()=>vi.useRealTimers());
it('真实结构外层 ID 不被操作图标所在 body 丢失；全部列表无标签不确认成功',()=>{
 setup();expect(inspectPublish(document,cmd,()=>accountId)).toBeNull();
 document.querySelector('#list')!.innerHTML=card('审核中');
 expect(inspectPublish(document,cmd,()=>accountId)).toEqual({phase:'reviewing',noteUrl:`https://www.xiaohongshu.com/explore/${id}`,message:'审核中'});
});
it('切换后等待旧卡片移除，在已发布列表核对同一 ID',async()=>{
 vi.useFakeTimers();const tab=setup();let clicks=0;
 tab.onclick=()=>{clicks++;tab.classList.add('tab-item--active');setTimeout(()=>{document.querySelector('#list')!.innerHTML=card('','published');},500);};
 const result=inspectCreatorReceipt(document,cmd,()=>accountId);await vi.advanceTimersByTimeAsync(1000);
 expect(await result).toMatchObject({phase:'published',noteUrl:`https://www.xiaohongshu.com/explore/${id}`});expect(clicks).toBe(1);
});
it.each(['stale','other-id','duplicate','rejected'])('拒绝旧列表、其他作品、重复或冲突状态：%s',async kind=>{
 vi.useFakeTimers();const tab=setup();tab.onclick=()=>{tab.classList.add('tab-item--active');if(kind!=='stale')document.querySelector('#list')!.innerHTML=kind==='other-id'?card('','published','c'.repeat(24)):kind==='duplicate'?card()+card():card('审核中 已发布');};
 const result=inspectCreatorReceipt(document,cmd,()=>accountId);await vi.advanceTimersByTimeAsync(12500);expect(await result).toBeNull();
});
it('列表更新期间账号切换会停止',async()=>{
 vi.useFakeTimers();const tab=setup();let identity=accountId;tab.onclick=()=>{identity='c'.repeat(24);};
 await expect(inspectCreatorReceipt(document,cmd,()=>identity)).rejects.toThrow('不一致');
});

