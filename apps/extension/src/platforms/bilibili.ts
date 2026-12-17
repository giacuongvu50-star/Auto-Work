import { COLLECTION_KEYS, COLLECTION_VERSION, bilibiliId, parseVisibleCount, validateCollectionBatch, type CollectionBatch, type CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";
import { uniqueId, uniqueText } from "./dom";

/**
 * B站视频页采集(2026-09-22,B站接入)。
 *
 * 公共视频页先核对登录账号、作者和 BV。互动栏只显示文字或评论未加载时，
 * 后台会转到本人已通过稿件列表读取同一 BV 的明确数字；缺数不能当作零。
 *
 * 一处与协议有关的取舍:B站的互动栏是「点赞 / 投币 / 收藏 / 分享」四个并列指标,
 * 而采集协议固定三项(点赞 / 收藏 / 评论)。**投币直接不读,不塞进 favorites 冒充收藏** ——
 * 投币是 B站特有的、有真金白银成本的指标,混进收藏会让两条渠道的数字失去可比性。
 * 详见 `docs/38-douyin-bilibili-collection.md` §6。
 *
 * 改版后按顺序排查:
 * ① 确认页面真的到了目标视频(不是空间页 / 番剧页)② DevTools 看实际 DOM
 * ③ 改下面的选择器 ④ 改了抓法就**升 `COLLECTION_ADAPTER_VERSIONS.bilibili`** ——
 * 服务端会据此拒绝还按旧 DOM 抓的扩展,老扩展按旧结构抓出来的数字可能是错的。
 */
export function readBilibili(doc: Document, location: string, task: CollectionTask, allowMissing = false, verifiedMid?: string | null): CollectionBatch {
  if (bilibiliId(location, "video") !== task.noteId) throw new Error("请打开目标 B站视频页");

  // 1) 登录身份:顶栏头像指向 space.bilibili.com/<mid>。未登录时那里是「登录」按钮,
  //    拿不到链接,于是下面判「无法确认登录身份」—— 这正是想要的,不能拿作者冒充
  const pageAccountId = uniqueId(
    doc.querySelectorAll<HTMLAnchorElement>(
      ".bili-header a[href*='space.bilibili.com'], .nav-user-center a[href*='space.bilibili.com'], .header-avatar-wrap a[href*='space.bilibili.com']",
    ),
    (href) => bilibiliId(href, "account"),
  );
  // 顶栏可能异步加载或使用新版结构。运行时以后台从同一标签页 Cookie store
  // 核对的登录 mid 为准；作者仍独立从作品区核对，不用作者推断登录者。
  const loggedAccountId = verifiedMid === undefined ? pageAccountId : verifiedMid;
  if (pageAccountId && verifiedMid && pageAccountId !== verifiedMid) throw new Error('B站页面登录账号与浏览器会话不一致，请刷新作品页后重试');

  // 2) 作者身份:UP 主信息区。选择器与顶栏**分开写** —— 混在一起会让
  //    「作者 == 登录账号」这个校验变成恒真
  const sourceAccountId = uniqueId(
    doc.querySelectorAll<HTMLAnchorElement>(
      ".up-info a[href*='space.bilibili.com'], .up-name[href*='space.bilibili.com'], .video-owner a[href*='space.bilibili.com']",
    ),
    (href) => bilibiliId(href, "account"),
  );

  if (!loggedAccountId) throw new Error("无法确认 B站登录身份,请登录后重试");
  if (loggedAccountId !== task.expectedAccountId || sourceAccountId !== task.expectedAccountId) {
    throw new Error("B站登录账号或视频 UP 主与 Gravity 目标账号不一致");
  }

  // 3) 指标。点赞 / 收藏在互动栏里,评论数在评论区标题上(它不在互动栏 —— 互动栏那个位置
  //    是「分享」)。每个指标给多个候选,因为新旧版视频页的 class 名不同
  const selectors: Record<string, string> = {
    likes: ".video-like-info, .video-toolbar-left .like .info-text, .ops .like .info-text",
    favorites: ".video-fav-info, .video-toolbar-left .collect .info-text, .ops .collect .info-text",
    comments: ".comment-title .comment-count, .reply-header .reply-num, .b-head-t .b-head-de",
  };
  const metrics = Object.fromEntries(
    COLLECTION_KEYS.map((key) => [key, parseVisibleCount(uniqueText(doc, selectors[key]))]),
  ) as CollectionBatch["metrics"];
  // 仅认视频信息栏里的可见播放数；同页若有多个不同值，uniqueText 返回缺失。
  const rawViews = uniqueText(doc, ".video-info-detail .view, .video-info-detail [title='总播放数'], .video-info-detail-list .view-text, .video-data .view");
  metrics.views = parseVisibleCount(rawViews?.replace(/\s*(?:次)?播放(?:量|数)?\s*$/, "").trim() ?? null);

  const batch: CollectionBatch = {
    protocolVersion: COLLECTION_VERSION,
    taskId: task.taskId,
    batchId: "1",
    profileId: task.profileId,
    accountId: task.accountId,
    publishRecordId: task.publishRecordId,
    platform: "bilibili",
    sourceAccountId,
    loggedAccountId,
    noteId: task.noteId,
    capturedAt: Date.now(),
    adapterVersion: "bilibili-visible-3",
    scope: "lifetime",
    metrics,
  };
  // 仅供后台补读同一作品管理页；交付桌面前仍必须通过完整批次校验。
  return allowMissing ? batch : validateCollectionBatch(batch);
}
