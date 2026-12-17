---
version: 1
slug: "nts-content-creativeconversationpanel-tsx-0fd43003"
primary_target: "src/renderer/src/components/content/CreativeConversationPanel.tsx"
related_targets: ["src/renderer/src/components/content/CreativeWorksPanel.tsx","src/renderer/src/components/content/AssistedCreativePanel.tsx"]
---

MODE: Operate
THESIS: 从普通人的一句模糊想法出发，按最新回应协作想清楚可制作的画面；不把专业表单改成逐题问卷。
OWN-WORLD: 延续 Gravity 当前桌面工作台的字体、语义颜色、Button/Textarea、间距与任务作用域。此次仅替换创作方向入口和参考预览，不替换全局视觉系统。
STORY: 选择任务 → 自由表达 → 根据缺口问一个问题或给具体画面供比较 → 可纠正/混合 → 查看目前理解和未确定信息 → 明确确认方向 → 原媒体预览 → 选择借鉴 → 制作方案。已有方向仍可继续聊。
FIRST VIEWPORT: 首屏以一句对话和一个输入框为主，不堆专业字段。最近一句用户表达与当前回应相邻；历史折叠，可追溯。真实热度在方向确认之后按需展开。
FORM: 中等阅读宽度的单列对话；草案是文字开头、画面、感觉的纵向比较，不冒充生成效果。确认摘要紧邻输入，未发送改动时禁用确认。
FINISH: 加载/失败/重试/空状态与键盘可达；任务范围持久化、输入失败不丢失、手动服务调用。视频内嵌播放后显式确认看过才选；无原媒体不伪装预览。兼容 Windows 文件协议，不使用平台专属路径。UI 预览夹具仅验证交互，不证明模型内容质量或平台下载成功率。
