export function requiresVerification(message?:string): boolean {
  return /验证码|安全验证|短信验证|滑块|人机验证|captcha|security verification/i.test(message ?? '');
}
