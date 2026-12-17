import { expect, it } from 'vitest';
import { coverConcept, visualOnlyConcept, requiresImageReference } from './singleImageBrief';
it('封面只取首图，不把后续截图和末页塞进同一张', () => {
 const series='首图清单图：大字「做个小程序多少钱？先看这6项」+6条横排成本项，右下角小字「独立开发实录」。第2张03-config.png打码截图并注明项目背景，第3-5张分别放02-backup.png、05-rollback.png、06-monitor.png，每张只圈一处。末图交付清单表格。';
 expect(coverConcept(series)).not.toContain('config');
 expect(visualOnlyConcept(coverConcept(series))).toBe('');
});
it('否定真实截图的通用软件示意不要求参考素材，真实请求仍拦截',()=>{
 expect(requiresImageReference('中央一台打开的笔记本电脑，屏幕为通用软件界面示意，仅用几何色块。画面不出现任何可读文字、英文、数字、品牌标识或真实界面截图。')).toBe(false);
 for(const text of ['不出现真实界面截图','不包含截图','不要截图','无需截图','无截图'])expect(requiresImageReference(text)).toBe(false);
 for(const text of ['使用真实界面截图，不要水印','使用真实界面截图但不要水印','不要示意图，使用真实界面截图','不使用虚构截图而是改用真实项目截图'])expect(requiresImageReference(text)).toBe(true);
});
it('清晰排版内容不进入绘图层，真实构图和数量仍保留', () => {
 const concept='蓝色背景，三张颜色不同的卡片，卡片为空白，大字「报价前确认需求」，右下角小字「独立开发」。';
 expect(visualOnlyConcept(concept)).toContain('三张颜色不同的卡片');
 expect(visualOnlyConcept(concept)).not.toContain('报价');
});
it('未包含排版指令的自定义画面原样保留',()=>{
 const concept='浅木桌上三张颜色不同的卡片，表面空白，俯拍';
 expect(visualOnlyConcept(concept)).toBe(concept);
 expect(coverConcept('封面：一台服务器；第二张：部署日志')).toBe('封面：一台服务器；');
});
it('有真实参考图时保留截图操作要求，不把主题引号当作绘制文字',()=>{
 expect(visualOnlyConcept('保留参考截图布局，突出选中的功能',true)).toContain('参考截图布局');
 expect(visualOnlyConcept('以“接口集成”讨论的业务关系为主体')).toContain('接口集成');
});

it('封面的自定义具体场景保留，只删除用途前缀',()=>{
 expect(visualOnlyConcept('制作图文笔记封面：浅木桌上三张空白卡片，俯拍')).toContain('三张空白卡片');
});

it('去掉卡面只写词及整段标签列表，保留五张卡片与推卡片动作',()=>{
 const scene='桌面俯拍，五张卡片一排铺开，卡面只写词：备份、环境变量、关键路径、回滚、监控；一只手把靠左那张往前推。';
 const result=visualOnlyConcept(scene);
 expect(result).toContain('五张卡片'); expect(result).toContain('一只手把靠左那张往前推');
 expect(result).not.toMatch(/备份|环境变量|关键路径|回滚|监控|只写词/);
});
it('优化页码指令和字幕文案不进入画面描述',()=>{
 const result=visualOnlyConcept('这是原方案第 1/6 张，只优化当前画面，保留数量。\n桌面五张卡片。字幕落在“检查完成”。一只手推卡片。');
 expect(result).toContain('桌面五张卡片'); expect(result).toContain('一只手');
 expect(result).not.toMatch(/1\/6|只优化|检查完成/);
});

it('自拍截图是画风而非缺失素材；真实软件截图和文件仍需素材',()=>{
 const selfie='像真实手机自拍视频的一帧截图，真实皮肤纹理，自然唇纹';
 expect(requiresImageReference(selfie)).toBe(false);
 expect(visualOnlyConcept(selfie)).toBe(selfie);
 for(const asset of ['后台页面截图','原始截图','reference.png']) expect(requiresImageReference(asset)).toBe(true);
});
