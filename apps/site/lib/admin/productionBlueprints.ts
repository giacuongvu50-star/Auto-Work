/** Versioned design contracts, not executable ComfyUI JSON. No user data. */
export type WorkflowKind = 'video' | 'multi' | 'image' | 'text';
export type WorkflowPart = 'overview' | 'trial' | 'full';
export type WorkflowNode = { id: string; title: string; owner: string; summary: string; input: string; output: string; check: string; part?: WorkflowPart; gate?: boolean };
export type WorkflowBlueprint = { name: string; overview: WorkflowNode[]; trial?: WorkflowNode[]; full?: WorkflowNode[] };
export const WORKFLOW_DESIGN_VERSION = '2026-10-30.1';
function flowN(id: string, title: string, owner: string, summary: string, input: string, output: string, check: string, extra: Partial<Pick<WorkflowNode, 'part' | 'gate'>> = {}): WorkflowNode {
  return { id, title, owner, summary, input, output, check, ...extra };
}
export const productionBlueprints: Record<WorkflowKind, WorkflowBlueprint> ={
 video:{name:'视频',overview:[
 flowN('G01','整理创作资料','Gravity','保留原话、参考范围与交付规格','用户想法、聊天中的确认、参考文件索引','版本化资料包 / creative_brief','用户原话优先；只追问影响结果的缺口，不继承其他任务偏好。'),
 flowN('G02','理解参考声画','理解服务','对齐画面、声音和连续动作','原始视频与音轨、所选区域及时间范围','带时间码的证据 / reference_analysis','有参考才分析；无参考走原创规划。观察、推测、未识别分别记录，不能用几张图代替完整声画。'),
 flowN('G03','编写专业脚本','Gravity','叙事、逐镜分镜、声音与连续性','资料包、参考证据、可用素材、模型能力','声画脚本与镜头任务 / shot_plan','核对视角、动作可行性、音画时点、总时长和用户约束。发现矛盾先修订脚本。'),
 flowN('C01','制作有声试片','ComfyUI 子流程','只做能验证方向的代表性镜头','选定镜头、参考素材与生成配置','试片文件索引 / trial_manifest','包括声音；技术检查及保存返回完成后，才进入用户确认。',{part:'trial'}),
 flowN('G04','等待用户确认','Gravity','保存进度，释放执行资源','当前脚本版本、试片文件及用户反馈','确认记录 / approval_snapshot','修改则回到受影响的脚本与试片；确认锁定具体版本。管理员不代为确认。',{gate:true}),
 flowN('C02','制作完整视频','ComfyUI → Gravity','复用试片，补齐镜头并交付','确认快照、试片文件、剩余镜头任务','完整成片 / delivered_asset','第二次独立执行。整片通过检查、保存并成功返回后，才结算完整视频额度。',{part:'full'})
 ],trial:[
 flowN('T01','读取镜头任务','Gravity 适配节点','选代表性镜头，准备依赖素材','shot_plan、资产索引、模板版本','可执行镜头列表 / shot_jobs','拟开发适配节点：只读取本任务需要的素材，检查能力、时长和输入是否齐备。'),
 flowN('T02','准备视觉素材','ComfyUI','按策略生成或复用关键帧','人物、场景参考与构图要求','关键帧或直接视频输入 / visual_inputs','可走文生视频、图生视频或参考视频路线；不要强制每个任务先生成图片。'),
 flowN('T03','生成视频片段','模型接口适配','逐镜头提交与恢复结果','visual_inputs、镜头动作与运镜要求','视频片段索引 / video_clips','服务任务编号由 Gravity 持久化；超时先查询原任务，不盲目重提。模型与真实节点尚未接入。'),
 flowN('T04','处理声音','音频 / 媒体节点','保留或生成声音，再对齐动作','原生音频、旁白或音效要求、时间线','同步声画片段 / av_clips','原生声音可用则保留；否则走独立音频处理。不能静默交付一段无声试片。'),
 flowN('T05','合成并检查试片','ComfyUI / 媒体处理','拼接、混音、字幕与技术检查','av_clips、试片时间线、检查规则','检查通过的试片 / checked_trial','检查失败只返回受影响的画面或音轨；自动修复有次数及成本上限。'),
 flowN('T06','保存并返回试片','Gravity','存储、回读、交付与计次','checked_trial、任务与创作轮次','trial_manifest + 等待确认状态','保存并成功返回才计本轮试片 1 次；ComfyUI 执行完成本身不等于用户收到结果。')
 ],full:[
 flowN('F01','校验确认版本','Gravity','核对用户确认仍然有效','approval_snapshot、当前资料与脚本版本','已确认的制作计划 / locked_plan','版本变化则重新判断影响范围；不能把旧试片确认套用到新要求。'),
 flowN('F02','复用与拆分任务','Gravity','保留试片，只派发剩余镜头','locked_plan、已保存的试片和中间结果','复用清单 + pending_shots','检查已完成文件，禁止不必要地重做已满意镜头。'),
 flowN('F03','生成剩余镜头','ComfyUI 子流程','沿用人物、风格与声音要求','pending_shots、锁定素材与参数','新增声画片段 / generated_clips','复用试片的素材和约束，调用视频与声音处理子流程；不是每个镜头重新理解用户意图。'),
 flowN('F04','合成完整作品','ComfyUI / 媒体处理','拼接、混音、字幕与转场','复用片段、generated_clips、全片时间线','完整候选文件 / candidate_asset','全片时间与衔接一致；技术上可结合媒体处理节点，具体插件需在实施时选定。'),
 flowN('F05','整片检查与修复','Gravity + 检查服务','检查完整性及跨镜头一致性','candidate_asset、原始要求与验收规则','交付候选 / verified_asset','音轨问题回到声音处理，单镜问题重做受影响镜头；修复后重检。创意满意度仍由用户判断。'),
 flowN('F06','保存并完成交付','Gravity','保存 → 回读 → 成功返回','verified_asset、任务版本及结算标识','可访问结果 + delivery_receipt','全部成功后再计完整视频 1 次；重复回调和恢复幂等，不重复扣除。')
 ]},
 multi:{name:'多图',overview:[
 flowN('M01','整理内容与素材','Gravity','确定主题、页数和精确文字','用户要求、参考图片、已有文案','多图资料包 / carousel_brief','只使用本任务资料，不套用视频的分镜和声音要求。'),
 flowN('M02','规划整组图片','Gravity','逐页安排内容与统一风格','carousel_brief、平台规格','页面计划 / page_plan','每页有明确目的；检查信息顺序、文字长度和素材依据。'),
 flowN('M03','制作代表性样张','ComfyUI 子流程','生成画面并单独排版文字','page_plan、参考素材','样张索引 / sample_manifest','优先验证封面与一页内页。重要文字独立排版，避免把生成画面中的错字当成成品。'),
 flowN('M04','等待用户确认','Gravity','确定整组风格后继续','样张、用户反馈','样张确认 / sample_approval','用户修改只影响对应内容与风格依赖，确认记录持久化。',{gate:true}),
 flowN('M05','完成其余图片','ComfyUI 子流程','保持风格并检查文字一致性','sample_approval、剩余页面计划','整组图片 / image_set','复用样张与风格素材；逐页检查文字、布局和尺寸。'),
 flowN('M06','保存并交付整组','Gravity','确认页数、顺序与可访问性','image_set、检查记录','交付索引 / delivery_receipt','全部文件可读取后返回。多图计费规则待确定，不套用视频的两阶段计次。')
 ]},
 image:{name:'单图',overview:[
 flowN('I01','理解图片用途','Gravity','记录想法与交付规格','用户原话、用途、尺寸、已有素材','图片简报 / image_brief','不把简单单图任务变成多轮视频试片流程。'),
 flowN('I02','规划画面与文字','Gravity','确定构图、风格和信息层级','image_brief、准确文字与品牌要求','画面方案 / visual_plan','区分可生成视觉与必须准确的文字、标志。'),
 flowN('I03','准备参考与输入','Gravity 适配节点','校验素材和模型能力','visual_plan、参考文件索引','生成输入 / image_inputs','需要保留的元素与允许变化的元素分别约束。'),
 flowN('I04','生成或编辑图片','ComfyUI 子流程','调用选定图片模型','image_inputs、模型配置','候选画面 / image_candidate','实际模型节点或 API 适配器待选定；这里展示节点职责，不假装已存在。'),
 flowN('I05','排版与检查','媒体处理节点','精确文字、尺寸和画面检查','image_candidate、文字布局','可交付图片 / checked_image','检查错字、裁切、主体与用户要求；失败按问题修复。'),
 flowN('I06','保存并返回图片','Gravity','回读验证并交付','checked_image、任务版本','交付索引 / delivery_receipt','返回可查看的结果，用户可再提出修改；不自动发布。')
 ]},
 text:{name:'文案 / 长文',overview:[
 flowN('W01','理解表达意图','Gravity','保留用户立场与目标','用户原话、目标受众、平台要求','写作简报 / writing_brief','先理解想表达什么，不使用固定营销话术覆盖用户想法。'),
 flowN('W02','核对资料与事实','资料处理服务','标记来源、缺口与推测','writing_brief、用户资料','事实资料 / evidence_pack','没有依据的事实不编造，重要缺口向用户核对。'),
 flowN('W03','设计结构','文本模型适配','安排观点、证据与阅读顺序','evidence_pack、篇幅要求','结构计划 / outline','按内容与平台组织结构，不把长文机械拆成视频镜头。'),
 flowN('W04','撰写正文','文本模型适配','生成正文、标题与平台文案','outline、风格与表达约束','草稿 / draft','用户明确要求优先，保留素材依据与当前版本。'),
 flowN('W05','检查并修订','Gravity + 检查服务','核对事实、语气和完整性','draft、用户要求、evidence_pack','检查后的草稿 / checked_draft','避免空话、虚构数字与缺失论据；需要时定向修订。'),
 flowN('W06','保存并返回草稿','Gravity','保留编辑版本供用户查看','checked_draft、任务版本','草稿交付 / draft_receipt','文案流程不需要强行通过 ComfyUI，也不自动审核通过或发布。')
 ]}
};
