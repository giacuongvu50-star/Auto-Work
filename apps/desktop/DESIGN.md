---
name: Gravity Desktop
description: 已确认 Creator Studio 预览的正式客户端迁移
colors:
  background: "#f2f2f6"
  foreground: "#30283b"
  card: "#ffffff"
  card-foreground: "#30283b"
  card-soft: "#f4eff8"
  panel: "#eee8f3"
  popover: "#fffdfF"
  popover-foreground: "#30283e"
  primary: "#7452ec"
  primary-hover: "#6140ce"
  primary-foreground: "#fff"
  primary-soft: "#eee4f7"
  primary-soft-2: "#f6f1fa"
  primary-border: "#d8c7e8"
  secondary: "#eee8f3"
  secondary-foreground: "#40334e"
  muted: "#eee8f3"
  muted-foreground: "#786887"
  accent: "#eee4f7"
  accent-foreground: "#7047a5"
  border: "#e1dfeb"
  input: "#d7cae2"
  ring: "#ab83d75c"
  background-dark: "#171622"
  foreground-dark: "#f0e8f8"
  card-dark: "#252132"
  card-foreground-dark: "#f0e8f8"
  card-soft-dark: "#2e273d"
  panel-dark: "#30273d"
  popover-dark: "#30273d"
  popover-foreground-dark: "#f0e8f8"
  primary-dark: "#a87ee6"
  primary-hover-dark: "#bd96ef"
  primary-foreground-dark: "#1f142c"
  primary-soft-dark: "#3c2c4d"
  primary-soft-2-dark: "#30253d"
  primary-border-dark: "#604575"
  secondary-dark: "#352b43"
  secondary-foreground-dark: "#e7d9f2"
  muted-dark: "#30273d"
  muted-foreground-dark: "#b7a4c9"
  accent-dark: "#40304f"
  accent-foreground-dark: "#d5b4f5"
  border-dark: "#453653"
  input-dark: "#59456b"
  ring-dark: "#b78ae860"
  warning-bg-dark: "#403724"
  warning-border-dark: "#6f6038"
  warning-text-dark: "#f0d58f"
  text-secondary: "#6d5d7b"
  text-caption: "#786887"
  text-link: "#785293"
  text-secondary-dark: "#c8b9d8"
  text-caption-dark: "#b7a4c9"
  text-link-dark: "#d1afea"
  sidebar: "#202036"
typography:
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Segoe UI\", Roboto, sans-serif"
    fontSize: "31px"
    fontWeight: 800
    letterSpacing: "-.035em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Segoe UI\", Roboto, sans-serif"
    fontSize: "15px"
    letterSpacing: "-.005em"
  editor:
    fontSize: "16px"
    lineHeight: 2
  navigation:
    fontSize: "15px"
    lineHeight: 1.5
  card-title:
    fontSize: "19px"
rounded:
  control: "10px"
  document: "12px"
  tile: "14px"
  card: "16px"
  section: "18px"
  hero: "20px"
spacing:
  control-gap: "8px"
  compact-gap: "12px"
  item-gap: "16px"
  section-gap: "20px"
  column-gap: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.control}"
    padding: "0.5rem 1rem"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-outline:
    backgroundColor: "{colors.card-soft}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.control}"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.card}"
---
# Design System: Gravity Desktop

## Overview

**Creative North Star: "已确认的 Gravity Creator Studio"**

视觉权威为用户后来确认的 `../../docs/prototypes/gravity-new` 整套页面：布局、内容组织、配色与风格共同约束迁移。正式客户端保留缺失的原有功能，并将它们放入该风格对应的任务区域；不能以旧页面换色替代整页迁移。

本文件是当前生产源码的提取记录，不提出新视觉方向。来源为 `src/renderer/src/studio.css` 的最终覆盖、`globals.css` 和通用按钮组件；没有本轮浏览器计算样式或实机截图证据。原型目录中的历史说明保留，最新用户合并原则优先。

**Key Characteristics:**

- 深色分组导航、紫色主操作与明暗主题。
- 正文纸面、作品预览、辅助信息分别组织。
- 按任务采用编辑双栏、审核三栏、分类侧栏、页签、画廊和报告纸面。

## Colors

主操作采用紫色；画布、表面、辅助区域和文字通过语义变量分层。frontmatter 无后缀项为亮色，`-dark` 项为 `data-theme="dark"` 覆盖值，侧栏保持深色。深色模式还覆盖指标和语义状态色。

### Primary

`primary` 用于主操作与选中页签；`primary-hover` 用于悬停；`primary-soft`、`primary-border` 与 `accent-foreground` 用于辅助选中状态。

### Neutral

`background` 为主画布，`card` 为工作表面，`panel` 为辅助区域，`border` 与 `input` 分别用于容器和表单。`foreground`、`text-secondary`、`text-caption` 与 `text-link` 区分正文、说明与链接。四色指标是统计组件局部样式，不推广为全局品牌主色。

## Typography

使用系统中文无衬线字体栈，正文及标题沿用同一字体。frontmatter 记录当前代码中的字号；根字号为 17px，正文由旧版 14px 增至 15px，rem 控件随根字号放大。编辑正文固定为 16px，表头 13px，表格单元格 14px；固定 px 规则不会因根字号自动增长。用户“整体加一号”的要求仍需逐页视觉核对，不能宣称根字号调整覆盖了所有文字。

## Layout

主区无最大宽度上限，常规页面内边距为 24px 28px 32px。导航宽 264px，1100px 以下为 230px。顶栏高度声明 58px，最终最小高度为 60px。

宽屏编辑区等高，编辑、预览和资料分别滚动；审核采用列表、作品正文、检查三栏。1279px 及以下编辑与审核转为纵向排列。1550px 及以下审核正文的媒体与文本转为单列。聊天沿用正文和上下文双栏。

设置使用 260px 分类栏加剩余工作面，1100px 以下分类栏收至 220px，760px 以下改为单列。周报使用无独立卡片包裹的目录与历史选择栏（185px）加报告纸面，间距 24px；1100px 以下目录收至 160px，760px 以下改为单列并取消目录粘附。数据中心作品表现按四项指标、趋势与渠道来源双列、重点作品与数据来源双列、作品明细表依次组织；1100px 以下指标转为两列，其余双列区域转为单列。账号采用实际账号侧栏与作品区；自动发布为步骤条与两列工作面。策略嵌入高度 620px 的真实任务看板。素材画廊自动填充最小 290px 单元；用量网格自动适配最小 250px 单元。

## Elevation & Depth

容器以表面颜色和细边界区分，普通卡片带极轻阴影；导航选中与首页纸张具有各自阴影。精确 shadow 值位于 sidecar，不能把首页纸张的偏移阴影套用到所有卡片。

## Shapes

控件、正文预览、素材、卡片、分类区和首页主视觉分别使用 frontmatter 中的圆角。普通卡片有 1px 边界。媒体预览裁切；长文本和列表使用容器内滚动，避免撑破桌面等高区域。

## Components

### Buttons

主按钮使用实色主操作色、主操作文字色与细边界，悬停加深；描边按钮使用柔和表面，悬停使用 accent。通用组件保留 primary、secondary、outline、ghost、destructive、link 变体，以及 default、sm、lg、icon 尺寸。工作区按钮最小高度 38px，禁用态保留组件的透明度和指针限制。

### Inputs / Fields

输入、下拉和文本域使用 background 与 input 边界，圆角 10px；默认文字行高 1.65。正文编辑区域有专用无边框纸面样式。表单聚焦轮廓仍继承 globals.css 的固定紫色，主题按钮和认证表单使用 ring；这是当前源码差异，不补写为已统一。

### Navigation

分组导航与子项分开表达，分组最小高度 54px，子项最小高度 46px。页内分类侧栏采用浅色选中表面，数据页签采用紫色选中表面。渠道图标使用现有官方图标资源，保持平台辨识度。

### Chips

草稿标签使用 secondary 背景、muted-foreground 文字、5px 圆角及 5px 8px 内边距。标签内容来自真实草稿。

### Cards / Containers

普通工作卡片使用 card 表面与 border 边界，标题区内边距 22px 22px 16px，内容左右及底部通常 22px。报告纸面、创作纸面、画廊和资料栏保留各自布局覆盖，不能统一回退成通用卡片堆叠。

## Do's and Don'ts

### Do:

- Do 按已确认预览逐页对齐布局与风格，并保留真实业务入口。
- Do 使用主题语义颜色、官方渠道图标和可见键盘焦点。
- Do 对长列表与长正文设置各自滚动区域，窄屏按已有断点重排。
- Do 将整体字号加一号作为用户要求，逐页核对固定像素文字。

### Don't:

- Don't 使用预览示例账号、指标或素材填充生产空状态。
- Don't 将源码记录、类型检查或历史预览截图称为本轮实机视觉验收。
- Don't 将当前提取值视为所有页面已完整符合预览的证明。

### 内容形式标记（2026-10-28）

手动任务表单与任务卡使用同一语义：多图为蓝色、视频为紫色、长文为琥珀色，辅以 Images / Video / FileText 图标和文字。浅色前景/底色/边框分别为 `#245fa5 / #edf5ff / #9cbee5`、`#7144aa / #f5eeff / #c5a8e5`、`#8d5615 / #fff5e2 / #dcbc82`；深色对应 `#a7ccff / #1e324a / #577aa4`、`#d8b9ff / #352744 / #8967ab`、`#f1cf98 / #3c3020 / #9c7b49`。小标签采用 13px 字号、20px 行高、6px 圆角；表单选择项保持 15px 字号、48px 高度、10px 圆角。颜色与平台配色独立，选中状态另有边框和勾选。

### 视频步骤与台词（2026-10-30）

视频流程顶部使用原生按钮切换步骤，当前项以文字颜色、字重与下划线共同标记，点击区域至少 44px。导航仅改变查看位置；生成中仍可查看，写入和付费生成保持门控。完整制作页按镜头显示状态，未完成试片确认时给出返回入口，不静默禁用整段流程。台词以单独的浅色文字区呈现说话者与原句，紧接当前镜头画面说明；明确标记脚本已保存、声音待制作。旧分镜缺少台词字段时提示补充，不伪装成用户决定无对白。


### 就地商讨台词（2026-10-30）

每镜画面说明后提供“聊聊这镜的台词”，按需展开，沿用浅色台词区域，不增加顶部步骤。先填写意思与选择语气，再展示一至两种完整说法；候选以文字及勾选符号区分选中态，直接编辑后明确确认。控件用现有按钮与文本域，正文/输入 17px，说明至少 16px。只输入“加台词”会进入商讨，旧稿文字标为未确认；保存、拟句与确认有各自状态，失败保留输入。修改意见应用后清空输入并展示更新镜头，已应用的原话不要求重复提交。台词确认不重做画面，声音仍单独标为未制作。
