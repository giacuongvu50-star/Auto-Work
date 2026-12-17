import { app, dialog, safeStorage } from "electron";
import { deleteSetting, getSetting, setSetting } from "./storage";

/**
 * BYOK 密钥管理:优先 safeStorage 加密落盘(settings 表);
 * 系统不支持安全加密时拒绝保存。旧 base64 在可加密时升级。
 * 开发期可用环境变量 DEEPSEEK_API_KEY 兜底(不写库)。
 *
 * safeStorage 启动检查(评审 #4 配套):
 * - safeStorage 在某些 Linux 桌面(无 libsecret / kwallet)下不可用
 * - 所有环境拒绝不安全的密钥落盘；Linux basic_text 不视为安全加密。
 * - 打包版或 GRAVITY_REQUIRE_SAFE_STORAGE=1：不可用时退出。
 * - 开发环境可继续使用非持久环境变量。
 */

const KEY_NAME = "deepseek_api_key";
const unavailableKeys = new Set<string>();
export function retryKeyAccess(provider: "deepseek" | "minimax"): KeyStatus {
  const name = provider === "deepseek" ? KEY_NAME : MINIMAX_KEY_NAME;
  unavailableKeys.delete(name);
  if (provider === "deepseek") { getDeepseekKey(); return keyStatus(); }
  getMiniMaxKey(); return minimaxKeyStatus();
}

export interface KeyStatus {
  configured: boolean;
  encrypted: boolean;
  envFallback: boolean;
  accessError?: string;
}

export interface SafeStorageStatus {
  /** Electron safeStorage 在本机是否可用(macOS Keychain / Windows DPAPI / Linux libsecret) */
  available: boolean;
  /** 打包版或显式要求加密时为 true，主进程应 fail-fast */
  required: boolean;
}

/**
 * 检查 safeStorage 是否可用 + 是否为生产模式必需要求。
 * 返回值给 IPC 暴露用,UI 展示 + 主进程启动检查复用。
 */
export function safeStorageStatus(): SafeStorageStatus {
  const required = Boolean(app.isPackaged) || process.env.GRAVITY_REQUIRE_SAFE_STORAGE === "1";
  return {
    available: safeStorage.isEncryptionAvailable() && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend?.() !== "basic_text"),
    required,
  };
}

/**
 * 启动时一次性 fail-fast 检查(主进程 index.ts 调)。
 * - available=true:什么都不做
 * - required=true 且 available=false:dialog 提示 + app.quit()
 * - required=false 且 available=false:console.warn + 继续(开发兼容)
 */
export function assertSafeStorageOrQuit(): boolean {
  const { available, required } = safeStorageStatus();
  if (available) return true;
  if (required) {
    dialog.showErrorBox(
      "Gravity 启动失败:凭据存储不可用",
      [
        "当前系统不支持加密的凭据存储(Electron safeStorage 不可用)。",
        "",
        "可能原因:",
        "  · macOS:Keychain 不可用(罕见)",
        "  · Windows:DPAPI 不可用(罕见)",
        "  · Linux:缺 libsecret-1-0 / gnome-keyring / kwallet5(常见于 headless 容器)",
        "",
        "修复:",
        "  · Linux 桌面:安装 libsecret-1-0 + 重启 GNOME Keyring",
        "  · Linux 服务器:不推荐直接跑桌面客户端,改 mock / API 模式",
        "",
        "正式版本必须使用系统加密凭据存储。",
      ].join("\n"),
    );
    app.quit();
    return false;
  }
  // 非强制模式:warn 但继续(dev / 容器场景)
  console.warn("[gravity] safeStorage 不可用，无法保存 BYOK 密钥。");
  return true;
}

// ---- BYOK Key 的通用读写(用于 DeepSeek 与 MiniMax 两把 key)----
//
// 抽出来是因为「解密失败自愈」那段逻辑很细,复制第二份迟早会漏掉某一条分支。

/** 读一把 Key 的状态。name 是 settings 键名,envVar 是开发期兜底环境变量 */
function keyStatusOf(name: string, envVar: string): KeyStatus {
  const stored = getSetting(name);
  return {
    configured: Boolean(stored) || Boolean(process.env[envVar]),
    encrypted: Boolean(stored?.startsWith("enc:")),
    envFallback: (!stored || unavailableKeys.has(name)) && Boolean(process.env[envVar]),
    ...(stored && (unavailableKeys.has(name) || !safeStorageStatus().available) ? { accessError: "系统暂时无法读取密钥，加密记录已保留。请在原系统用户下恢复凭据访问后重试，或重新填写密钥。" } : {}),
  };
}

/** 落盘一把 Key:只允许系统安全加密落盘 */
function writeKey(name: string, raw: string): void {
  const key = raw.trim();
  if (!key) throw new Error("Key 不能为空");
  if (!safeStorageStatus().available) throw new Error("系统加密凭据存储不可用，无法保存密钥");
  const value = `enc:${safeStorage.encryptString(key).toString("base64")}`;
  setSetting(name, value);
  unavailableKeys.delete(name);
}

/**
 * 读一把 Key:环境变量兜底 → `enc:` 解密 → 旧 `plain:` 必须先升级为加密才能使用。
 *
 * **解密失败绝不能抛**:调用方里 `workbenchState()`(ipc.ts)没有兜底,一抛就把
 * workbench:reset / workbench:state 这些 IPC 整个打回 —— 界面表现为「点什么都没
 * 反应」,而且看不出跟 API Key 有关(2026-09-17 实机就是这个症状)。
 * 触发场景:换运行环境(dev 的 Electron ↔ 打包版 Gravity,safeStorage 的钥匙串
 * 条目不同)或钥匙串被重置,旧密文解不开。
 * 解密失败保留密文，直到用户重试、替换或明确清除。
 *
 * `label` 只用于日志 —— 两把 key 都得能看懂是哪一把坏了。
 */
function readKey(name: string, envVar: string, label: string): string | null {
  const stored = getSetting(name);
  if (!stored) return process.env[envVar] ?? null;
  if (stored.startsWith("enc:")) {
    if (unavailableKeys.has(name)) return process.env[envVar] ?? null;
    if (!safeStorageStatus().available) return process.env[envVar] ?? null;
    try {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), "base64"));
    } catch (err) {
      unavailableKeys.add(name);
      console.warn(`[gravity] ${label} 暂时无法解密，加密记录已保留，可在设置中重试读取。`);
      return process.env[envVar] ?? null;
    }
  }
  if (stored.startsWith("plain:")) {
    if (!safeStorageStatus().available) return null;
    const key = Buffer.from(stored.slice(6), "base64").toString("utf8");
    try { writeKey(name, key); return key; } catch { return null; }
  }
  return null;
}

const DEEPSEEK_ENV = "DEEPSEEK_API_KEY";

export function keyStatus(): KeyStatus {
  return keyStatusOf(KEY_NAME, DEEPSEEK_ENV);
}

export function setDeepseekKey(raw: string): KeyStatus {
  writeKey(KEY_NAME, raw);
  return keyStatus();
}

export function getDeepseekKey(): string | null {
  return readKey(KEY_NAME, DEEPSEEK_ENV, "DeepSeek Key");
}

export function clearDeepseekKey(): KeyStatus {
  deleteSetting(KEY_NAME);
  unavailableKeys.delete(KEY_NAME);
  return keyStatus();
}

// ---- MiniMax(海螺)BYOK:图片生成用 ----
//
// 与 DeepSeek 分开存:两把 key 来自不同的服务商,轮换 / 撤销互不影响。

const MINIMAX_KEY_NAME = "minimax_api_key";
const MINIMAX_ENV = "MINIMAX_API_KEY";

export function minimaxKeyStatus(): KeyStatus {
  return keyStatusOf(MINIMAX_KEY_NAME, MINIMAX_ENV);
}

export function setMiniMaxKey(raw: string): KeyStatus {
  writeKey(MINIMAX_KEY_NAME, raw);
  return minimaxKeyStatus();
}

export function getMiniMaxKey(): string | null {
  return readKey(MINIMAX_KEY_NAME, MINIMAX_ENV, "MiniMax Key");
}

export function clearMiniMaxKey(): KeyStatus {
  deleteSetting(MINIMAX_KEY_NAME);
  unavailableKeys.delete(MINIMAX_KEY_NAME);
  return minimaxKeyStatus();
}

// Hotlist credentials stay encrypted in the main process; never returned to renderer.
export function setCreativeHotCredentials(provider:'douyin'|'wellbyte',value:{clientKey?:string;secret:string}):void {
  if(!['douyin','wellbyte'].includes(provider)||typeof value?.secret!=='string'||!value.secret.trim()||value.secret.length>4096)throw Error('请填写有效的数据服务凭据');
  if(provider==='douyin'&&(typeof value.clientKey!=='string'||!value.clientKey.trim()||value.clientKey.length>200))throw Error('请填写抖音应用 Client Key');
  writeKey('creative_hot_'+provider,JSON.stringify({clientKey:provider==='douyin'?value.clientKey!.trim():undefined,secret:value.secret.trim()}));
}
export function getCreativeHotCredentials(provider:'douyin'|'wellbyte'):{clientKey?:string;secret:string}|null {
  const value=readKey('creative_hot_'+provider,provider==='douyin'?'GRAVITY_DOUYIN_HOT_CREDENTIALS':'GRAVITY_WELLBYTE_HOT_CREDENTIALS','榜单服务凭据');
  if(!value)return null;try{const v=JSON.parse(value);return typeof v.secret==='string'&&v.secret? v:null;}catch{return null;}
}
export function clearCreativeHotCredentials(provider:'douyin'|'wellbyte'):void {
  if(!['douyin','wellbyte'].includes(provider))throw Error('不支持的数据服务');deleteSetting('creative_hot_'+provider);unavailableKeys.delete('creative_hot_'+provider);
}
