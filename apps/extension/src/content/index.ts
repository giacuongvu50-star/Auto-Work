import { readDouyinAccount } from "../platforms/douyin-account";
import { zhihuVisualWorkIdentity } from '../platforms/zhihu-visual-work';
import { readVisibleReaderComments } from '../platforms/reader-comments';
import { validateCommentTask } from '../../../../packages/core/src/collection/comments/comment-collection';
import { zhihuCreatorMetrics, douyinDetailMetrics } from "../platforms/creator-work-metrics";
import { readCreatorNote } from "../platforms/creator-note";
import { readCreatorHome } from "../platforms/creator-home";
import { currentCreatorId } from "./creator-identity";
import { collectionAccessFailure, verifyXhsCollectionAccount } from '../platforms/xhs-collection-access';
import { currentZhihuId } from "./zhihu-identity";
import { currentDouyinId, currentDouyinAccount } from "./douyin-identity";
import { COLLECTION_VERSION, type CollectablePlatform, type CollectionBatch, type CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";
import { readXiaohongshu } from "../platforms/xiaohongshu";
import { readZhihu } from "../platforms/zhihu";
import { readDouyin } from "../platforms/douyin";
import { readBilibili } from "../platforms/bilibili";
import { bilibiliCreatorMetrics } from '../platforms/bilibili-creator-metrics';
import { currentBilibiliMid, selectBilibiliReceiptFilter } from '../platforms/bilibili-publish';
import { readXiaohongshuAccount } from "../platforms/xiaohongshu-account";
import type { AccountReadTask } from "../../../../packages/core/src/collection/accounts/account-collection";
import { publishingMessage } from "./publishing";
import { pageFor } from "../platforms/publish-page";
import { douyinPublicWorkUrl } from "./douyin-public-work";
import { douyinCreatorMetrics, douyinWorkDescriptor, type DouyinWorkDescriptor } from "../platforms/douyin-creator-metrics";
import { visibleDouyinAccountNumber } from "./douyin-account-number";

import { readPublishedNoteWhenReady } from "../platforms/published-note";
import type { PublishedNoteTask } from "../../../../packages/core/src/publishing/schedule/published-note";
import { findHotEntry } from "../platforms/hot-signal-common";
import { readXiaohongshuHot } from "../platforms/xiaohongshu-hot";
import { readHotSearch } from "../platforms/hot-search";
import { readDouyinHot } from "../platforms/douyin-hot";
import { validateHotSignalTask } from "../../../../packages/core/src/research/topics/hot-signal";
import { readReferencePage } from "../platforms/reference-list";
import { ReferencePageError } from "../platforms/reference-list-common";
import { validateReferenceListTask } from "../../../../packages/core/src/media/reference/reference-list";

const publishedDocumentId = crypto.randomUUID();
chrome.runtime.onMessage.addListener((raw, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !raw || typeof raw !== "object") return;
  if ((raw as { type?: string }).type === 'VISUAL_WORK_IDENTITY') {
    try { reply(zhihuVisualWorkIdentity(document, location.href, (raw as { task: CollectionTask }).task, currentZhihuId())); }
    catch (error) { reply({ error: error instanceof Error ? error.message : '作品身份核对失败' }); }
    return;
  }
  if ((raw as { type?: string }).type === 'VISUAL_IDENTITY') {
    const platform = (raw as { platform?: string }).platform;
    if (platform === 'xiaohongshu' && location.origin === 'https://creator.xiaohongshu.com') reply({ id: currentCreatorId() });
    else if (platform === 'douyin' && location.origin === 'https://www.douyin.com' && location.pathname === '/user/self') reply({ id: currentDouyinId() });
    else reply({ id: null });
    return;
  }
  if (location.origin === 'https://creator.xiaohongshu.com' && (raw as {type?:string}).type === 'XHS_COLLECTION_LOGIN_END') {
    document.querySelector('[data-gravity-collection-login]')?.remove(); reply({}); return;
  }
  if (location.origin === 'https://creator.xiaohongshu.com' && (raw as {type?:string}).type === 'XHS_COLLECTION_LOGIN') {
    const input = raw as {expectedAccountId?:string;accountName?:string};
    if (!/^[a-f0-9]{24}$/.test(input.expectedAccountId ?? '')) { reply({ready:false}); return; }
    try {
      // 登录恢复必须读到本次页面观察的本人身份，不能仅凭残留头像链接放行。
      verifyXhsCollectionAccount(document, input.expectedAccountId!, currentCreatorId());
      if (currentCreatorId() !== input.expectedAccountId) throw new Error('等待当前账号身份');
      document.querySelector('[data-gravity-collection-login]')?.remove();
      reply({ready:true});
    } catch {
      if (!document.querySelector('[data-gravity-collection-login]')) {
        const panel = document.createElement('aside');
        panel.setAttribute('data-gravity-collection-login', ''); panel.setAttribute('role','status');
        panel.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:2147483647;max-width:360px;padding:16px;background:#fff;color:#222;border:2px solid #7c3aed;border-radius:12px;box-shadow:0 4px 24px #0003;font:14px/1.6 sans-serif';
        const text = document.createElement('p');
        text.textContent = `Gravity 正在等待读取「${String(input.accountName || input.expectedAccountId).slice(0,100)}」。请在小红书页面切换到此账号；如已登录其他账号，请先手动退出。确认身份后将自动继续读取。`;
        const link = document.createElement('a'); link.href = 'https://creator.xiaohongshu.com/login'; link.textContent = '前往小红书登录页'; link.style.color = '#7c3aed';
        panel.append(text, link); document.body.append(panel);
      }
      reply({ready:false});
    }
    return;
  }
  if ((raw as {type?:string}).type === 'READ_READER_COMMENTS') {
    const m=raw as {task:unknown;verifiedDouyinId?:string|null};
    try {const task=validateCommentTask(m.task);void readVisibleReaderComments(document,location.href,task,()=>{
      const id=currentDouyinId();if(id&&m.verifiedDouyinId&&id!==m.verifiedDouyinId)throw Error('抖音身份不一致');return id??m.verifiedDouyinId??null;
    }).then(result=>reply({result}),error=>reply({error:error instanceof Error?error.message:'评论读取失败'}));}
    catch(error){reply({error:error instanceof Error?error.message:'评论任务无效'});}
    return true;
  }
  if ((raw as { type?: string }).type === "PUBLISHED_PAGE_READY") {
    reply({ documentId: publishedDocumentId, ready: document.readyState !== "loading" });
    return;
  }
  if ((raw as { type?: string }).type === 'CREATOR_WORK_METRICS') {
    const task = (raw as { task: CollectionTask }).task;
    try {
      const loginRequired = /\/(?:login|signin)(?:\/|$)/.test(location.pathname) || /扫码登录|验证码登录/.test(document.body.innerText);
      if (loginRequired) { reply({ loginRequired: true }); return; }
      if (task.platform === 'zhihu' && location.origin === 'https://www.zhihu.com' && location.pathname.startsWith('/creator/manage/creation')) {
        const loggedId = currentZhihuId(); reply({ loggedId, metrics: zhihuCreatorMetrics(document, task, loggedId) });
      } else if (task.platform === 'douyin') reply({ metrics: douyinDetailMetrics(document, location.href, task) });
      else reply({ error: '请打开对应平台创作者作品页' });
    } catch (error) { reply({ error: error instanceof Error ? error.message : '后台数据读取失败' }); }
    return;
  }
  if ((raw as { type?: string }).type === 'BILIBILI_CREATOR_METRICS' && location.origin === 'https://member.bilibili.com' && location.pathname === '/platform/upload-manager/article') {
    void currentBilibiliMid().then(mid => { selectBilibiliReceiptFilter(document); reply({ metrics: bilibiliCreatorMetrics(document, (raw as { task: CollectionTask }).task, mid) }); }).catch(error => reply({ error: error instanceof Error ? error.message : 'B 站指标读取失败' }));
    return true;
  }
  if ((raw as { type?: string }).type === "DOUYIN_SELF_IDENTITY" && location.origin === "https://www.douyin.com" && location.pathname === "/user/self") {
    reply({ accountId: currentDouyinId(), douyinNumber: visibleDouyinAccountNumber(document) });
    return;
  }
  if ((raw as { type?: string }).type === "DOUYIN_CREATOR_NUMBER" && location.origin === "https://creator.douyin.com" && location.pathname === "/creator-micro/home") {
    reply({ douyinNumber: visibleDouyinAccountNumber(document) });
    return;
  }
  if ((raw as { type?: string }).type === "DOUYIN_PUBLIC_WORK" && location.origin === "https://www.douyin.com" && location.pathname.startsWith("/user/")) {
    const message = raw as { title?: string; body?: string };
    reply({ url: douyinPublicWorkUrl(document, message.title ?? "", message.body ?? "") });
    return;
  }
  if ((raw as { type?: string }).type === "DOUYIN_CREATOR_METRICS" && location.origin === "https://creator.douyin.com" && location.pathname === "/creator-micro/content/manage") {
    reply({ metrics: douyinCreatorMetrics(document, (raw as { work: DouyinWorkDescriptor }).work) });
    return;
  }
  // 「这个页面能不能发布」= 有没有对应的发布适配器。原先写死小红书 origin ——
  // 加渠道时这里不改,新渠道的页面会一直回 false,表现为「插件说没打开创作页」,
  // 而页面明明开着。
  if ((raw as { type?: string }).type === "PUBLISH_READY") { reply(pageFor(location.origin, location.pathname) !== null); return; }
  if ((raw as { type?: string }).type === "PUBLISH_PAGE") {
    void publishingMessage(raw as Parameters<typeof publishingMessage>[0]).then(value => reply({ value }), error => reply({ error: error instanceof Error ? error.message : "页面操作失败" }));
    return true;
  }
  if ((raw as { type?: string }).type === "READ_PUBLISHED_NOTE") {
    // 身份由调用方注入:各渠道的来源不同(小红书读页面上的链接,知乎读主世界观察到的
    // `/api/v4/me`),reader 不该知道别的渠道怎么拿身份
    void readPublishedNoteWhenReady(document, location.href, (raw as { task: PublishedNoteTask }).task, () => currentCreatorId() ?? currentZhihuId())
      .then(result => reply({ result }), error => reply({
        error: error instanceof Error ? error.message : "作品读取失败",
        ...(error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string"
          ? { code: (error as { code: string }).code }
          : {}),
      }));
    return true;
  }
  if ((raw as { type?: string }).type === "HOT_SIGNAL_ENTRY") {
    const platform = (raw as { platform?: unknown }).platform;
    if (platform !== "xiaohongshu" && platform !== "douyin") { reply({ error: "热点读取平台不合法" }); return; }
    try { reply(findHotEntry(document, platform)); }
    catch (error) { reply({ error: error instanceof Error ? error.message : "热点入口读取失败" }); }
    return;
  }
  if ((raw as { type?: string }).type === "READ_HOT_SIGNAL") {
    try {
      const task = validateHotSignalTask((raw as { task?: unknown }).task);
      const result = task.query ? readHotSearch(document, location.href, task) : task.platform === "xiaohongshu" ? readXiaohongshuHot(document, location.href, task) : readDouyinHot(document, location.href, task);
      reply({ result });
    } catch (error) {
      reply({ error: error instanceof Error ? error.message : "热点读取失败" });
    }
    return;
  }
  if ((raw as { type?: string }).type === "READ_REFERENCE_LIST") {
    try {
      const task = validateReferenceListTask((raw as { task?: unknown }).task);
      void readReferencePage(document, task).then(result => reply({ result }), error => reply({
        error: error instanceof Error ? error.message : "收藏读取失败",
        ...(error instanceof ReferencePageError ? { keepOpen: error.keepOpen } : {}),
      }));
      return true;
    } catch (error) {
      reply({ error: error instanceof Error ? error.message : "参考任务不合法" });
      return;
    }
  }
  if ((raw as { type?: string }).type === "READ_ACCOUNT") {
    const task = (raw as { task: AccountReadTask }).task;
    if (task?.platform === "douyin") {
      try { reply({ result: readDouyinAccount(location.href, task, currentDouyinAccount()) }); }
      catch (error) { reply({ error: error instanceof Error ? error.message : "抖音账号读取失败" }); }
      return;
    }
    try { reply({ result: (location.origin === "https://creator.xiaohongshu.com" ? readCreatorHome(document, location.href, (raw as { task: AccountReadTask }).task, currentCreatorId()) : readXiaohongshuAccount(document, location.href, (raw as { task: AccountReadTask }).task)) }); }
    catch (error) { reply(collectionAccessFailure(error)); }
    return;
  }
  const m = raw as { type?: string; task?: CollectionTask; verifiedDouyinId?: string | null };
  const task = m.task;
  if (m.type !== "READ_NOTE" || task?.protocolVersion !== COLLECTION_VERSION || !task) return;
  if (task.platform === 'bilibili') {
    void currentBilibiliMid().then(mid => reply({ batch: readBilibili(document, location.href, task, true, mid) })).catch(error => reply({ error: error instanceof Error ? error.message : 'B站登录身份核对失败' }));
    return true;
  }
  try {
    // 按**任务自带的 platform** 分发(不是按当前 origin):各平台的 DOM 与 id 规则完全不同,
    // 共用一套读法会把 A 平台的页面当成 B 平台来解。
    // 各 read 函数内部**自己会校验 URL** 是不是目标页(zhihuId / douyinId / …),所以分发错了
    // 也不会读脏数据。
    //
    // **写成 Record 而不是嵌套三元**:三元链最后那个 else 会把任何没写分支的渠道静默当成
    // 小红书来读;Record 漏了键直接编译不过。
    const readers: Record<CollectablePlatform, () => CollectionBatch> = {
      // xhs 还要按 origin 再分一次:创作者后台的指标比公开页全,两处 DOM 也不同
      xiaohongshu: () =>
        location.origin === "https://creator.xiaohongshu.com"
          ? readCreatorNote(document, location.href, task, currentCreatorId)
          : readXiaohongshu(document, location.href, task),
      // 身份由调用方注入(与 `readPublishedNote` 同款):主世界观察到的 `/api/v4/me`
      // 比顶栏 DOM 可靠 —— 后者是经验值,2026-09-23 实机在采集已发布文章时读不到
      zhihu: () => readZhihu(document, location.href, task, currentZhihuId),
      douyin: () => readDouyin(document, location.href, task, () => {
        const pageId = currentDouyinId();
        const verifiedId = m.verifiedDouyinId ?? null;
        if (pageId && verifiedId && pageId !== verifiedId) throw new Error("抖音作品页与本人主页返回了不同登录账号，已停止采集");
        return pageId ?? verifiedId;
      }),
      bilibili: () => readBilibili(document, location.href, task, true),
    };
    const read = readers[task.platform];
    if (!read) throw new Error(`暂不支持采集该渠道:${task.platform}`);
    const batch = read();
    reply({ batch, ...(task.platform === "douyin" ? { douyinWork: douyinWorkDescriptor(document, task.noteId) } : {}) });
  } catch (error) { reply(collectionAccessFailure(error)); }
});
