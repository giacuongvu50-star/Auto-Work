# 方法来源与接入范围

核查日期：2026-11-04。本目录为 Gravity 自行编写的中文集成方法，参考官方公开接口与提示词结构，不是把第三方技能包完整复制或安装为执行代理。

- MiniMax 官方 h3-prompt-writing：https://github.com/MiniMax-AI/MiniMax-H3/tree/main/skills/h3-prompt-writing 。核查 SKILL.md、references/base-en.txt、references/ref-en.txt。采用输入模式区分、参考职责、分离环境音与配乐、按时间组织动作的方法及协议字段名。模型发行采用 MiniMax H3 Community License，不能将其材料统一标称 MIT/Apache；未捆绑其完整原文或模型权重。
- 万相 3.0 官方指南：https://help.aliyun.com/zh/model-studio/wan3-video-generation-prompt-guide 。核查页面所链 wan3-pe.zip 中的 SKILL.md（skill_version 0.2.0）。该技能主要是请求整理，后续仍需提示词适配。采用忠实用户意图、观察与身份推断分离、素材职责和参数分离原则；未捆绑上游下载包。
- Square-Zero-Labs/video-prompting-skill：https://github.com/Square-Zero-Labs/video-prompting-skill 。审阅其模型路由与人物参考方法；其 Wan 2.2 指南不作为 Wan 3.0 接口依据。本项目没有引入其执行脚本或要求额外生成角色表。

运行时只载入当前阶段和模型的方法。参考观察不是凭文件名补写，模型适配不是换一个模型名称。模型的官方能力与 Gravity 已接入的 API/ComfyUI 能力分别校验。方法接入与测试不等于成片质量已获得实测提升。
