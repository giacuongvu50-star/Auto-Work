import { watchBindingIdentity } from "../accounts/bindingIdentity";
// 引力场 Gravity · 小红书平台适配器(评审 #177)
//
// xhs 创作者后台:https://creator.xiaohongshu.com/publish/publish
//
// 设计:
// - 复用用户 Chrome persistent context(login 态已通过 chromium-profile/ 持久化)
// - selector 用 page.getByRole / getByLabel 优先(小红书经常改 className,
//   面向用户的 ARIA query 比 CSS selector 更稳);CSS selector 作 fallback
// - 拟人化:每个动作间 sleep(30~120s);type delay 40~120ms
// - ⚠️ 上线前必须在真实 Chrome DevTools 验证 selector(见 plan 风险 1)

import type { Channel, PublishJobPayload } from "@gravity/core";
import type {
  AdapterResult,
  CommentsPage,
  CommentItem,
  NoteMetrics,
  AccountStats,
  PlatformAdapter,
  ReadCommentsOptions,
} from "@gravity/core/platforms/adapter";
import type { DesktopAdapterContext } from "./adapter-runtime";
import { humanSleep, typeDelayMs } from "./adapter-runtime";

/** 小红书创作者后台发布路径(可在配置里覆盖,本期先 hard-code) */
const XHS_PUBLISH_URL = "https://creator.xiaohongshu.com/publish/publish";

export class XiaohongshuAdapter implements PlatformAdapter {
  readonly channel: Channel = "xiaohongshu";

  async ensureSession(ctx: DesktopAdapterContext): Promise<AdapterResult<true>> {
    const page = await ctx.context.newPage();
    try {
      await page.goto(XHS_PUBLISH_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
      const url = page.url();
      // 检测未登录:URL 跳到 passport.xiaohongshu.com 或出现登录二维码
      if (url.includes("passport.xiaohongshu.com")) {
        return {
          ok: false,
          needsUserAction: "请在小红书创作者中心登录窗口中扫码登录",
        };
      }
      // 检测登录二维码元素(可能 DOM 不稳定,留 TODO:上线前实测)
      const hasLoginQr = await page.locator(".login-qrcode, [data-testid='login-qrcode']").count().catch(() => 0);
      if (hasLoginQr > 0) {
        return { ok: false, needsUserAction: "请在小红书创作者中心登录窗口中扫码登录" };
      }
      return { ok: true, value: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      await page.close().catch(() => {});
    }
  }

  async publishNote(
    ctx: DesktopAdapterContext,
    input: PublishJobPayload,
  ): Promise<AdapterResult<{ noteUrl: string }>> {
    if (input.videoPath || input.format === "video_script") return { ok: false, error: "小红书视频请使用通过插件发布，旧浏览器适配器只处理图文" };
    const page = await ctx.context.newPage();
    let stage = "打开创作页";
    let submissionAttempted = false;
    try {
      await page.goto(XHS_PUBLISH_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await humanSleep(2000, 4000);

      stage = "切换图文页";
      // 选择"上传图文" tab(优先 getByRole,失败回退文本匹配)
      const tab = page.getByRole("tab", { name: /上传图文/ });
      if ((await tab.count()) > 0) {
        await tab.first().click();
      } else {
        await page.locator("text=/上传图文/").first().click();
      }
      await humanSleep(2000, 4000);

      stage = "上传图片";
      // 上传图片(本期 0 张占位;M2 接真实图片模型后再用 input.coverPaths)
      if (input.coverPaths.length > 0) {
        const fileInput = page.locator('input[type="file"]').first();
        await fileInput.setInputFiles(input.coverPaths);
        // 等上传完成(DOM 状态标记;selector 不稳定,getByText 兜底)
        await page
          .waitForFunction(
            (n) => {
              const ok = (document as Document).querySelectorAll(
'[data-status="success"], .upload-success, .success'
              ).length;
              return ok >= n;
            },
            input.coverPaths.length,
            { timeout: 60_000 },
          )
          .catch(() => {
            // 超时不阻塞,继续往下走(可能是上传已完成但 selector 变了)
          });
        await humanSleep(1500, 3000);
      }

      stage = "填写标题";
      // 标题(xhs 规范 ≤20 字)
      const titleInput = page.locator(
        'input[placeholder*="标题"], [data-testid="title-input"], .title-input'
      ).first();
      await titleInput.fill(input.title.slice(0, 20));
      await humanSleep(2000, 4000);

      stage = "填写正文";
      // 正文(xhs 规范 300~800 字;富文本 + 拟人化输入)
      const editor = page.locator(
        '[contenteditable="true"], [data-testid="editor"], .editor-content'
      ).first();
      await editor.click();
      await page.keyboard.type(input.body, { delay: typeDelayMs() });
      // hashtags 拼到 body 尾部(xhs 自动识别 #xxx 标签)
      if (input.hashtags.length) {
        await page.keyboard.type(
          "\n\n" + input.hashtags.map((t) => (t.startsWith("#") ? t : "#" + t)).join(" "),
          { delay: typeDelayMs() },
        );
      }
      await humanSleep(2000, 4000);

      stage = "点击发布";
      // 点发布(优先 getByRole,失败回退 text selector)
      const publishBtn = page.getByRole("button", { name: /^发布$/ }).first();
      if ((await publishBtn.count()) > 0) {
        submissionAttempted = true;
        await publishBtn.click();
      } else {
        submissionAttempted = true;
        await page.locator("text=/^发布$/").first().click();
      }

      stage = "核对发布回执";
      // 等跳转 / 出现"查看笔记"链接(最多 30s)
      await page
        .waitForURL(/\/publish\/success/, { timeout: 30_000 })
        .catch(() => {});
      const noteUrl = await page
        .locator('a:has-text("查看笔记"), a:has-text("已发布")')
        .first()
        .getAttribute("href", { timeout: 5000 })
        .catch(() => null);
      // 回退:page.url()。但**不能只看域名** —— 发布页自己也在 xiaohongshu.com 上,
      // 发布失败停在原地时会被当成笔记 URL 返回 ok:true,后续健康检查、数据回填、
      // 失效清理全部拿着一个假链接跑(评审 #180 blocker ②)。必须断言它长得像笔记。
      const resolved = toNoteUrl(noteUrl, page.url());
      if (!resolved) {
        return { ok: false, submissionAttempted, error: "已尝试点击发布，但未取得笔记链接；请到小红书创作者后台核对，不能认定已发布" };
      }
      return { ok: true, value: { noteUrl: resolved } };
    } catch (err) {
      return { ok: false, submissionAttempted, error: `${stage}失败：${err instanceof Error ? err.message : String(err)}` };
    } finally {
      await page.close().catch(() => {});
    }
  }

  /**
   * 评审 M2 段:辅助发布预填。
   *
   * 复用 publishNote 的填表逻辑(tab + cover + title + body + hashtags),
   * 故意**不**点「发布」按钮 —— Chrome 留着给用户复核,人工点。
   *
   * **关键:** 不调 page.close() —— 用户要在同一个 Chrome tab 里手动确认发布。
   * 如果 prefilled 表单有误,用户直接关 tab,followup 自然失败。
   */
  async prefillNote(
    ctx: DesktopAdapterContext,
    input: PublishJobPayload,
  ): Promise<AdapterResult<true>> {
    const page = await ctx.context.newPage();
    try {
      await page.goto(XHS_PUBLISH_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await humanSleep(2000, 4000);

      // tab 选择(同 publishNote)
      const tab = page.getByRole("tab", { name: /上传图文/ });
      if ((await tab.count()) > 0) {
        await tab.first().click().catch(() => {});
      } else {
        await page.locator("text=/上传图文/").first().click().catch(() => {});
      }
      await humanSleep(2000, 4000);

      // 上传图片(同 publishNote)
      if (input.coverPaths.length > 0) {
        const fileInput = page.locator('input[type="file"]').first();
        await fileInput.setInputFiles(input.coverPaths);
        await page
          .waitForFunction(
            (n) => {
              const ok = (document as Document).querySelectorAll(
'[data-status="success"], .upload-success, .success'
              ).length;
              return ok >= n;
            },
            input.coverPaths.length,
            { timeout: 60_000 },
          )
          .catch(() => {});
        await humanSleep(1500, 3000);
      }

      // 标题(同 publishNote)
      const titleInput = page.locator(
        'input[placeholder*="标题"], [data-testid="title-input"], .title-input'
      ).first();
      await titleInput.fill(input.title.slice(0, 20));
      await humanSleep(2000, 4000);

      // 正文 + hashtags(同 publishNote)
      const editor = page.locator(
        '[contenteditable="true"], [data-testid="editor"], .editor-content'
      ).first();
      await editor.click();
      await page.keyboard.type(input.body, { delay: typeDelayMs() });
      if (input.hashtags.length) {
        await page.keyboard.type(
          "\n\n" + input.hashtags.map((t) => (t.startsWith("#") ? t : "#" + t)).join(" "),
          { delay: typeDelayMs() },
        );
      }
      await humanSleep(2000, 4000);

      // ⚠️ 关键区别:不点「发布」按钮 —— 用户复核后手动点
      // 把 Chrome tab 留在前台(用户已经能看到填好的表单)
      // page 不关,等用户操作完手动关 or 后续扩展做"完成后关 tab"

      return { ok: true, value: true };
    } catch (err) {
      // 失败时关 tab(不能让 zombie tab 占内存)
      await page.close().catch(() => {});
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    // 注意:成功路径不 close page,留给用户手动操作
  }

  /**
   * 评审 M1 段:账号绑定 —— 走「用户主动扫码」流程。
   *
   * 流程:
   * 1. 打开小红书登录页(passport.xiaohongshu.com,平时访问创作者后台未登录会自动跳到这)
   * 2. BrowserContext 持续打开,Renderer 端能看见 QR 码让用户扫码
   * 3. 轮询 page.url():从 passport.xiaohongshu.com 跳到创作者后台 = 登录成功
   * 4. Cookie 写入 ctx.profileDir(playwright persistent context 自动落盘)
   * 5. 返 cookiePath,IPC 层再写回 accounts.cookiePath
   *
   * 跟 ensureSession 区别:
   * - ensureSession:快速 check cookie 状态(快、关 page)
   * - loginAndBind:真绑定流程(慢,等用户扫 5 分钟)
   *
   * 超时处理:5 分钟内没扫 → 返 needsUserAction(让用户重试)
   */
  async loginAndBind(
    ctx: DesktopAdapterContext,
    opts?: { timeoutMs?: number; onUrl?: (url: string) => void },
  ): Promise<AdapterResult<{ cookiePath: string; profileUrl: string }>> {
    const timeoutMs = opts?.timeoutMs ?? 5 * 60_000;
    const loginUrl = "https://creator.xiaohongshu.com/login";
    // 不用 newPage()(会创建后台 tab,用户看不到):直接复用 ctx.context 第一 page
    // 关掉其他 tab 避免"用户看到 about:blank 的 tab 1 实际是后台 tab 2 绑定了"的假象
    const pages = ctx.context.pages();
    const page = pages[0] ?? (await ctx.context.newPage());
    for (let i = 1; i < pages.length; i++) {
      await pages[i].close().catch(() => {});
    }
    const identity = watchBindingIdentity(page, "xiaohongshu");
    try {
      // 三重强制扫码页(本机 Chrome profile 已登录过 xhs 会复用 session,假阳性):
      // 1) 删整个 profile 目录(连根拔起,不只是 cookies)
      // 2) clearCookies(防御性,删漏的)
      // 3) waitForFunction 同时匹配 URL 到创作者后台 + DOM 出现登录后元素
      await ctx.context.clearCookies({ domain: ".xiaohongshu.com" });

      await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
      opts?.onUrl?.(page.url());

      // 轮询登录后状态:URL 落到创作者中心即算登录成功。
      //
      // 这里原先还额外要求 DOM 出现 .creator-side-bar / avatar / 发布按钮之一
      // (所谓的「三重防误判」)。2026-09-17 实机确认**该 DOM 兜底已经失效**:
      // 扫码成功后浏览器确实从 creator.xiaohongshu.com/login 走到了
      // creator.xiaohongshu.com/new/home(证据:该账号 profile 的 Sessions 文件里
      // 这两条 URL 前后相邻),但页面上那些选择器**一个都匹配不到** → 判定永不通过
      // → 5 分钟超时 → 账号被标 autoDisabled(用户看到「已自动停用 + 超时」)。
      // 平台改版换 class 名是常态,把「登录成功」绑在 class 名上早晚还会坏一次。
      //
      // 假阳性风险由前置步骤兜底:进这里之前已 `rm -rf profile 目录` + `clearCookies`,
      // 未登录访客到不了 /new/* —— 平台会把他跳回 /login(上面已排除)。
      const ok = await page
        .waitForFunction(
          () => {
            const h = location.hostname.toLowerCase();
            const p = location.pathname.toLowerCase();
            if (h === "" || h === "about:blank") return false;
            if (!(h.endsWith(".xiaohongshu.com") || h === "xiaohongshu.com")) return false;
            if (h.startsWith("passport.")) return false;
            if (p.includes("/login") || p.includes("/passport")) return false;
            // 必须在创作者中心域(非主页,主页 www.xiaohongshu.com 也是登录态但用户没扫)
            return p.startsWith("/new") || p.startsWith("/publish") || p.startsWith("/creator-home");
          },
          undefined, { timeout: timeoutMs, polling: 1000 },
        )
        .then(() => true)
        .catch(() => false);

      if (!ok) {
        const cur = page.url();
        if (cur === "about:blank") {
          return { ok: false, error: "登录窗口已关闭,未完成绑定" };
        }
        // 把停留的 URL 带出来:判定本来就是靠 URL 做的,不报出来下次只能靠猜
        return {
          ok: false,
          error: `未检测到登录成功(页面停在 ${cur})`,
          needsUserAction: `扫码登录超时(5 分钟),请重试。登录窗口最后停在:${cur}`,
        };
      }
      // Sanity:wait 通过了但 URL 还在 about:blank 算 false
      const finalUrl = page.url();
      if (finalUrl === "about:blank") {
        return { ok: false, error: "登录窗口已关闭,未完成绑定" };
      }
      // 登录成功:cookie 已写入 ctx.profileDir(playwright persistent context 自动)
      // 不关 page(后续发布可复用,关掉会让 cookie 还在文件里但 session 状态重置)
      // 这里返回 cookiePath,让 caller 决定何时关
      // DesktopAdapterContext 是 core AdapterContext 的扩展 → 用 userDataDir(不是 profileDir)
      return { ok: true, value: { cookiePath: ctx.userDataDir, profileUrl: await identity.read() } };
    } catch (err) {
      return {
        ok: false,
        error: `绑定失败:${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      identity.dispose();
      await page.close().catch(() => {});
    }
  }

  async readNoteMetrics(
    ctx: DesktopAdapterContext,
    noteUrl: string,
  ): Promise<AdapterResult<NoteMetrics>> {
    const page = await ctx.context.newPage();
    try {
      await page.goto(noteUrl, { waitUntil: "networkidle", timeout: 30_000 });
      // 笔记详情页:点赞 / 收藏 / 评论 / 分享 在底部互动栏
      // ⚠️ selector 不稳定,plan 风险 1 已标注;优先 ARIA,失败回退 class
      const data = await page.evaluate(() => {
        const num = (selector: string): number | undefined => {
          const el = (document as Document).querySelector(selector);
          if (!el) return undefined;
          const txt = (el.textContent ?? "").replace(/[^\d]/g, "");
          return txt ? Number(txt) : undefined;
        };
        return {
          // 浏览量 selector 不稳(小红书常改),失败返 undefined 不破坏旧数据
          views: num(
            '[data-type="view"] .count, .view-wrapper .count, .interaction-info .view .count, .note-view-count'
          ),
          likes: num(
            '[data-type="like"] .count, .like-wrapper .count, .interaction-info .like .count'
          ),
          favorites: num(
            '[data-type="collect"] .count, .collect-wrapper .count'
          ),
          comments: num(
            '[data-type="comment"] .count, .comment-wrapper .count'
          ),
          shares: num(
            '[data-type="share"] .count, .share-wrapper .count'
          ),
        };
      });
      return { ok: true, value: { ...data, capturedAt: Date.now() } };
    } catch {
      // 读回失败:返回 ok:false,不抛(让上层标记但不阻断)
      return { ok: false, error: "读回数据失败(可能 cookie 失效或页面改版)" };
    } finally {
      await page.close().catch(() => {});
    }
  }

  /**
   * 读回账号级数据(粉丝/关注/笔记数/总获赞)。
   *
   * 抓 xhs 创作者后台"数据中心 - 数据概览"页(https://creator.xiaohongshu.com/statistics/data-analysis)
   * — 那个页直接展示粉丝总数、关注总数、笔记数、累计获赞(本期对齐小红书 2026-09
   * 实测 DOM;后续改版 selector 需更新,失败 ok:false 不抛)。
   *
   * 注意:该页需要登录态。本 adapter 假设 caller 已 ensureSession 通过(走
   * 同一 BrowserContext,cookie 已注入),不再额外处理未登录态。
   */
  async readAccountStats(ctx: DesktopAdapterContext): Promise<AdapterResult<AccountStats>> {
    const page = await ctx.context.newPage();
    try {
      await page.goto("https://creator.xiaohongshu.com/statistics/data-analysis", {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      const data = await page.evaluate(() => {
        // 数字解析器:支持 "1.2万" / "12,345" / "12345" 等中文社交常见格式
        const num = (selector: string): number | undefined => {
          const el = (document as Document).querySelector(selector);
          if (!el) return undefined;
          const txt = (el.textContent ?? "").trim();
          if (!txt) return undefined;
          // "1.2万" → 12000
          // ⚠️ "万" REQUIRED(不能万?)—— 否则 "12345" 也会被当成 1.2345 万 = 12345000
          const wanMatch = txt.match(/^([\d.]+)\s*万$/);
          if (wanMatch) return Math.round(parseFloat(wanMatch[1]!) * 10000);
          const wMatch = txt.match(/^([\d.]+)\s*[wW]$/);
          if (wMatch) return Math.round(parseFloat(wMatch[1]!) * 10000);
          const plain = txt.replace(/[^\d]/g, "");
          return plain ? Number(plain) : undefined;
        };
        return {
          followerCount: num(
            '.data-overview .followers .num, [data-metric="follower"] .num, .follower-count .num'
          ),
          followingCount: num(
            '.data-overview .following .num, [data-metric="following"] .num, .following-count .num'
          ),
          noteCount: num(
            '.data-overview .notes .num, [data-metric="note"] .num, .note-count .num'
          ),
          totalLikes: num(
            '.data-overview .likes .num, [data-metric="like"] .num, .total-likes .num, .likes-count .num'
          ),
        };
      });
      // 4 个数全是 undefined → 可能是 selector 失效,返 ok:false 让 UI 报"读不到"
      const any = data.followerCount ?? data.followingCount ?? data.noteCount ?? data.totalLikes;
      if (any === undefined) {
        return { ok: false, error: "账号数据 selector 全部失效(可能页面改版)" };
      }
      return {
        ok: true,
        value: {
          ...data,
          capturedAt: Date.now(),
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: `读回账号数据失败:${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      await page.close().catch(() => {});
    }
  }

  /**
   * 读回评论(roadmap §7 评论与互动)。
   *
   * xhs 评论流:infinite scroll,不分页。流程:
   * 1. 打开笔记 → 点击「评论」入口 → 弹出评论面板(抽屉)
   * 2. 在面板容器内 scroll 到底 → 触发新一批评论加载
   * 3. 解析每条评论的稳定 id + author + body + time + likes
   * 4. 用 id 去重(滚动后顺序会变,不能用 offset)
   * 5. 终止条件:达到 maxItems / maxScrollRounds / 本轮新增 = 0
   *
   * selector 不稳(plan 风险 1):class 命名随发布周期变,优先 ARIA + data-attr,
   * 失败回退 querySelector + 多候选。
   */
  async readComments(
    ctx: DesktopAdapterContext,
    noteUrl: string,
    opts?: ReadCommentsOptions,
  ): Promise<AdapterResult<CommentsPage>> {
    const maxItems = opts?.maxItems ?? 100;
    const scrollIntervalMs = opts?.scrollIntervalMs ?? 1500;
    const maxScrollRounds = opts?.maxScrollRounds ?? 20;

    const page = await ctx.context.newPage();
    try {
      await page.goto(noteUrl, { waitUntil: "networkidle", timeout: 30_000 });

      // 打开评论面板:评论数入口或评论 tab(plan 风险 1:selector 不稳)
      // 优先 ARIA + 文案匹配,失败回退 class
      const opened = await page
        .locator(
          '[data-type="comment"], .interaction-info .comment, button:has-text("评论")'
        )
        .first()
        .click({ timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      if (!opened) {
        // 没有评论入口:可能页面改版或 cookie 失效 → 返空页
        return { ok: true, value: { items: [], hasMore: false, truncated: false } };
      }
      // 等评论容器出现
      await page
        .locator(
          '.comments-container, .comment-list, [role="list"], .note-comment'
        )
        .first()
        .waitFor({ timeout: 5_000 })
        .catch(() => {});
      await humanSleep(scrollIntervalMs, scrollIntervalMs * 1.5);

      // 滚动加载
      const collected = new Map<string, CommentItem>();
      let truncated = false;

      for (let round = 0; round < maxScrollRounds; round++) {
        const before = collected.size;
        // 抓当前可见的评论(在 page context 里跑 selector 解析)
        const batch = await page.evaluate((): CommentItem[] => {
          // 评审 §3.x 修复:helper 必须定义在 callback 内(Playwright 序列化函数,
          // outer-scope 不可见,会报 `hashText is not defined`)。
          function hashText(s: string): number {
            let h = 0;
            for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
            return Math.abs(h);
          }
          function parseRelativeTime(s: string | null | undefined): number | null {
            if (!s) return null;
            const t = Date.parse(s);
            if (!Number.isNaN(t)) return t;
            const m = s.match(/(\d+)\s*(分钟|小时|天|秒)前/);
            if (m) {
              const n = Number(m[1]);
              const unit = m[2];
              const ms =
                unit === "秒"
                  ? n * 1000
                  : unit === "分钟"
                    ? n * 60_000
                    : unit === "小时"
                      ? n * 3_600_000
                      : n * 86_400_000;
              return Date.now() - ms;
            }
            return null;
          }
          const out: CommentItem[] = [];
          // selector 候选按稳定性排序:data-id > ARIA > class
          const SEL = '.comment-item, [data-comment-id], .note-comment-item, [role="listitem"]';
          const items = (document as Document).querySelectorAll(SEL);
          for (const el of Array.from(items)) {
            const idAttr =
              el.getAttribute("data-comment-id") ??
              el.getAttribute("data-id") ??
              el.id;
            // author:data-user-name > .author-name > .user-name
            const author =
              (el.querySelector('[data-user-name]') as HTMLElement | null)?.getAttribute(
                "data-user-name"
              ) ??
              el.querySelector(".author-name, .user-name, .nickname")?.textContent?.trim() ??
              "";
            // body:.comment-text > .content > p
            const body =
              el.querySelector(".comment-text, .content, .comment-content, p")
                ?.textContent?.trim() ?? "";
            if (!body) continue;
            // time:[data-time] / [title] / .time / .date
            const timeAttr =
              el.querySelector("[data-time]")?.getAttribute("data-time") ??
              el.querySelector(".time, .date, [title]")?.getAttribute("title") ??
              el.querySelector(".time, .date")?.textContent?.trim();
            // likes:[data-likes] / .like-count / .likes
            const likesAttr =
              el.querySelector("[data-likes]")?.getAttribute("data-likes") ??
              el.querySelector(".like-count, .likes, .like-num")?.textContent?.trim();
            const id = idAttr || `hash:${hashText(`${author}|${body}`)}`;
            out.push({
              id,
              authorName: author,
              bodyText: body,
              createdAt: parseRelativeTime(timeAttr) ?? Date.now(),
              likesCount: parseInt(likesAttr ?? "", 10) || undefined,
            });
          }
          return out;
        });
        for (const c of batch) collected.set(c.id, c);
        // 达到 maxItems 提前截断
        if (collected.size >= maxItems) {
          truncated = true;
          break;
        }
        // 本轮没有新增 → hasMore=false
        if (collected.size === before) break;
        // 触发下一次加载:滚到底 + 等 DOM
        await page.evaluate(() => {
          const SCROLL =
            '.comments-container, .comment-list, [role="list"], .note-comment';
          const sc = (document as Document).querySelector(SCROLL) as HTMLElement | null;
          if (sc) sc.scrollTop = sc.scrollHeight;
          // 兜底:body 也滚一次
          window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" as ScrollBehavior });
        });
        await humanSleep(scrollIntervalMs, scrollIntervalMs * 1.5);
      }

      const items = Array.from(collected.values()).slice(0, maxItems);
      const hasMore = collected.size >= maxItems;
      return {
        ok: true,
        value: {
          items,
          hasMore,
          truncated: truncated || items.length >= maxItems,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: `读评论失败:${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      await page.close().catch(() => {});
    }
  }
}


/** 小红书笔记 URL 的合法形态:/explore/<id> 或 /discovery/item/<id>,id 为 24 位 hex。
 * 发布页(/publish/...)、个人页等一律不算 —— 只看域名会把它们误判成笔记。 */
const XHS_NOTE_PATH = /^\/(explore|discovery\/item)\/[0-9a-f]{24}\/?$/i;

/**
 * 把「查看笔记」链接的 href(可能是相对路径)或当前页 URL 归一成笔记 URL。
 * 取不到合法笔记 URL 时返回 null,由调用方走失败分支 —— 宁可报"未确认",
 * 也不要返回一个假链接让下游当成发布成功。
 */
export function toNoteUrl(href: string | null, pageUrl: string): string | null {
  for (const candidate of [href, pageUrl]) {
    if (!candidate) continue;
    let u: URL;
    try {
      u = new URL(candidate, "https://www.xiaohongshu.com");
    } catch {
      continue;
    }
    if (!u.hostname.endsWith("xiaohongshu.com")) continue;
    if (!XHS_NOTE_PATH.test(u.pathname)) continue;
    return u.toString();
  }
  return null;
}
