import { currentCreatorId } from "./creator-identity";
import { currentZhihuId } from "./zhihu-identity";
import { currentDouyinId } from "./douyin-identity";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import { pageFor, type PublishPageContext } from "../platforms/publish-page";
import { MediaBuffer } from "./media-buffer";
import { currentBilibiliMid, selectBilibiliReceiptFilter } from "../platforms/bilibili-publish";
import { assertNoPublishInterruption, publishInterruption } from '../platforms/publish-interruption';

let current: PublishCommand | null = null;
const media = new MediaBuffer();
let clicked = false;

/**
 * 发布动作的**唯一入口**(内容脚本侧)。
 *
 * 渠道差异全部下沉到 `PublishPageAdapter`(见 `platforms/publish-page.ts`)——
 * 这里只做三件事:按当前页 origin 选适配器、维护「本页面这一轮的发布状态」、
 * 以及在 `submit` 时**唯一一次** `click()`。
 *
 * 「唯一一次」是这条全自动链路最要命的不变量,所以它留在这一层而不是散给适配器:
 * 适配器的 `check` 只返回按钮,点不点、点几次由这里说了算。
 */
export async function publishingMessage(m: { action: string; command: PublishCommand; observedCreatorId?: string | null; index?: number; offset?: number; data?: string }) {
  const page = pageFor(location.origin, location.pathname);
  if (!page) throw new Error(`当前页面不支持发布(${location.origin});请确认打开的是对应渠道的创作页`);
  if (m.action === 'interruption') return publishInterruption(document, m.command.channel);
  if (['prepare', 'fill', 'verify', 'submit'].includes(m.action)) assertNoPublishInterruption(document, m.command.channel);
  // 抖音发布以后台观察到的成功请求为准；网页可伪造 postMessage，不能作为放行依据。
  // 其他渠道沿用各自的页面身份观察器。
  // 填写、核对与提交每次重新读取后台 Cookie，不能复用上传前的账号身份。
  const bilibiliMid = m.command.channel === "bilibili" && ["fill", "verify", "submit", "inspect", "visual-identity"].includes(m.action) ? await currentBilibiliMid() : null;
  const ctx: PublishPageContext = { creatorId: () => m.command.channel === "bilibili" ? bilibiliMid : m.command.channel === "douyin" ? m.observedCreatorId ?? null : currentCreatorId() ?? currentZhihuId() ?? currentDouyinId() };
  if (m.action === 'visual-identity') {
    // 编辑器脚本 ready 早于页面自己的 /me 响应，与原发布 prepare 保持同样的有界等待。
    if (m.command.channel === 'zhihu' && !ctx.creatorId()) {
      const deadline = Date.now() + 8000;
      while (!ctx.creatorId() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (m.command.channel === 'douyin' && currentDouyinId() && currentDouyinId() !== m.command.expectedAccountId) throw Error('当前抖音账号已变化');
    if (!ctx.creatorId()) throw Error('尚未确认创作者账号，请完成登录后继续');
    if (ctx.creatorId() !== m.command.expectedAccountId) throw Error('当前创作者账号与任务不一致');
    return true;
  }

  if (m.action === "submission") return page.submissionDone(document, location.pathname);
  if (m.action === 'receipt-filter' && m.command.channel === 'bilibili') { selectBilibiliReceiptFilter(document); return true; }
  if (m.action === "inspect") return page.inspect(document, m.command, ctx);

  if (m.action === "prepare") {
    if (current && current.jobId !== m.command.jobId) throw new Error("页面已有其他任务");
    if (clicked) throw new Error("本页面已经提交过，请核对结果");
    current = m.command; media.reset();
    await page.prepare(document, current, ctx);
    return true;
  }

  if (!current || current.jobId !== m.command.jobId || current.executionId !== m.command.executionId || clicked) throw new Error("发布任务已变化或已提交");

  if (m.action === "prime") {
    if (!page.prime) throw new Error("当前页面不支持建立图片草稿");
    await page.prime(document, current, ctx);
    return true;
  }

  if (m.action === "image-chunk") {
    media.append(current, m.index, m.offset, m.data);
    return true;
  }

  if (m.action === "image-end") {
    media.finish(current, m.index);
    return true;
  }

  // 兼容更新中的旧后台。新后台一律用分块,视频不会再走这条大消息路径。
  if (m.action === "image") {
    media.appendLegacyImage(current, m.index, m.data);
    return true;
  }

  if (m.action === "fill") {
    if (!media.complete(current)) throw new Error("素材尚未完整传输，已停止发布");
    await page.fill(document, current, media.files, ctx);
    media.reset();
    return true;
  }

  // 「能不能点」与「点下去」分开两问 —— 调用方**先验再要许可,最后才点**。
  // 合成一步的后果是:任何「还没点就失败」的错误(页面不支持、按钮没了、账号变了)
  // 都会落在「已经要过提交许可」之后,被记成「可能已经发出去了」,任务卡住、要人工删掉
  // 才能重试(2026-09-23 实机,连着三轮)。验证是**只读**的,提前做没有任何代价。
  if (m.action === "verify") {
    page.check(document, current, ctx);
    return true;
  }

  if (m.action === "submit") {
    if (current.manualSubmit || m.command.manualSubmit) throw new Error('当前任务由用户在平台提交，插件不会点击发布');
    const button = page.check(document, current, ctx);
    clicked = true;
    button.click();
    return true;
  }

  throw new Error("不支持的页面操作");
}
