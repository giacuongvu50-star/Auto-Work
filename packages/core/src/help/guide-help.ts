import type { WorkbenchGuide } from './workbench-guide';
export interface GuideHelp { outcome:string; example?:string; checks?:string[]; suggestion?:string }
/** 仅为回答支架与核对说明，不是用户资料，不代表阶段已经完成。 */
export function guideHelp(guide:WorkbenchGuide):GuideHelp {
 switch(guide.stage){
 case 'profile':return {outcome:'聊清必要信息后，保存档案，找适合你的内容方向。',example:'例如：「我做一个预约工具，想帮小店减少漏单。」或「我平时做行政，常帮同事整理表格。」请换成你的实际情况。',suggestion:'我不知道怎么回答当前问题，请给我两个容易判断的选项，一次只问一个问题；选项不要当作我的真实资料。'};
 case 'direction':return {outcome:'先选一个可以尝试的方向，不需要一次决定长期定位。',example:'可以说「我更愿意分享实际经验」，或者「先让别人理解我的产品能解决什么问题」。',suggestion:'请根据我已保存的真实资料，推荐一个适合先尝试的方向，用一句话解释原因；有不确定的地方先问我，等我选择。'};
 case 'strategy':return {outcome:'确认方向后，先做第一篇，暂时不用安排整个月。',checks:['受众是不是你想帮助的人','内容方向有没有真实经历或产品事实支撑','更新频率是否符合实际投入'],suggestion:'请用普通话解释这份策略最需要我确认的一点，并给一个适合先试的建议，等我确认，不要自动确认策略。'};
 case 'plan':return {outcome:'得到一个具体选题，再把文案带入任务继续制作。',example:'例如：「第一篇先解释产品解决什么问题」或「分享最近解决的一个小麻烦」。',suggestion:'我还没有第一篇选题。请根据已确认策略推荐一个最容易完成的选题和一个渠道，解释原因并等我选择。优先采用不需要额外设备的表达方式，不要生成整月计划。'};
 case 'copy':return {outcome:'明确一个重点，整理可修改的文案，确认后带入这篇任务。',example:'可以按「遇到什么问题 → 我怎么处理 → 结果如何」说一个真实例子；没有结果时直接说还没验证。',suggestion:'请结合这篇任务和我的真实资料，给两个简单的表达重点供我选。缺少事实时问我，不要编造使用效果或用户反馈。'};
 case 'media':return {outcome:'先看一份素材是否合适，再决定是否继续制作。',checks:['真实截图、产品外观与人物信息是否准确','图片里的文字是否正确、清晰','画面是否在解释正文，是否需要替换重复或无关内容'],suggestion:'这篇内容适合用已有照片、截图，还是解释性配图？请结合当前文案推荐一种简单做法，说明下一步点哪里。不要替我启动生成。'};
 case 'review':return {outcome:'核对无误后，由你审核通过，再选择账号和发布时间。',checks:['标题、数字、经历和效果有真实依据','没有私人信息或不应公开的内容','图片或视频与当前正文相符，文字没有错误'],suggestion:'请帮我检查这篇文案，区分可以直接指出的问题与需要我核实的事实。不要替我审核通过或发布。'};
 case 'publish':return {outcome:'检查账号、素材与时间，由你最后确认提交；提交不等于平台已发布成功。',checks:['发布到正确的平台与账号','选中的是当前版本和正确素材','立即发布或预约时间符合你的意图']};
 case 'published':return {outcome:'根据真实反馈决定下一篇，不凭空推断内容效果。',example:'可以说看到的阅读、评论或咨询情况；暂时没数据，也可以先记录发布时间，稍后再看。'};
 }
}
