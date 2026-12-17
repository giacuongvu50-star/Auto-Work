import { IMAGE_DIRECTION_SKILL_PARTS } from './gravity-image-direction/skillContent.generated';
/**
 * Image methods are embedded from gravity-image-direction (sources and licenses beside it).
 * Video guidance remains the existing storyboard/minimax runtime adaptation.
 * These are planning rules, not provider capabilities or a guarantee of visual quality.
 * Keep this module shared by normal planning and format-recovery requests.
 */
export const IMAGE_DIRECTION_RULES = '以下图片方法正文已附。按当前任务选用，未附示例无需读取，不执行文件操作。\n' + Object.values(IMAGE_DIRECTION_SKILL_PARTS).join('\n\n');

export const VIDEO_SHOT_DIRECTION_RULES =
  '镜头导演规则：每镜对应一条来源事实或一个叙事目的，画面具体呈现该信息，不把素材名或主题标签当作镜头。' +
  '写清主体、起始状态、一个可完成的动作、动作后的状态；空间位置、朝向、道具归属和遮挡应可追踪。' +
  '动作有先后时用“先、随后”，同时发生时用“同时、持续”，不要只用“和”混淆时序；左右有歧义时明确是人物自身还是画面方向。' +
  '需要改变已知起始姿态、视线或朝向时，写清从起点到目标的可见动作，而不是只说“不要保持原姿态”；未知的参考画面细节不补造。' +
  '景别、视角与镜头运动服务于信息；固定镜头也可以，不要求每镜推近。光源方向、软硬、配色、材质和环境细节只补足当前动作需要的部分。' +
  '沿用用户明确的画风，不默认写实或电影风格；短片不硬塞多个地点和时间跳跃，也不为凑时长增加无关动作。' +
  '保留已确认内容的因果、关键动作与结尾；若时长不足，聚焦当前片段并说明范围，不悄悄删掉关键情节或把所有动作加速。' +
  '无对白素材不新增对白；准确台词只在口播或明确支持声音的制作流程中使用，不把独立配音描述成同步口型。参考资料仅按实际提供的身份或外观用途使用，不虚构已附参考或未支持的首尾帧控制。' +
  '实际提供多份参考时，说明各自对应的人物、服装、道具或风格，不能按编号自动配对；有明确对白需求且制作流程支持时，逐句标明说话人，声音参考仅按已知归属绑定，不擅自添加音乐或旁白。';

export const STORY_CONTINUITY_RULES =
  '整组先锁定画风、主辅配色、光线逻辑、人物外貌与服装、重复道具和空间关系，写入continuity；每条scenes仍须自足，不能只写“同上”。' +
  '相邻镜头明确上一镜结束与下一镜开始的衔接；涉及交接时说明哪只手持有什么、物件位于何处、人物面向和摄影机所在侧，避免道具瞬移或左右反转。' +
  '第二镜起用具体状态交代承接：位置、姿态、视线、持物、运动方向及摄影机位置或运动，按当前动作需要选择，不只写“接上一镜”。这些是脚本预定状态，不声称已观察到上一镜成片。' +
  '连续动作中的中间镜头沿用正在发生的状态，不重复最初参考姿态、开场动作或每镜重新介绍主体；动作或音乐可在中间镜头保持未完成，最终收束留给最后一镜，用户明确要求的阶段结束或时空剪接除外。' +
  '稳定外观放在统一设定中，各镜只补足自足描述所需的身份线索，不逐镜叠加强烈饱和、高对比或锐化形容词；不要声称这些文字能保证身份一致或消除画面漂移。' +
  '若必须换地点或时间，在对应镜头描述中交代剪接依据。按请求每镜时长安排动作，总时长等于镜头数乘以每镜时长，不擅自改变镜头数或用默认时长覆盖用户设置。';
