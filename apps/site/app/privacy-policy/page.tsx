/**
 * 隐私政策 + 服务条款 + EULA 暂存页(PR #280 docs/13 法务三件套初稿配套)。
 *
 * 当前状态:owner 走律师过稿前的占位页。
 * - 不会出现在主 nav(避免误导用户点击)
 * - 直接打开是「法律文档正在走律师过稿」说明 + 反馈入口
 * - 律师过稿后,从 /docs/13-privacy-policy.md 同步正式版内容到这里,加 SEO 元信息
 *
 * 为什么不从主页 nav 移除链接:
 * - /changelog 顶部 nav 引用 /privacy-policy(产品透明度需要稳定入口)
 * - 移除链接会让维护代码到处散落,不如保留一个清晰说明页
 */

export const metadata = {
  title: "隐私政策 · 引力场 Gravity",
  description: "法律三件套(隐私政策 / 服务条款 / EULA)正在走律师过稿,本页面提供草案查阅入口。",
};

export const dynamic = "force-static";

export default function PrivacyPolicyPage() {
  return (
    <div className="gravity-final-site">
      <header className="gravity-final-nav">
        <a className="gravity-final-brand" href="/"><span>◇</span> Gravity</a>
        <nav aria-label="官网导航">
          <a href="/">首页</a>
          <a href="/download">下载</a>
          <a href="/tutorial">使用教程</a>
          <a href="/changelog">更新日志</a>
          <a href="/privacy-policy">隐私政策</a>
        </nav>
      </header>

      <main style={{ width: "min(720px, calc(100% - 56px))", margin: "60px auto 80px" }}>
        <span className="gravity-eyebrow">LEGAL · DRAFT</span>
        <h1 style={{ fontSize: 36, margin: "16px 0 12px", letterSpacing: "-0.03em" }}>法律三件套 · 过稿中</h1>
        <p style={{ color: "var(--ge-muted)", lineHeight: 1.7, marginBottom: 24 }}>
          我们的隐私政策、服务条款与最终用户许可协议(EULA)正在走律师过稿。
          三份文件草案以 Markdown 形式存放在{" "}
          <a
            href="https://github.com/giacuongvu50-star/Auto-Work/blob/main/docs/13-privacy-policy.md"
            target="_blank"
            rel="noreferrer"
            style={{ color: "var(--ge-lime)" }}
          >
            docs/13-privacy-policy.md
          </a>
          ,过稿后会在本页发布正式版本。
        </p>

        <div style={{ padding: "20px 24px", border: "1px solid rgba(124,58,237,.25)", borderRadius: 14, background: "rgba(124,58,237,.07)" }}>
          <div style={{ fontWeight: 750, marginBottom: 8, color: "var(--ge-text)" }}>草案覆盖范围</div>
          <ul style={{ margin: 0, paddingLeft: 18, color: "var(--ge-muted)", fontSize: 13, lineHeight: 1.8 }}>
            <li>隐私政策 — 数据收集范围 / 第三方共享 / 用户权利 / 数据生命周期</li>
            <li>服务条款 — 使用规则 / 自动化操作边界 / 内容归属 / 免责声明</li>
            <li>最终用户许可协议(EULA)— 桌面客户端许可范围 / 不得反向工程 / 责任限制</li>
          </ul>
        </div>

        <h2 style={{ fontSize: 20, margin: "32px 0 12px" }}>当前数据服务范围</h2>
        <ul style={{ paddingLeft: 18, color: "var(--ge-text)", lineHeight: 1.8, fontSize: 14 }}>
          <li>发布和采集前请核对授权范围及对应平台规则。</li>
          <li>Chromium persistent context 存储的是 session cookie 而非账号密码</li>
          <li>模型调用会向所选服务商发送完成任务所需的内容；数据处理规则需以对应服务商及账号配置为准。</li>
          <li>设置 → 个人资料 → 数据与账号：可导出云端业务数据；本地素材文件、系统保存的凭据与账单不在导出文件中。</li>
          <li>人工注销申请可在处理前撤回。申请本身不会删除账号；工作人员需先核对云端数据、计费记录、本地素材和备份的处理范围，不承诺尚未实施的自动删除期限。</li>
        </ul>

        <p style={{ marginTop: 24, color: "var(--ge-muted)", fontSize: 13, lineHeight: 1.7 }}>
          如对法律文档有意见,可在 Settings → 反馈 联系 owner,
          或发邮件到 <a href="mailto:legal@gravitycn.com" style={{ color: "var(--ge-lime)" }}>legal@gravitycn.com</a>。
        </p>
      </main>

      <footer className="gravity-final-footer">
        <span>◇ Gravity</span>
        <p>© 2026 引力场 Gravity</p>
        <span>草案 v0.1 · 2026-09-10</span>
      </footer>
    </div>
  );
}
