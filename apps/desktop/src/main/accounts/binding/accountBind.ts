/**
 * 账号绑定流程(评审 #177:M1 段打通"用户主动扫码绑账号")。
 *
 * 跟 AccountsCenter UI 配合:
 * 1. UI:用户点"绑定小红书账号" → 弹 ConsentDialog(同意风险告知)
 * 2. UI:确认后调 accounts.bind(channel, displayName)
 * 3. main:先 addMediaAccount 建元数据(拿 id)
 * 4. main:launchContext(id) 创建带持久化 profile 的 BrowserContext
 * 5. main:adapter.loginAndBind(ctx) 打开登录页 + 留 QR 等用户扫
 * 6. UI:此时 BrowserWindow 弹出来,用户扫码登录
 * 7. main:轮询 URL 检测登录成功 → 关 page → 返 ok
 *
 * 失败:返 needsUserAction 让用户重试(扫错、超时、cookie 失效都走这个)。
 */

import { existsSync } from "node:fs";
import { idParserFor, type Channel, type MediaAccount } from "@gravity/core";
import { watchBindingIdentity } from "../bindingIdentity";
import { deleteAccountDir } from "../credentials";
import { getAdapter } from "../../platforms/registry";
import { makeDesktopContext } from "../../platforms/adapter-runtime";
import { launchContext } from "../../publish/delivery/publisher";
import {
  addMediaAccount,
  deleteMediaAccount,
  getActiveProfileId,
  listMediaAccounts,
  updateMediaAccount,
} from "../../repo";
import { apiMode, apiV1 } from "../../apiClient";

// 云端模式禁止读取失败后悄悄绑定本地账号。
async function bindingAccounts() { return apiMode() ? (await apiV1.listMediaAccounts()).accounts : listMediaAccounts(); }

// 一次仅允许一个扫码绑定流程，防止同一客户端并发绕过查重。
let binding = false;
async function serialBind(run: () => Promise<BindAccountResult>): Promise<BindAccountResult> {
  if (binding) return { ok: false, error: "另一个账号正在扫码绑定，请完成后再试" };
  binding = true;
  try { return await run(); } finally { binding = false; }
}
async function duplicateAccount(account: MediaAccount, profileUrl?: string): Promise<MediaAccount | undefined> {
  const parser = idParserFor(account.channel);
  const identity = parser?.account(profileUrl ?? null);
  const accounts = await bindingAccounts();
  if (!accounts.some(row => row.id === account.id && row.profileId === account.profileId)) {
    throw new Error("绑定期间工作空间已切换，请返回原工作空间重新绑定");
  }
  if (!identity) throw new Error("未能确认平台账号身份，无法检查重复绑定；请重新识别本人主页后再试");
  const candidates = accounts.filter(row => row.id !== account.id && row.profileId === account.profileId && row.channel === account.channel);
  const known = candidates.find(row => parser?.account(row.profileUrl) === identity);
  if (known) return known;
  // 旧版小红书/知乎记录没有保存身份；先从其独立登录档案补认，不能把缺 ID 当作不同账号。
  for (const row of candidates) {
    if (parser?.account(row.profileUrl) || row.autoDisabled || !["xiaohongshu", "zhihu"].includes(row.channel)) continue;
    let previous: Awaited<ReturnType<typeof launchContext>> | undefined;
    try {
      previous = await launchContext(row);
      const page = previous.context.pages()[0] ?? await previous.context.newPage();
      const observer = watchBindingIdentity(page, row.channel as "xiaohongshu" | "zhihu");
      try {
        row.profileUrl = await observer.read();
        await updateMediaAccount(row.id, { profileUrl: row.profileUrl });
      } finally { observer.dispose(); }
    } catch {
      throw new Error(`已有账号「${row.displayName}」尚未保存平台身份，无法排除重复绑定；请先在该账号上重新登录`);
    } finally { await previous?.context.close().catch(() => {}); }
  }
  return accounts.find(row => row.id !== account.id && row.profileId === account.profileId
    && row.channel === account.channel && parser?.account(row.profileUrl) === identity);
}
export function bindAccount(input: BindAccountInput): Promise<BindAccountResult> {
  return serialBind(() => bindNewAccount(input));
}
export function retryBindAccount(accountId: string): Promise<BindAccountResult> {
  return serialBind(() => rebindAccount(accountId));
}

/**
 * 在 main 进程探一下 xhs 通不通。Node 的 fetch 用系统网络栈,
 * 跟 chromium 内部代理无关(看 sandbox 内是否走系统代理)。
 * 通 → 继续;不通(ERR_TUNNEL_CONNECTION_FAILED / ETIMEDOUT 等)→
 * 通知调用方 forceNoProxy=true,让 chromium 走直连。
 *
 * 短超时 5s(主进程启动不能等太久)。
 */
async function detectProxyIssue(): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch("https://creator.xiaohongshu.com/", {
      method: "HEAD",
      signal: ctrl.signal,
    });
    return !resp.ok && resp.status >= 500;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return /tunnel|proxy|etimedout|econnrefused|err_/i.test(msg);
  } finally { clearTimeout(timer); }
}

export interface BindAccountInput {
  channel: Channel;
  displayName: string;
  /** 同意风险告知的时间戳(AccountsCenter 已写入 addMediaAccount) */
  consentAt: number;
  /** 当时签署的告知书版本(`编号@版本`,见 core 的 riskNoticeRef) */
  consentVersion: string;
  /** 超时 ms,默认 5 分钟 */
  timeoutMs?: number;
}

export interface BindAccountResult {
  ok: boolean;
  message?: string;
  /** 绑定成功的 account id(后续 update cookiePath 等操作用) */
  accountId?: string;
  /** 绑定时核实并保存的本人主页链接；缺失时界面应提示补填 */
  profileUrl?: string;
  /** 失败原因(用户可读中文) */
  error?: string;
  /** 用户需要去做什么(扫码 / 重试 / 改 key 等) */
  needsUserAction?: string;
}

/**
 * 完整绑定:1) 建元数据 2) 拉 chromium 3) 等用户扫码 4) 写 cookie 5) 返结果。
 *
 * 失败清理:将已创建账号标记为停用，保留账号 ID 供重试，不冒充绑定成功。
 */
async function bindNewAccount(input: BindAccountInput): Promise<BindAccountResult> {
  // 1. 建元数据
  let accountId: string;
  try {
    const profileId = apiMode() ? (await apiV1.getActiveProfile()).profile?.id : getActiveProfileId();
    if (!profileId) {
      return { ok: false, error: "没有活跃档案;请先建档或激活档案" };
    }
    const account = await addMediaAccount({
      profileId,
      channel: input.channel,
      displayName: input.displayName,
      profileUrl: null,
      lastHealthCheckAt: null,
      consentAt: input.consentAt,
      consentVersion: input.consentVersion,
      consecutiveFailures: 0,
      // 登录尚未完成，失败或断网时也保持可重试状态。
      autoDisabled: true,
    });
    accountId = account.id;
  } catch (err) {
    return {
      ok: false,
      error: `创建账号元数据失败:${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // 2-4. 拉 chromium + 等扫码 + 写 cookie
  let ctx: Awaited<ReturnType<typeof launchContext>> | undefined;
  try {
    const accounts = await bindingAccounts();
    const account = accounts.find((a) => a.id === accountId);
    if (!account) {
      return { ok: false, error: "账号元数据刚建好就查不到(并发问题?)" };
    }

    // 自动探测:用户系统是否开了无效代理。Node fetch 走系统网络栈,
    // 通了 → chromium 沿用系统代理大概率也行(代理没起来 = fetch 也会失败)
    // 不通 → chromium 加 --no-proxy-server 直连(主进程不设这个 flag,UI 看不到)
    const forceNoProxy = await detectProxyIssue();

    const adapter = getAdapter(input.channel);
    ctx = await launchContext(account, { forceNoProxy, resetProfile: account.channel === "douyin" || account.channel === "bilibili" });
    // publisher 的 Context 有 profileDir(playwright persistent context 自落盘位置);
    // makeDesktopContext 包成 AdapterContext 给 adapter 用(那里叫 userDataDir)
    const desktop = makeDesktopContext(ctx.context, ctx.profileDir);

    const bindResult = await adapter.loginAndBind(desktop, {
      timeoutMs: input.timeoutMs ?? 5 * 60_000,
    });

    if (!bindResult.ok) {
      // 失败:rollback 元数据(标 autoDisabled,UI 知道这是半残账号)
      console.warn(
        `[gravity] ${input.channel} 绑定失败:账号 ${accountId} 标 autoDisabled`,
        bindResult.error,
      );
      await updateMediaAccount(accountId, { autoDisabled: true });
      return {
        ok: false,
        error: bindResult.error,
        needsUserAction: bindResult.needsUserAction,
        accountId, // 返 id 让 UI 知道已经创建了行,可手动删
      };
    }

    const duplicate = await duplicateAccount(account, bindResult.value?.profileUrl);
    if (duplicate) {
      await ctx.context.close();
      await deleteMediaAccount(accountId); // 仅清理本次创建、尚未绑定的空记录。
      deleteAccountDir(accountId);
      return { ok: false, accountId: duplicate.id,
        error: `该平台账号已绑定为「${duplicate.displayName}」，无需重复添加`,
        needsUserAction: "如需更新登录状态，请在已有账号上重新登录" };
    }

    // 校验 cookie 真写到了 profileDir(playwright persistent context 落盘保证,
    // 但如果 channel 是 stub 没接浏览器,profileDir 不会创建,这里 sanity check)
    if (!existsSync(ctx.profileDir)) {
      // 这种情况应该是 stub 路径(ensureSession 直接返 ok),loginAndBind 是 stub 也会返失败
      // 走到这里说明 stub 行为有问题(返 ok 但没写真实)。fallback 标 autoDisabled
      await updateMediaAccount(accountId, { autoDisabled: true });
      return {
        ok: false,
        accountId,
        error: "绑定流程返回成功但 cookie 未落盘(平台可能未实现,请反馈)",
        needsUserAction: "请联系 MiniMax 团队反馈此问题",
      };
    }

    // 适配器若在登录过程中认出了本人主页链接,一并落库。
    //
    // 它是发布时 `expectedAccountId` 的**唯一来源**(服务端 `idParserFor(channel).account(profileUrl)`),
    // 而此前只能靠用户手填 —— 填错一个字符,几天后发布会报「账号不一致」,没人会想到问题出在
    // 绑定表单里。认不出来时**不写**(保持原值),用户仍可在数据中心补,不会因此写进一个错值。
    await updateMediaAccount(accountId, {
      autoDisabled: false,
      ...(bindResult.value?.profileUrl ? { profileUrl: bindResult.value.profileUrl } : {}),
    });
    return { ok: true, accountId, ...(bindResult.value?.profileUrl ? { profileUrl: bindResult.value.profileUrl } : {}) };
  } catch (err) {
    console.error(`[gravity] bindAccount 异常:`, err);
    await updateMediaAccount(accountId, { autoDisabled: true }).catch(() => {});
    return {
      ok: false,
      accountId,
      error: `绑定异常:${err instanceof Error ? err.message : String(err)}`,
    };
  } finally { await ctx?.context.close().catch(() => {}); }
}

/**
 * 重试绑定已停用账号(评审:dogfooding #256 时发现 5 分钟超时后账号被永久
 * 标 autoDisabled,没入口恢复 → 用户必须删账号重建,代价大)。
 *
 * 行为:抖音与 B 站先重建浏览器档案，再跑 loginAndBind；其他渠道复用现有档案，
 * 成功 → 清 autoDisabled;失败 → 保持 autoDisabled 继续可再点。
 *
 * 不创建新账号行(对比 bindAccount),只更新现有行。
 */
async function rebindAccount(accountId: string): Promise<BindAccountResult> {
  // 云端查询失败直接提示，不回退读取本地账号。
  let accounts;
  try { accounts = await bindingAccounts(); }
  catch (error) { return { ok: false, accountId, error: `读取账号失败:${error instanceof Error ? error.message : String(error)}` }; }
  const account = accounts.find((a) => a.id === accountId);
  if (!account) {
    return { ok: false, error: "账号不存在" };
  }
  if (!account.autoDisabled && idParserFor(account.channel)?.account(account.profileUrl) && !(account.channel === "douyin" && !account.profileUrl) && account.channel !== "bilibili") {
    // 已启用的抖音账号若缺主页链接，或 B 站账号主动重绑，允许重新扫码。
    return { ok: true, accountId, message: `「${account.displayName}」已绑定，无需重复添加`, ...(account.profileUrl ? { profileUrl: account.profileUrl } : {}) };
  }

  let ctx: Awaited<ReturnType<typeof launchContext>> | undefined;
  try {
    const forceNoProxy = await detectProxyIssue();
    const adapter = getAdapter(account.channel);
    // 已启用的抖音账号可重扫补主页，B 站账号可主动重绑。下一步会清空原浏览器档案，
    // 因此先停用账号；扫码失败或启动失败时不能让已失效的登录态继续显示为可用。
    if (!account.autoDisabled) {
      await updateMediaAccount(accountId, { autoDisabled: true });
    }
    ctx = await launchContext(account, { forceNoProxy, resetProfile: account.channel === "douyin" || account.channel === "bilibili" });
    const result = await adapter.loginAndBind(makeDesktopContext(ctx.context, ctx.profileDir), { timeoutMs: 5 * 60_000 });
    if (!result.ok) return { ok: false, accountId, error: result.error, needsUserAction: result.needsUserAction };
    if (!existsSync(ctx.profileDir)) return { ok: false, accountId, error: "重试流程返回成功但账号目录不存在" };
    const duplicate = await duplicateAccount(account, result.value?.profileUrl);
    if (duplicate) {
      await updateMediaAccount(accountId, { autoDisabled: true });
      return { ok: false, accountId, error: `该平台账号已绑定为「${duplicate.displayName}」，请使用已有账号，或重新扫描其他账号` };
    }
    const parser = idParserFor(account.channel);
    const originalId = parser?.account(account.profileUrl);
    const scannedId = parser?.account(result.value?.profileUrl ?? null);
    if (originalId && scannedId && originalId !== scannedId) {
      await updateMediaAccount(accountId, { autoDisabled: true });
      return { ok: false, accountId, error: "扫码账号与原绑定账号不一致，请扫描原账号；其他账号请使用新增绑定" };
    }
    // 与首次绑定同一口径:认出来了就落库,认不出来保持原值
    await updateMediaAccount(accountId, {
      autoDisabled: false,
      ...(result.value?.profileUrl ? { profileUrl: result.value.profileUrl } : {}),
    });
    return { ok: true, accountId, message: `「${account.displayName}」已绑定，登录状态已更新`, ...(result.value?.profileUrl ? { profileUrl: result.value.profileUrl } : {}) };
  } catch (error) {
    return { ok: false, accountId, error: `绑定异常:${error instanceof Error ? error.message : String(error)}` };
  } finally { await ctx?.context.close().catch(() => {}); }
}
