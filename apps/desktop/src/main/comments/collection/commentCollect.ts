// 引力场 Gravity · 评论采集(读回已发布笔记的评论 → note_comments)
//
// 走的是渠道适配器的 readComments(小红书已真实实现,其余渠道「即将开放」),
// 复用 healthCheck 那条读回链路的同一套骨架:查 record → 起浏览器 → 调 adapter → 落库。
//
// 为什么单独一个文件而不是塞进 healthCheck:健康检查是**定时**跑、且只覆盖发布后
// 24~72h 的窗口;读评论是**用户主动**触发的(洞察是「你想读的时候读」),两者的
// 触发语义与窗口都不同。共用的是「怎么起浏览器、怎么调 adapter」,不是「什么时候跑」。
// healthCheck 将来要自动读评论,直接调本文件的 collectCommentsForRecord 即可。
//
// 数据落在本地 note_comments(评论数据层目前没有 API 分支,读写都走本地表)。

import { chromium } from "playwright-core";
import { listMediaAccounts, listPublishOverview, upsertCommentFromPlatform } from "../../repo";
import { ensureChromiumProfileDir } from "../../accounts/credentials";
import { getAdapter } from "../../platforms/registry";
import { makeDesktopContext } from "../../platforms/adapter-runtime";
import type { DesktopAdapterContext } from "../../platforms/adapter-runtime";
import type { Channel } from "@gravity/core";

export interface CollectCommentsResult {
  ok: boolean;
  /** 新插入条数 */
  inserted: number;
  /** 已存在、只刷新了平台侧字段(点赞/正文)的条数 */
  updated: number;
  /** 从页面拉回来、参与写入的评论总数(inserted + updated) */
  fetched: number;
  /** 评论太多被适配器截断(只读了前 maxItems 条),不是错误 */
  truncated: boolean;
  /** ok=false 时的原因;ok=true 但一条没读到时空着,靠 emptyHint 说明 */
  error?: string;
  /**
   * 读到 0 条时的提示。适配器在**点不开评论面板**时也返回空数组(它分不清
   * 「这条笔记真没评论」和「页面结构变了」),所以这里不能武断说「没有评论」。
   */
  emptyHint?: string;
}

/**
 * 用**已经开着的**浏览器 context 读某条记录的评论。
 *
 * 给 healthCheck 这类「窗口本来就已经开着」的调用方用 —— 同一个账号的
 * chromium-profile 同一时刻只能被一个 context 占着,再 launch 一次会直接报占用。
 * 手动触发那条路径自己起窗口,走下面的 collectCommentsForRecord。
 */
export async function collectCommentsWithContext(
  desktop: DesktopAdapterContext,
  recordId: string,
  channel: Channel,
): Promise<CollectCommentsResult> {
  const empty = { inserted: 0, updated: 0, fetched: 0, truncated: false };
  const overview = (await listPublishOverview()).find((o) => o.record.id === recordId);
  if (!overview) {
    return { ok: false, ...empty, error: "找不到这条发布记录(可能已被删除)" };
  }

  try {
    const result = await getAdapter(channel).readComments(desktop, overview.record.url);
    if (!result.ok || !result.value) {
      return { ok: false, ...empty, error: result.ok ? "适配器没有返回评论" : result.error };
    }

    let inserted = 0;
    let updated = 0;
    for (const item of result.value.items) {
      // 平台评论 id 缺失时适配器会 fallback 到正文 hash —— 判重仍然成立,
      // 只是两条正文完全相同的评论会被当成同一条(可接受,标注在适配器契约里)
      const r = await upsertCommentFromPlatform({
        recordId,
        platformCommentId: item.id,
        authorName: item.authorName,
        content: item.bodyText,
        publishedAt: item.createdAt,
        likes: item.likesCount ?? 0,
      });
      if (r.action === "inserted") inserted++;
      else updated++;
    }

    const fetched = inserted + updated;
    return {
      ok: true,
      inserted,
      updated,
      fetched,
      truncated: result.value.truncated,
      emptyHint:
        fetched === 0
          ? "没读到评论 —— 可能这条笔记确实还没有评论,也可能页面结构变了导致评论面板没能打开"
          : undefined,
    };
  } catch (err) {
    return { ok: false, ...empty, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * 读回某条发布记录下的评论并落库(自己起浏览器 —— 用户手动触发用)。
 *
 * 判重交给 repo.upsertCommentFromPlatform(按 recordId + 平台评论 id),
 * 重复调用只会刷新平台侧字段,不会堆重复行、也不会冲掉已有的 AI 草稿。
 */
export async function collectCommentsForRecord(recordId: string): Promise<CollectCommentsResult> {
  const empty = { inserted: 0, updated: 0, fetched: 0, truncated: false };

  const overview = (await listPublishOverview()).find((o) => o.record.id === recordId);
  if (!overview) {
    return { ok: false, ...empty, error: "找不到这条发布记录(可能已被删除)" };
  }
  // URL 由 collectCommentsWithContext 自己查(它也要做「记录还在不在」的检查),
  // 这里只取渠道用来找账号
  const { channel } = overview.record;

  // 浏览器 profile 按账号隔离 —— 没有对应渠道的账号就起不了浏览器
  const account = (await listMediaAccounts()).find((a) => a.channel === channel);
  if (!account) {
    return {
      ok: false,
      ...empty,
      error: `还没有绑定${channel}账号,读评论需要复用该账号的登录态(见「媒体账号中心」)`,
    };
  }
  if (account.autoDisabled) {
    return { ok: false, ...empty, error: "该账号已被自动停用,请先到媒体账号中心恢复" };
  }

  const profileDir = ensureChromiumProfileDir(account.id);
  let context: import("playwright-core").BrowserContext | null = null;
  try {
    context = await chromium.launchPersistentContext(profileDir, {
      headless: false,
      channel: "chrome",
      viewport: { width: 1280, height: 900 },
      locale: "zh-CN",
    });
  } catch (err) {
    // 最常见的失败:同一个账号的 chromium-profile 正被别的流程占着
    // (发布 / 健康检查 / 另一次读评论都在用同一个目录,playwright 会直接报占用)
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      ...empty,
      error: `浏览器启动失败(该账号的浏览器配置可能正被发布或健康检查占用,稍后再试):${detail.slice(0, 200)}`,
    };
  }

  try {
    return await collectCommentsWithContext(makeDesktopContext(context, profileDir), recordId, channel);
  } finally {
    // 无论成功失败都要关,否则 profile 目录一直被占着,后续所有流程都起不来。
    // 写成分支而不是 context?.close().catch():可选链会让整条链短路,
    // close() 万一返回非 Promise 时 .catch 会在 undefined 上炸,把真正的错误盖掉。
    if (context) {
      try {
        await context.close();
      } catch {
        // 关不上不影响本次结果:下次启动时 playwright 会自己处理残留
      }
    }
  }
}
