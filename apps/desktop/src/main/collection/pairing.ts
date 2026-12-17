import { randomBytes } from "node:crypto";
import { safeStorage } from "electron";
import { deleteSetting, getSetting, setSetting } from "../storage";

const KEY = "collector_pairing_v1";

/** 连接配置复用本机 settings；业务数据仍由服务端保存。 */
export function loadCollectorPairing(): { code: string; persistent: boolean } {
  const fresh = () => randomBytes(24).toString("hex");
  if (!safeStorage.isEncryptionAvailable()) return { code: fresh(), persistent: false };
  try {
    const stored = getSetting(KEY);
    if (stored) {
      try {
        const code = safeStorage.decryptString(Buffer.from(stored, "base64"));
        if (/^[a-f0-9]{48}$/.test(code)) return { code, persistent: true };
      } catch {
        // 更新后钥匙串暂时不可读不能当作“换电脑”，不可覆盖已授权的长期凭据。
        return { code: fresh(), persistent: false };
      }
      return { code: fresh(), persistent: false };
    }
    const code = fresh();
    setSetting(KEY, safeStorage.encryptString(code).toString("base64"));
    return { code, persistent: true };
  } catch {
    return { code: fresh(), persistent: false };
  }
}

/**
 * 忘记这台浏览器：删除长期凭据并生成新配对码。
 *
 * 只清本机设置；插件里保存的旧配对码会在下一次握手时被拒绝，用户需要重新填写
 * 新码。安全存储不可用时仍返回一次性码，不假装能长期记住。
 */
export function forgetCollectorPairing(): { code: string; persistent: boolean } {
  try {
    deleteSetting(KEY);
  } catch {
    // 删不掉旧凭据时至少不要把它再发出去：本次给一次性新码，并明确不持久。
    return { code: randomBytes(24).toString("hex"), persistent: false };
  }
  return loadCollectorPairing();
}
