/** 邮箱格式校验(M1 mock 会话):必须是「名称@域名.后缀」,单个 @ 不再放行 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(email.trim());
}

/** 邮箱校验状态:空 → 中性;非空但无效 → 错误;有效 → 成功。空串视为中性避免初始红框 */
export type EmailState = "empty" | "invalid" | "valid";

export function emailState(email: string): EmailState {
  const trimmed = email.trim();
  if (trimmed.length === 0) return "empty";
  return isValidEmail(trimmed) ? "valid" : "invalid";
}
