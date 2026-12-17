import { CHANNELS, CHANNEL_LABELS } from '../types';
import { contentHandoffFormatOptions } from '../creative/workspace/content-handoff';

export const CONTENT_HANDOFF_FORMAT_POLICY = `作品行动卡的渠道、内容形式与媒体类型必须一致，当前可用组合：
${CHANNELS.map(channel => `${CHANNEL_LABELS[channel]}(${channel})：${contentHandoffFormatOptions(channel)}`).join('\n')}
这些组合表示 Gravity 当前接入的创作任务能力，不代表平台本身不支持其他形式。提出创作建议或调用 prepare_content_handoff 前按此范围选择。用户明确要求的组合未接入时，先说明当前限制，保留其选题和原稿，再问用户是否愿意调整；未经用户明确选择，不换渠道、不把视频改成图文，也不只改 format 或 mediaKind 绕过校验。`;
