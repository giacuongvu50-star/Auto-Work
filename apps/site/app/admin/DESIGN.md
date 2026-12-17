---
name: Gravity Administrator Console
description: 已批准的 Admin Next 设计，接入正式管理数据与操作。
colors:
  canvas: '#f1f4fb'
  surface: '#ffffff'
  ink: '#17243b'
  muted: '#5d6b82'
  line: '#e0e7f3'
  accent: '#345bea'
  warning: '#9a5a08'
  danger: '#bf3e43'
typography:
  family: 'GravityAdminSpace, PingFang SC, Microsoft YaHei, sans-serif'
  body: 16px
  heading: 38px
  section: 20px
  table: 15px
---

模式：Operate。管理员先定位告警与待办，再追溯用户、收入、套餐与版本。视觉依据为 `docs/prototypes/gravity-admin-next` 的用户确认版本；最终实现以 `console.css` 和 `components/admin` 为准。

深蓝顶部承载玻璃导航与动态 Gravity 轨道；工作区使用浅蓝白或深蓝表面。数字使用等宽数位，标题、表格与字段标签保持清楚的字号层级。宽屏套餐五列，常规桌面三列，中等宽度两列，窄屏一列；窄屏导航和密集表格各自在自己的区域滚动。

注册曲线采用蓝紫，支付曲线采用青蓝；订阅比例使用蓝、紫、青等区分档位。只改变表达，不改变逐日原始数据、金额单位、统计时间或真实生效权益。空数据、查询失败和全零趋势有独立的真实表达，通知已投递不代表问题已修复。

交互保留原服务端权限校验和所有管理表单，提供悬停、按压、键盘焦点、提交中、成功及错误反馈。回滚明确说明已安装客户端不会自动降级。系统减少动态效果偏好和离屏状态自动暂停装饰，页面没有动态效果开关。

管理员登录页保留 `packages/ambient` 的深色品牌外观，布局修正在 `login.module.css` 内独立限定。页头参与正常布局，展示区域不再强制至少 780px 高；低于 760px 高的窗口收紧表单留白，760px 宽及以下隐藏展示区域，直接呈现登录任务。动态验证码仅在服务器启用 TOTP 时显示并必填，服务端校验规则不变。2026-10-30 已在本地真实页面的 1024×610 和 390×610 视口检查，账号、密码、登录按钮均完整可见；额外内容沿用页面自然滚动，不设置固定高度裁切。
