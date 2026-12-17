import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // Electron 通过 HTTP 调用 API，不会像网页一样持续发送路由活跃心跳。
  // 默认短期淘汰让档案切换不断重新编译；本地开发保留已访问路由 30 分钟。
  onDemandEntries: { maxInactiveAge: 30 * 60 * 1000, pagesBufferLength: 16 },
  /**
   * pdfkit 是纯 Node 库(发票 PDF 生成,lib/billing/pdf.ts),只在 route handler
   * 里服务端执行。它依赖的 fontkit@1.x ESM 产物按旧命名从 @swc/helpers 导入
   * applyDecoratedDescriptor,而 @swc/helpers@0.5.23 已改名为
   * _apply_decorated_descriptor —— Turbopack 静态解析到这个不存在的导出会直接
   * 失败(PR-A8 引入,因当时 CI 停摆未被发现)。
   * 声明为 external 后不进打包、运行时从 node_modules require,绕开该解析。
   */
  serverExternalPackages: ["pdfkit"],

  /**
   * 迁移 SQL 是运行时按路径读取的(lib/db/migrate.ts 与 lib/db/tenantDb.ts 都从
   * process.cwd()/db/migrations 读),而 Next 只会 trace 被 import 的文件 ——
   * 不显式声明的话,standalone / 仅发布 .next 的部署方式下这些文件不存在,
   * instrumentation 启动迁移会 ENOENT 并让整个服务起不来(issue #38)。
   */
  outputFileTracingIncludes: {
    "/**": ["./db/migrations/**/*.sql", "../../skills/gravity-video-edit/SKILL.md", "../../scripts/production-edit.py"],
  },

  /**
   * 评审 #P0 CSP headers(防 XSS):
   * - 默认 policy 严:script-src self + inline-style 允许(React SSR 需要),其他源禁
   * - connect-src / img-src / script-src / style-src / frame-src 等最小集
   * - xhs creator / 红书图床 等图片域名走 img-src(平台 UI 经常嵌图)
   * - object-src 'none' 防 <object>/<embed> 风险
   * - 注意:NEXT_PUBLIC_REFERENCE_VIDEO_HTTP_ALLOWED 这个 env flag 留个口子
   *   (Phase 3 thumbnail 下载需要外网 fetch 时,owner 在生产打开该 flag)
   *
   * 部署后用 curl -I <domain> 验证 CSP header 出现。报错信息详细(说明哪些
   * directive 被拦),便于后续放宽。
   */
  async headers() {
    // dev 模式 React 需要 eval() 重建调用栈/热更新(生产模式绝不使用 eval),
    // 而 CSP 不放 unsafe-eval 时控制台会刷 "eval() is not supported in this environment"。
    // 只在这里放开:生产环境(NODE_ENV=production)策略保持收紧。
    // /admin 文档由 proxy.ts 覆盖为 nonce 策略；灰度模式在此基线上额外发送 report-only。
    const isDev = process.env.NODE_ENV !== "production";
    const csp = [
      `default-src 'self'`,
      `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`, // React SSR hydration 需要 unsafe-inline,其他源禁
      `style-src 'self' 'unsafe-inline'`,
      `img-src 'self' data: https://*.xhscdn.com https://*.xiaohongshu.com`,
      `connect-src 'self'${process.env.NEXT_PUBLIC_REFERENCE_VIDEO_HTTP_ALLOWED === "1" ? " https:" : ""}`,
      `frame-src 'self'`,
      `font-src 'self' data:`,
      `object-src 'none'`,
      `base-uri 'self'`,
      `form-action 'self'`,
      `frame-ancestors 'none'`,
    ].join("; ");
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
