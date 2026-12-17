# Gravity Ambient

已获用户批准并接入生产代码的共享外观与动效层。仅深色，无主题或手动暂停控件；系统减少动态偏好自动生效。规范见 [DESIGN.md](DESIGN.md)，组件样本见 [.impeccable/design.json](.impeccable/design.json)。

## 使用

```tsx
import AmbientSurface, { Orbit } from "<relative-path>/packages/ambient/AmbientSurface";

<AmbientSurface>
  <section className="hero">
    <Orbit />
    <div className="hero-copy">页面内容</div>
  </section>
</AmbientSurface>
```

AmbientSurface 导入共享 CSS，在挂载后调用 mountAmbient(root)，卸载时清理监听器、RAF、ResizeObserver、IntersectionObserver、Web Animations 与临时特效层。Orbit 只生成 aria-hidden 装饰画布。CSS 选择器以 .gravity-ambient 限定；字体、keyframes 与 @property 声明仍是 CSS 全局注册。

动效在挂载时绑定已有的 canvas[data-orbit]、.channel-choice、.energy-btn 和 .flow-step。业务处理器由调用方维护；动态新增上述节点需要重新挂载以绑定效果。管理员粒子通过 .admin 祖先识别。桌面宽度在初始化时决定 4400 个粒子，700px 以下为 1900；尺寸随容器变化，但粒子数量不会在窗口跨断点时重建。像素比上限 1.5，绘制以 32ms 间隔节流，隐藏页或离屏跳过绘制。减少动态保持静态画面，RAF 调度仍存在。

## 接入与边界

- 官网 apps/site/components/MarketingHome.tsx 使用配置中的公告、安装包 URL 与版本；有效下载链接正常导航，未配置时显示“安装包准备中”。展示截图仍是示例。渠道卡片仅控制本页选中外观，不连接平台账号。
- 管理员页保留 cookie 会话验证与 POST /api/admin/login；没有邀请开通接口或入口。
- 桌面 AuthShell 承载 Login、Signup、ForgotPassword。登录与注册继续调用 window.gravity.auth.signIn / register，既有校验、错误和提交状态由原表单处理。
- 找回密码仍保留原有 mock：校验邮箱后调用 onSent，不实际发送邮件。这是既有功能限制，本次外观替换没有补齐邮件服务。

## 来源与验证范围

此实现来自用户确认的沉浸式粒子环、流动背景和滚动切换方向。参考站 mineradio.cn 的实际首屏受安全验证阻挡，未获取其画面，不声称复刻。Canvas 为原创数学效果；产品截图和平台图标沿用 apps/site/public/marketing。Space Grotesk 本地字体与 OFL 许可位于 assets/，发布时保留许可。

本次集成已完成官网与桌面构建，并安装本地 Gravity.app；没有执行真实登录测试，没有推送或远程部署。构建通过不代表认证、邮件和安装包下载已完成端到端验证。
