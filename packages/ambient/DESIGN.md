---
name: Gravity Ambient
description: 官网与认证入口共享的深色粒子轨道视觉系统
colors:
  dark-bg: "#08090c"
  dark-surface: "#121219"
  dark-ink: "#f4f3f9"
  dark-muted: "#afb0be"
  dark-line: "#2b2936"
  dark-accent: "#c8b7ff"
  dark-soft: "#191725"
typography:
  display:
    fontFamily: "Space, sans-serif"
    fontSize: "clamp(84px, 11vw, 156px)"
    fontWeight: 450
    lineHeight: 1.1
    letterSpacing: "-.035em"
  headline:
    fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "46px"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "-.035em"
  body:
    fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "15px"
    lineHeight: 1.7
  label:
    fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "13px"
rounded:
  tag: "4px"
  control: "7px"
  showcase: "14px"
spacing:
  compact: "8px"
  inline: "12px"
  control: "16px"
  section-gap: "40px"
components:
  button-primary:
    backgroundColor: "{colors.dark-ink}"
    textColor: "{colors.dark-bg}"
    rounded: "{rounded.control}"
    padding: "12px 23px"
  button-primary-hover:
    backgroundColor: "{colors.dark-accent}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.control}"
    padding: "12px 23px"
  button-energy:
    backgroundColor: "#21162f"
    textColor: "#f5eaff"
    rounded: "{rounded.control}"
    padding: "12px 23px"
  button-energy-admin:
    backgroundColor: "#142832"
    textColor: "#e6f5ff"
    rounded: "{rounded.control}"
    padding: "12px 23px"
  input:
    backgroundColor: "#131219"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "51px"
  tag:
    backgroundColor: "transparent"
    textColor: "#bfb3ce"
    rounded: "{rounded.tag}"
    padding: "5px 10px"
  showcase:
    backgroundColor: "{colors.dark-surface}"
    rounded: "{rounded.showcase}"
---

# Design System: Gravity Ambient

## Overview

**Creative North Star: "想法的轨道"**

此文档记录已获用户批准并接入官网、管理员登录和桌面客户端认证入口的共享视觉系统。实现来源为本目录 ambient.css、effects.ts 与 AmbientSurface.tsx；业务内容和认证逻辑由使用方持有。

仅深色的画布承托紫灰粒子环、五层流光与大字标题；管理员艺术区域使用蓝青粒子。主行动采用发光环边、指针光晕与点击粒子，表单保持稳定的阅读区域。没有主题或手动暂停控件，自动响应系统减少动态偏好。mineradio.cn 的实际首屏因安全验证未获取，本实现依据用户确认的动效方向原创，不声称复刻。

**Key Characteristics:**

- 紫灰粒子环与低速背景流动
- 中英文标题层次与宽松留白
- 仅深色、细线边界、轻圆角
- 自动响应系统减少动态偏好，无手动暂停控件

## Colors

### Primary

紫灰强调色用于轨道文字、选中提示和焦点。正式主行动采用深紫能量按钮（#21162f / #f5eaff），管理员变体使用蓝黑底与冰蓝文字（#142832 / #e6f5ff）。普通按钮保留正文色反转作为基础样式，正式调用方优先使用能量变体。

### Neutral

背景、表面、正文、次要文字、细线和柔和底色均采用深色角色。管理员艺术区使用偏蓝黑背景（#090d12）和蓝青粒子。产品展示复用深色示例截图。此版不存在浅色主题或主题切换入口。

## Typography

Space 是本地 Space Grotesk 字体的 CSS 别名，用于英文品牌、大字和流程单词；中文采用系统字体栈。官网品牌标题使用 display；常规章节标题使用 headline；表单标题为（30px / 500），辅助说明为（14px）。窄屏标题和大字缩小，不以裁切维持桌面尺度。

## Layout

官网内容容器最大（1340px），左右内边距（40px）；章节主要使用上下（128px / 110px）留白。流程采用等宽两列、间距（100px），左栏粘性定位（top: 100px）。入口页面采用（1.1fr / 1fr）双栏，表单最大宽（410px）。

在（1000px）以下收紧间距；（700px）以下流程与入口变为单列，隐藏装饰轨道标签和桌面导航，入口艺术区高（320px）。官网移动首屏高（780px），至少（90svh）；（1800px）以上品牌字为（170px），表单仍最大（410px）。官网、管理员登录与桌面认证各自保留真实路由和页面状态；没有预览切换条或管理员邀请入口。

## Elevation & Depth

内容层级主要来自背景色差、细线与粒子透明度，无常规卡片投影。背景使用轻微移动的径向雾光、椭圆粒子环、五层弧形流光和上下渐隐遮罩；能量按钮、渠道悬停卡片和输入焦点使用局部光影。前景文字与表单始终在装饰层上方。

## Shapes

控件沿用 control 轻圆角，标签使用 tag 小圆角，产品截图与渠道卡片使用 showcase 圆角（截图移动端为 8px）。图标采用（1.5px）线宽。结构边界为（1px）细线。

## Components

- **Buttons:** 普通按钮为能量变体的基础。能量按钮有（4s）环边旋转，悬停或焦点时加快至（1.8s），跟随指针轻移并显示径向光。点击产生（700ms）扩散环和 15 个粒子（450–900ms）；禁用时不触发 JS 能量特效。减少动态时关闭环边动画、位移与点击粒子。业务提交不在效果层实现。
- **Inputs:** 单行高（51px），深紫黑底与细线边界；悬停加亮边框，聚焦使用紫色边框与（3px）低透明光环，管理员改为蓝灰。密码显隐按钮嵌入右侧。其他可聚焦控件沿用（2px）强调色轮廓与（5px）偏移。校验、待提交和错误信息由真实表单负责；管理员登录与桌面表单保留各自的业务实现。
- **Navigation:** 登录/注册采用下划线激活状态；官网导航使用次要文字，悬停转正文色并展开下划线。产品展示标签以表面填色和细线标记选中。
- **Channel choices:** 四个平台按钮使用 aria-pressed 标记当前选择，三维倾斜、图标视差与光晕跟随指针；触摸输入和减少动态时不跟踪指针。选择只由调用方的 React 状态控制，不执行平台连接。
- **Tags and showcase:** 流程标签为透明底与紫灰细边框；截图容器含细线标题栏和示例标识，不以真实账号或指标暗示接入。
- **Ambient orbit:** Canvas 粒子环缓慢旋转、微幅形变，叠加五层弧形流光与轻移雾光；指针以（.035）插值平滑偏移。移动（1900）与桌面（4400）粒子，像素比上限（1.5）。离屏和页面隐藏时跳过绘制。无暂停按钮；系统减少动态偏好自动停止时间推进和指针更新，CSS 关闭过渡、动画与平滑滚动。
- **Scroll narrative:** 流程段落进入视口时透明度从（.58）变为（1），过渡（.5s）；英文流程词以（650ms）从模糊（4px）、下移（14px）进入清晰位置，缓动为 cubic-bezier(.16,1,.3,1)。减少动态时仅更新文字。向下提示以（2.8s）轻移循环，减少动态时关闭。没有滚动劫持。

## Do's and Don'ts

### Do:

- Do 将共享外观放在 .gravity-ambient 作用域内，业务数据、提交、下载和路由由调用方处理。
- Do 保留系统减少动态支持、可见焦点、表单校验和真实提交状态。
- Do 在卸载时执行 mountAmbient 返回的清理函数，取消动画、监听器和观察器。

### Don’t:

- Don’t 将示例产品截图描述为当前账号实时数据。
- Don’t 加入未实现的管理员邀请或开通入口。
- Don’t 将现有找回密码模拟反馈描述为已发送真实邮件。
