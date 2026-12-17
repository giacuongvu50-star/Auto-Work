import { invalidateSessionWork } from './sessionWork';
import { bindChatMirror, closeChatMirror } from "./chat/memory/chatMirror";
import { safeStorage } from "electron";
import { purgeExpiredAssets } from "./repo";
import { api, apiV1, ApiError, apiMode, apiBaseUrl, setApiToken } from "./apiClient";
import { runMigrationIfNeeded } from "./migrateLocalData";
import { deleteSetting, getSetting, setSetting } from "./storage";

/**
 * 会话双模式(技术方案 §3.10):
 * - 配置 GRAVITY_API_URL → 真实账号:register / login / logout / session 走服务端 API,
 *   令牌经 safeStorage 加密存 settings(登录态,非数据库凭据);
 * - 未配置 → 本地 mock(M1 dogfooding / 开发):写 auth_email 标记,与旧行为一致。
 * 生产(打包客户端)必须配置 GRAVITY_API_URL。
 */

const SESSION_KEY = "auth_email";
const TOKEN_KEY = "auth_token";
const TOKEN_SCOPE_KEY = "auth_token_base_url";

export interface AuthSession {
  email: string | null;
}

// 邮箱格式与服务端 lib/auth/password.ts、渲染层 emailRule 保持一致
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readToken(): string | null {
  const stored = getSetting(TOKEN_KEY);
  if (!stored) return null;
  if (getSetting(TOKEN_SCOPE_KEY) !== apiBaseUrl()) {
    clearToken(); setApiToken(null); return null;
  }
  try {
    if (stored.startsWith("enc:")) {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), "base64"));
    }
    if (stored.startsWith("plain:")) {
      // 历史遗留的可逆存储(issue #36 之前的版本):读出后立刻清除,不再续用
      clearToken(); setApiToken(null); return null;
    }
  } catch (err) {
    // 钥匙串被重置/轮换等场景解密会抛错:自愈清除坏令牌,回欢迎页重新登录(审查 #34)
    console.error("[gravity] 令牌解密失败,已清除本地令牌:", err);
    try {
      clearToken();
    } catch {
      // 清除失败也无妨,返回值仍按无令牌处理
    }
    // 与 :78 的 401 分支对称:同时清掉 apiClient 的内存 token,
    // 避免坏令牌留在内存里被后续后台请求(例如迁移检测、状态轮询)误用。
    setApiToken(null);
    return null;
  }
  return null;
}

function writeToken(token: string): void {
  if (!safeStorage.isEncryptionAvailable() ||
      (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) {
    // 不落盘可逆存储(issue #36):这是 30 天有效期的全账号 bearer token,
    // base64 只是编码不是加密,任何能读 gravity.db 的进程/备份都能还原。
    // 系统钥匙串不可用时改为仅内存持有 —— 代价是重启需重新登录,可接受。
    console.warn("[gravity] 系统加密不可用,令牌仅保存在内存中,重启后需重新登录");
    return;
  }
  setSetting(TOKEN_KEY, `enc:${safeStorage.encryptString(token).toString("base64")}`);
  setSetting(TOKEN_SCOPE_KEY, apiBaseUrl() ?? "");
}

function clearToken(): void {
  invalidateSessionWork();
  deleteSetting("active_profile_id");
  closeChatMirror();
  deleteSetting(TOKEN_KEY);
  deleteSetting(TOKEN_SCOPE_KEY);
}

/** Clear local identity when the configured service changes. No request is sent. */
export function forgetLocalAuthSession(): void {
  clearToken(); setApiToken(null); deleteSetting(SESSION_KEY);
}

function writeMockSession(email: string): AuthSession {
  setSetting(SESSION_KEY, email);
  return { email };
}

/** 启动时恢复会话:API 模式校验令牌(401 清令牌回欢迎页,网络错误抛出交给 UI 重试);mock 读本地标记 */
export async function resolveSession(): Promise<AuthSession> {
  if (!apiMode()) {
    return { email: getSetting(SESSION_KEY) };
  }
  const token = readToken();
  if (!token) return { email: null };
  // 令牌**先入内存**,再拿它去探服务端(2026-09-18 修复 b)。
  //
  // 原先只在探针成功后才 setApiToken:服务端没起或网络不通时探针抛错,令牌就永远进不了
  // 内存 —— 「有令牌」被当成了「这次验证过令牌」。受害者不是界面(界面本来就该给重试入口),
  // 而是**不经过这次探针的后台任务**:scheduler 里 currentProvider() 判定「未登录服务端」→
  // 走自有 Key(BYOK)→ 绕过平台计量与计费,与 Owner 定的「已登录走平台代理」相悖;
  // 而且服务端恢复后也不会自愈,除非用户手动重新登录一次。
  //
  // 安全性不打折:令牌本来就在盘上(上次登录成功时服务端发的),位置只是提前到内存;
  // 真失效了,后续请求会拿到 401,下面那条分支照旧把它清掉。探针失败仍原样抛出,
  // UI 的「重试」入口与文案不变。
  //
  // 连带影响:apiAuthenticated()(采集链路的门禁)从此在「探针没接通」时也判为已登录,
  // 那几处会从「请先登录 Gravity 服务端」变成真正去请求、然后报「无法连接服务端」——
  // 后者才是当时的事实。
  setApiToken(token);
  const contextKey = apiV1.getContextKey();
  try {
    const { user } = await api.session(token);
    if (contextKey !== apiV1.getContextKey()) throw new Error("登录会话已变化，请重试");
    bindChatMirror(user.id);
    // 【过渡期】迁移检测异步触发,不阻塞只读会话探针(审查 #35);弹窗出现与否由 migrateLocalData 内部标志决定
    void runMigrationIfNeeded(user.id);
    return { email: user.email };
  } catch (err) {
    if (contextKey !== apiV1.getContextKey()) throw err;
    if (err instanceof ApiError && err.status === 401) {
      clearToken();
      setApiToken(null);
      return { email: null };
    }
    throw err;
  }
}

export async function register(email: string, password: string): Promise<AuthSession> {
  const trimmed = email.trim();
  // EMAIL_RE 与渲染层 emailRule 一致:必须是「名称@域名.后缀」,单个 @ 或空串一律拒绝
  if (!EMAIL_RE.test(trimmed)) throw new Error("邮箱格式不正确");
  if (apiMode()) {
    const contextKey = apiV1.getContextKey();
    const { token, user } = await api.register(trimmed, password);
    if (contextKey !== apiV1.getContextKey()) throw new Error("登录会话或服务地址已变化，请重试");
    writeToken(token);
    setApiToken(token);
    bindChatMirror(user.id);
    deleteSetting(SESSION_KEY);
    void runMigrationIfNeeded(user.id); // 【过渡期】登录后异步检测,不阻塞表单
    // 回收站清理必须等令牌注入后才能跑(issue #83):启动时那次在 API 模式下
    // 必然 401 被吞掉,所以真正生效的是这一次。
    void purgeExpiredAssets().catch((err) => {
      console.error("[gravity] 登录后清理回收站失败:", err);
    });
    return { email: user.email };
  }
  return writeMockSession(trimmed);
}

export async function signIn(email: string, password: string): Promise<AuthSession> {
  const trimmed = email.trim();
  if (!EMAIL_RE.test(trimmed)) throw new Error("邮箱格式不正确");
  if (apiMode()) {
    const contextKey = apiV1.getContextKey();
    const { token, user } = await api.login(trimmed, password);
    if (contextKey !== apiV1.getContextKey()) throw new Error("登录会话或服务地址已变化，请重试");
    writeToken(token);
    setApiToken(token);
    bindChatMirror(user.id);
    deleteSetting(SESSION_KEY);
    void runMigrationIfNeeded(user.id); // 【过渡期】登录后异步检测,不阻塞表单
    // 回收站清理必须等令牌注入后才能跑(issue #83):启动时那次在 API 模式下
    // 必然 401 被吞掉,所以真正生效的是这一次。
    void purgeExpiredAssets().catch((err) => {
      console.error("[gravity] 登录后清理回收站失败:", err);
    });
    return { email: user.email };
  }
  return writeMockSession(trimmed);
}

export async function signOut(): Promise<AuthSession> {
  const token = apiMode() ? readToken() : null;
  // 先本地撤销，避免等待远端登出时旧请求重新绑定镜像；响应回来也不清新登录态。
  clearToken();
  setApiToken(null);
  deleteSetting(SESSION_KEY);
  if (token) {
    try { await api.logout(token); }
    catch { /* 远端不可达时本地仍已登出。 */ }
  }
  return { email: null };
}


export async function requestPasswordReset(email:string):Promise<void> {
  if(typeof email!=="string" || !EMAIL_RE.test(email.trim()) || email.trim().length>254)throw new Error("请输入有效的邮箱地址");
  if(!apiMode())throw new Error("本地模式不提供密码找回，请先连接账号服务");
  await api.requestPasswordReset(email.trim().toLowerCase());
}
