/**
 * 密码规则:至少 8 位,且同时包含字母与数字。
 *
 * 必须与服务端 `apps/site/lib/auth/password.ts` 的 `passwordRuleError` 同规则 ——
 * 那边才是权威校验,这里只是让用户提交前就看到问题。改一边就要改另一边。
 */

export const PASSWORD_PLACEHOLDER = "至少 8 位,含字母和数字";

export function passwordError(password: string): string | null {
  if (password.length < 8) return "密码至少 8 位字符";
  if (!/[a-zA-Z]/.test(password)) return "密码须包含字母";
  if (!/\d/.test(password)) return "密码须包含数字";
  return null;
}
