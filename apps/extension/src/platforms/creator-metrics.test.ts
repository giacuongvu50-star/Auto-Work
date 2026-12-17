// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect,it } from 'vitest';
import { readCreatorHome } from './creator-home';
import { readCreatorNote } from './creator-note';
import { accountStatsPatch } from '../../../../packages/core/src/collection/accounts/account-collection';
import { validateCreatorOverview } from '../../../../packages/core/src/accounts/coaching/creator-overview';
const id='a'.repeat(24), now=Date.parse('2026-09-16T12:00:00+08:00');
const task={protocolVersion:'account-v1' as const,taskId:'home',expectedAccountId:id};
const html=readFileSync('apps/extension/src/platforms/fixtures/creator-home.html','utf8');
const read=()=>readCreatorHome(document,'https://creator.xiaohongshu.com/new/home',task,id,now);
it('真实首页结构保留周期和合计语义，经过协议校验',()=>{
 document.body.innerHTML=html;const result=read(),patch=accountStatsPatch(result,task);
 expect(patch.followerCount).toBe(31);expect(patch.followingCount).toBe(10);expect(patch.totalLikes).toBeUndefined();
 expect(patch.creatorOverview?.period).toMatchObject({start:'2026-09-09',end:'2026-09-15',days:7});
 expect(patch.creatorOverview?.metrics.impressions.value).toBe(3183);expect(patch.creatorOverview?.metrics.views.value).toBe(387);expect(patch.creatorOverview?.metrics.coverClickRate.value).toBe(12.3);
 expect(patch.creatorOverview?.combinedLikesFavorites.value).toBe(24);
});
it('拒绝账号不匹配和未加载的身份',()=>{document.body.innerHTML=html;for(const identity of [null,'c'.repeat(24)])expect(()=>readCreatorHome(document,'https://creator.xiaohongshu.com/new/home',task,identity,now)).toThrow();});
it('周期缺失、区间天数和选择标签不一致时不保存',()=>{for(const text of ['统计周期 09-15 至 09-15','统计周期 --']){document.body.innerHTML=html;document.querySelector('.time-scope')!.textContent=text;expect(read).toThrow();}});
it('重复指标和不可识别值保留缺失；不从推荐账号采集粉丝',()=>{
 document.body.innerHTML=html;const grid=document.querySelector('.grouped-note-data')!;grid.append(grid.querySelector('.creator-block')!.cloneNode(true));
 document.body.insertAdjacentHTML('beforeend','<div>粉丝数999999</div>');
 expect(read().creatorOverview?.metrics.impressions.value).toBeNull();expect(read().metrics.followerCount.value).toBe(31);
});
it('篡改数值和统计周期被服务端共享校验拒绝',()=>{document.body.innerHTML=html;const overview=read().creatorOverview!;overview.metrics.likes.value=999;expect(()=>validateCreatorOverview(overview)).toThrow();});
it('跨年周期正确推断年份',()=>{document.body.innerHTML=html;document.querySelector('.time-scope')!.textContent='统计周期 12-28 至 01-03';expect(readCreatorHome(document,'https://creator.xiaohongshu.com/new/home',task,id,Date.parse('2026-01-04T12:00:00+08:00')).creatorOverview?.period).toMatchObject({start:'2025-12-28',end:'2026-01-03'});});
it('真实作品图标结构按 ID 返回赞评藏，图标重排拒绝读取',()=>{
 document.body.innerHTML=readFileSync('apps/extension/src/platforms/fixtures/creator-note-stats.html','utf8');
 const noteTask={protocolVersion:'1.0' as const,taskId:'note',profileId:'p',accountId:'a',publishRecordId:'r',platform:'xiaohongshu' as const,expectedAccountId:id,noteId:'b'.repeat(24),url:'https://www.xiaohongshu.com/explore/'+ 'b'.repeat(24)};
 const run=()=>readCreatorNote(document,'https://creator.xiaohongshu.com/new/note-manager',noteTask,()=>id);
 expect(run().metrics).toMatchObject({likes:{value:1},comments:{value:3},favorites:{value:0}});
 const row=document.querySelector('.note-card__row--stats')!;row.append(row.firstElementChild!);expect(run).toThrow('图标');
});
it('改标题后仍按作品 ID 读取，未加载目标卡片时提示实际标题和 ID',()=>{
 document.body.innerHTML=readFileSync('apps/extension/src/platforms/fixtures/creator-note-stats.html','utf8');
 const noteTask={protocolVersion:'1.0' as const,taskId:'note',profileId:'p',accountId:'a',publishRecordId:'r',platform:'xiaohongshu' as const,expectedAccountId:id,noteId:'b'.repeat(24),title:'改后的文章标题',url:'https://www.xiaohongshu.com/explore/'+ 'b'.repeat(24)};
 const run=()=>readCreatorNote(document,'https://creator.xiaohongshu.com/new/note-manager',noteTask,()=>id);
 expect(run().noteId).toBe(noteTask.noteId);
 const card = document.querySelector('.note-card')!;
 card.insertAdjacentHTML('afterbegin','<span class="note-card__title">平台真实标题</span>');
 expect(run().title).toBe('平台真实标题');
 card.querySelector('.note-card__title')!.setAttribute('hidden','');
 expect(run().title).toBeUndefined();
 card.querySelector('.note-card__title')!.removeAttribute('hidden');
 card.insertAdjacentHTML('afterbegin','<span class="note-card__title">另一个标题</span>');
 expect(run().title).toBeUndefined();
 noteTask.noteId='c'.repeat(24);
 expect(run).toThrow(/改后的文章标题/);
 expect(run).toThrow(/作品 ID：cccc/);
});
it('笔记管理页身份未就绪时给出采集提示，不误导用户重新发布',()=>{
 document.body.innerHTML=readFileSync('apps/extension/src/platforms/fixtures/creator-note-stats.html','utf8');
 const noteTask={protocolVersion:'1.0' as const,taskId:'note',profileId:'p',accountId:'a',publishRecordId:'r',platform:'xiaohongshu' as const,expectedAccountId:id,noteId:'b'.repeat(24),url:'https://www.xiaohongshu.com/explore/'+ 'b'.repeat(24)};
 expect(()=>readCreatorNote(document,'https://creator.xiaohongshu.com/new/note-manager',noteTask,()=>null)).toThrow('笔记管理页尚未读取到当前创作者账号 ID');
});

