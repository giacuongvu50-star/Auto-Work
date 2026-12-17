import { COLLECTION_VERSION, douyinId, parseVisibleCount, validateCollectionBatch, type CollectionBatch, type CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";
import { uniqueId } from "./dom";

/**
 * 抖音作品页采集(2026-09-22,抖音接入)。
 *
 * ## 为什么不能照抄知乎的读法
 *
 * 抖音的 `/video/<id>` 是**竖向切流**,不是传统详情页 —— DOM 里同时存在当前作品与上下
 * 相邻作品的互动栏。知乎那套「命中多个不同值就返 null」的读法在这里会**永远返 null**,
 * 因为「命中多个」是常态而不是异常。
 *
 * 但也不能随便挑一个:赌错的代价是把 A 作品的点赞数记到 B 作品头上,而上层拿这个数字算趋势。
 * 所以这里的做法是 **命中多个不同值就报错,并把命中的值原样带出来** —— 接真实页面的第一件事
 * 就是看这个错误,它会直接告诉你页面长什么样、该往哪个方向收窄。
 * **失败在「采不到」而不是「采错」。**
 *
 * ⚠️ **首次接通必须在真实抖音页面上实测**(改版后先看这里)。排查顺序:
 * ① 确认页面真的到了目标作品 —— 注意作品有**弹窗形态**(个人主页 + `?modal_id=<id>`,
 *    路径不变、id 在 query 上),`douyinId` 两种都认,但 DOM 结构可能不同
 * ② DevTools 看实际 DOM ③ 改下面的选择器
 * ④ 改了抓法就**升 `COLLECTION_ADAPTER_VERSIONS.douyin`** —— 服务端会据此拒绝还按旧
 * DOM 抓的扩展,老扩展按旧结构抓出来的数字可能是错的。
 *
 * 当前读法按作品 id 锁定详情区，再从可见互动栏读取；页面隐藏的旧互动栏不参与采集。
 */
export function readDouyin(doc: Document, location: string, task: CollectionTask, identity?: () => string | null): CollectionBatch {
  if (douyinId(location, "video") !== task.noteId) throw new Error("请打开目标抖音作品页");

  // 1) 登录身份:先取页面自己返回的本人资料 sec_uid，再用侧栏/顶栏头像链接兜底。
  //    两条都没有时保留现场，不把作品作者冒充登录账号。
  const observed = identity?.() ?? null;
  const headerLinks = doc.querySelectorAll<HTMLAnchorElement>(
    ".sidebar a[href*='/user/'], [data-e2e='user-avatar'] a[href*='/user/'], .avatar-wrapper a[href*='/user/'], .header-avatar a[href*='/user/']",
  );
  const headerId = uniqueId(headerLinks, (href) => douyinId(href, "account"));
  if (observed && headerId && observed !== headerId) throw new Error("抖音本人资料与页面头像指向不同账号，已停止采集");
  const loggedAccountId = observed ?? headerId;

  // 2) 作者身份:作品信息区的作者链接。选择器与顶栏**分开写** —— 混在一起会让
  //    「作者 == 登录账号」这个校验变成恒真
  const sourceAccountId = uniqueId(
    doc.querySelectorAll<HTMLAnchorElement>(
      "[data-e2e='video-detail'] [data-e2e='user-info'] a[href*='/user/']:has([data-click-from='title'])",
    ),
    (href) => douyinId(href, "account"),
  );

  if (!loggedAccountId) {
    const loginButton = [...doc.querySelectorAll("button")].some(button => button.textContent?.trim() === "登录");
    throw new Error(loginButton
      ? "无法确认抖音登录身份：插件所用浏览器显示登录按钮。请在这个浏览器登录抖音后重试；桌面绑定使用独立浏览器档案"
      : `无法确认抖音登录身份：本人资料响应未观察到，头像链接 ${headerLinks.length} 条（页面链接 ${doc.querySelectorAll('a[href*="/user/"]').length} 条）。请检查当前浏览器登录态或页面结构`);
  }
  if (loggedAccountId !== task.expectedAccountId) throw new Error("插件浏览器登录的抖音账号与 Gravity 所选账号不一致");
  if (!sourceAccountId) throw new Error("无法从当前抖音作品页确认作者，请刷新作品页后重试");
  if (sourceAccountId !== task.expectedAccountId) throw new Error("这条抖音作品的作者与 Gravity 所选账号不一致");

  // 3) 指标。详情区带作品 id，先锁定目标作品，再读它自己的互动栏。
  //    抖音当前页面同时留有隐藏的旧互动栏；全页搜索会漏掉可见值或混进其他视频。
  const info = [...doc.querySelectorAll<HTMLElement>("[data-e2e='detail-video-info'][data-e2e-aweme-id]")]
    .filter(el => el.getAttribute("data-e2e-aweme-id") === task.noteId && el.getClientRects().length > 0);
  if (info.length !== 1) throw new Error("无法唯一定位当前抖音作品的指标区域");
  const share = info[0].querySelector<HTMLElement>("[data-e2e='video-share-icon-container']");
  const row = share?.parentElement;
  if (!row || row.children.length !== 4 || row.children[3] !== share) throw new Error("抖音作品互动栏结构已变化，无法安全读取指标");
  const raw = [0, 1, 2].map(index => row.children[index].textContent?.trim() || null);
  const metrics: CollectionBatch["metrics"] = {
    likes: parseVisibleCount(raw[0]),
    comments: parseVisibleCount(raw[1] === "抢首评" ? "0" : raw[1]),
    favorites: parseVisibleCount(raw[2]),
  };

  return validateCollectionBatch({
    protocolVersion: COLLECTION_VERSION,
    taskId: task.taskId,
    batchId: "1",
    profileId: task.profileId,
    accountId: task.accountId,
    publishRecordId: task.publishRecordId,
    platform: "douyin",
    sourceAccountId,
    loggedAccountId,
    noteId: task.noteId,
    capturedAt: Date.now(),
    adapterVersion: "douyin-visible-4",
    scope: "lifetime",
    metrics,
  });
}
