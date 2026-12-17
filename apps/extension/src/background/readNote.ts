import { readCreatorWorkMetrics } from "./creator-work-metrics";
import type { CollectionTask, CollectionBatch, CollectablePlatform } from '../../../../packages/core/src/collection/accounts/collection';
import { bilibiliId, douyinId, xhsId, zhihuId, validateCollectionBatch } from '../../../../packages/core/src/collection/accounts/collection';
import { closeCreatorWorkspace, openCreatorWorkspace, type CreatorWorkspace } from './creatorTab';
import { isIdentityMissing, refreshForIdentity } from './identityRecovery';
import { readDouyinSelfIdentity } from './douyin-self-identity';
import { readDouyinCreatorMetrics } from './douyin-creator-metrics';
import { readDouyinCreatorIdentity } from './douyin-creator-identity-read';
import type { DouyinWorkDescriptor } from '../platforms/douyin-creator-metrics';
import { readBilibiliCreatorMetrics } from './bilibili-creator-metrics';
import { recoverXhsLogin, checkReadCancelled, type CollectionReadOptions } from './xhs-login-recovery';
import type { XhsCollectionAccess } from '../platforms/xhs-collection-access';

/**
 * 各渠道「怎么找到/打开目标内容页」。
 *
 * 加渠道时补一条即可 —— 原先这里是写死小红书的(标签 URL 模式 + note 解析 + 后台路径),
 * 所以知乎接入时三处都得改。
 */
const TAB_RULES: Record<
  CollectablePlatform,
  {
    /** 已打开标签的匹配模式。**该渠道可能有多个域名**,少写一个就找不到已开着的标签 */
    patterns: string[];
    /** 从 URL 取内容 id(与 `task.noteId` 比对,判断这个标签是不是目标页) */
    idOf: (url: string) => string | null;
  }
> = {
  xiaohongshu: {
    patterns: ["https://www.xiaohongshu.com/*"],
    idOf: (url) => xhsId(url, "note"),
  },
  zhihu: {
    // 文章在 zhuanlan、回答/想法在 www —— 少一个模式就找不到已开着的标签
    patterns: ["https://www.zhihu.com/*", "https://zhuanlan.zhihu.com/*"],
    // 三种内容形态逐个试:调用方只给了 noteId,不知道用户打开的是哪一种
    idOf: (url) => zhihuId(url, "answer") ?? zhihuId(url, "article") ?? zhihuId(url, "pin"),
  },
  douyin: {
    // 主页与作品都在同一个域名下(作品还有「个人主页 + ?modal_id=」这种弹窗形态)
    patterns: ["https://www.douyin.com/*"],
    idOf: (url) => douyinId(url, "video"),
  },
  bilibili: {
    // 只匹配视频页所在的域名。个人空间是 space.bilibili.com,但采集不开那个页面 ——
    // 账号 id 来自用户登记的链接,读视频页顶栏的 <a href> 也不需要目标域的权限
    patterns: ["https://www.bilibili.com/*"],
    idOf: (url) => bilibiliId(url, "video"),
  },
};

/**
 * 打开一个临时标签,读完即关。
 *
 * 与 `openCreatorWorkspace` 的区别:那个开的是**最小化窗口**(xhs 创作者后台,带窗口管理);
 * 这里只是「开个页面读一下」。知乎走这条 —— 它的指标就在内容公开页上,不需要创作者后台,
 * 所以不必为它造一个窗口。
 */
async function openScratchTab(url: string): Promise<{ id: number }> {
  const created = await chrome.tabs.create({ url, active: false });
  if (created.id === undefined) throw new Error("无法打开目标内容页");
  return { id: created.id };
}

export async function readNoteTab(task: CollectionTask, options: CollectionReadOptions = {}): Promise<CollectionBatch> {
  const creatorBatch = await readCreatorWorkMetrics(task);
  if (creatorBatch) return creatorBatch;
  const rules = TAB_RULES[task.platform];
  if (!rules) throw new Error(`暂不支持采集该渠道:${task.platform}`);

  const tabs = await chrome.tabs.query({ url: rules.patterns });
  // 小红书作品卡片的观看数只在创作者后台可确认；即使公开页已打开，也从后台读取。
  const target = task.platform === "xiaohongshu" ? undefined : tabs.find((t) => t.id !== undefined && rules.idOf(t.url ?? "") === task.noteId);
  const openedByUs = target?.id === undefined;

  // 没开着就自己开一个。**只有 xhs 需要创作者后台**(那边的 note-manager 才有完整指标),
  // 其余渠道的指标就在内容公开页上,开个临时标签读一下即可。
  //
  // 判据写成「是不是 xhs」而不是「是不是知乎」是有意的:后者会让**新渠道默认落进
  // 创作者后台那个分支**,去开小红书的后台页面采抖音的数据 —— 静默走错、失败得还很迷惑。
  // 这样写则默认落到通用路径,新增渠道不写分支也不会错。
  const tab: CreatorWorkspace = !openedByUs
    ? { id: target!.id! }
    : task.platform === "xiaohongshu"
      ? await openCreatorWorkspace("xiaohongshu", "notes", { active: false })
      : await openScratchTab(task.url);
  if (tab.id === undefined) throw Error("无法打开作品数据页面");

  let recoveringLogin = false;
  try {
    let last = "页面尚未连接，请等待加载";
    // 登录身份观察会过期；页面开着不动时可能不再发本人身份请求。
    // 见 `identityRecovery`:读不到时刷新那一页，让观察器再接一次页面自己的请求。
    // 只做一次:真没登录、页面改版这些不该被「刷新重试」掩盖,它们照样走满 12 轮再报出来。
    let recovered = false;
    let douyinLoginRequired = false;
    let selfIdentityChecked = false;
    let verifiedDouyinId: string | null = null;
    let loginAttempted = false;
    for (let i = 0; i < 40; i++) {
      checkReadCancelled(options);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          chrome.tabs.sendMessage(tab.id, { type: "READ_NOTE", task, verifiedDouyinId }) as Promise<{ batch?: CollectionBatch; douyinWork?: DouyinWorkDescriptor | null; error?: string; access?: XhsCollectionAccess }>,
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error("页面读取超时")), 1500); }),
        ]);
        checkReadCancelled(options);
        if (task.platform === 'xiaohongshu' && result.access) {
          recoveringLogin = true;
          if (loginAttempted) throw new Error('登录状态再次变化，请确认目标账号后重新读取');
          loginAttempted = true;
          await recoverXhsLogin(tab, task, result.access, 'https://creator.xiaohongshu.com/new/note-manager', options);
          recoveringLogin = false;
          i = -1; recovered = false;
          continue;
        }
        if (result.batch) {
          recoveringLogin = false;
          const batch = result.batch;
          if (task.platform === "zhihu" || task.platform === "douyin") batch.metrics.views ??= { value: null, rawText: null, precision: "missing", missingReason: "not_visible" };
          if (task.platform === 'bilibili') {
            if (batch.loggedAccountId !== task.expectedAccountId || batch.sourceAccountId !== task.expectedAccountId || batch.noteId !== task.noteId) throw new Error('B 站作品身份与目标账号不一致');
            const metrics = Object.values(batch.metrics).some(metric => metric.value === null) ? await readBilibiliCreatorMetrics(task) : null;
            return validateCollectionBatch({ ...batch, ...(metrics ? {
              metrics: Object.fromEntries(Object.entries(batch.metrics).map(([key, sample]) => [key, metrics[key as keyof typeof metrics]?.value !== null && metrics[key as keyof typeof metrics] ? metrics[key as keyof typeof metrics] : sample])),
              capturedAt: Date.now(),
            } : {}) });
          }
          if (task.platform !== "douyin" || !result.douyinWork || Object.values(batch.metrics).every(metric => metric.value !== null)) return batch;
          // 创作者管理页能显示公开页用「赞 / 收藏」省略掉的精确零值。
          // 必须先独立确认本人身份，再按完整文案、发布时间、已发布状态匹配唯一卡片。
          const creatorId = await readDouyinCreatorIdentity();
          if (creatorId && creatorId !== task.expectedAccountId) throw Error("插件浏览器登录的抖音账号与 Gravity 所选账号不一致");
          // 创作者首页并非每次都会重新发出 check/user。此时公开作品页的采集结果
          // 已独立核对登录者、作者与目标账号；管理页还须唯一匹配完整文案、时间和状态。
          if (!creatorId && batch.loggedAccountId !== task.expectedAccountId) return batch;
          const creatorMetrics = await readDouyinCreatorMetrics(result.douyinWork);
          if (!creatorMetrics) return batch;
          return validateCollectionBatch({
            ...batch,
            adapterVersion: "douyin-visible-4",
            metrics: Object.fromEntries(Object.entries(batch.metrics).map(([key, value]) => [key, value.value === null ? creatorMetrics[key as keyof typeof creatorMetrics] ?? value : value])) as CollectionBatch["metrics"],
          });
        }
        last = result.error ?? last;
        if (task.platform === 'xiaohongshu' && !recovered && /账号.*不一致|已停止发布/.test(last)) {
          recovered = true;
          await refreshForIdentity(tab.id);
          continue;
        }
        if (task.platform === "douyin" && last.includes("插件所用浏览器显示登录按钮")) {
          douyinLoginRequired = true;
          break;
        }
        // 扩展重载后，已经打开的作品页可能还留着旧 content script。
        // 旧脚本把「作者未读到」也报成这句；刷新页面才能注入新版脚本。
        if (!recovered && task.platform === "douyin" && last.includes("抖音登录账号或作品作者与 Gravity 目标账号不一致")) {
          recovered = true;
          await refreshForIdentity(tab.id);
          continue;
        }
        if (!recovered && isIdentityMissing(last)) {
          recovered = true;
          await refreshForIdentity(tab.id);
          continue;
        }
        // 视频页常只显示 /user/self 别名，也不一定发本人资料请求。
        // 从同一浏览器会话的本人主页读取真实 sec_uid，随后仍由内容脚本核对作品作者。
        if (task.platform === "douyin" && isIdentityMissing(last) && !selfIdentityChecked) {
          selfIdentityChecked = true;
          verifiedDouyinId = await readDouyinSelfIdentity();
          if (verifiedDouyinId && verifiedDouyinId !== task.expectedAccountId) {
            throw Error("插件浏览器登录的抖音账号与 Gravity 所选账号不一致");
          }
          if (verifiedDouyinId) continue;
        }
      } catch (error) {
        checkReadCancelled(options);
        if (loginAttempted && recoveringLogin) throw error;
        if (!recovered && i >= 10) { recovered = true; await refreshForIdentity(tab.id).catch(() => {}); }
        last = error instanceof Error && error.message.includes("账号与 Gravity 所选账号不一致")
          ? error.message
          : "作品页连接未就绪，请刷新页面后重试";
        if (last.includes("账号与 Gravity 所选账号不一致")) break;
      } finally { clearTimeout(timer); }
      if (i < 39) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (douyinLoginRequired) {
      // 本次读取结束即回收自建页；登录由用户在媒体账号中心主动处理。
      // 不刷新登录页，否则正在显示的二维码会重置。
      throw Error("抖音尚未在插件使用的浏览器登录。请先通过媒体账号中心打开平台完成扫码，再回到 Gravity 点击“读取并保存”");
    }
    if (task.platform === "douyin" && last.includes("抖音登录账号或作品作者与 Gravity 目标账号不一致")) {
      throw Error("抖音作品页仍在运行旧版采集脚本。请重新加载 Gravity 浏览器插件，并刷新这条作品页后重试");
    }
    throw Error(recovered && isIdentityMissing(last) ? `${last}（插件已自动刷新目标页并重试）` : last);
  } finally {
    // 与上面开标签的分支**必须配套**:xhs 开的是最小化窗口,关它要用专用函数;
    // 其余渠道开的是普通标签,得单独关 —— 不关的话用户浏览器里会攒下一堆后台标签,
    // 而且下次采集会命中这些残留。两边判据不一致就会出现「开的是标签、关的是窗口」。
    if (openedByUs && task.platform !== "xiaohongshu") {
      await chrome.tabs.remove(tab.id).catch(() => {});
    } else {
      await closeCreatorWorkspace(tab);
    }
  }
}
