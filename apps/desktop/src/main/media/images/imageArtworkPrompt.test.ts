import { expect, it } from 'vitest';
import { prepareImageVisualPrompt } from '@gravity/core';
import { imageArtworkPrompt } from './imageArtworkPrompt';
const card={heading:'小程序开发预算',takeaway:'功能与接口影响工作量',points:['报价前先确认需求']};
it('中文配图也保留已确认画面和三张卡片，不用通用软件模块替换',()=>{
 const description='浅木桌上三张颜色不同的卡片，表面空白，俯拍';
 const final=prepareImageVisualPrompt(imageArtworkPrompt(description,card,'illustration'));
 expect(final).toContain(description);
 expect(final).toContain('卡片恰好 3 个');
 expect(final).not.toContain('小程序用户端的软件页面示意');
 expect(final).toContain('不生成汉字、英文');
});
it('封面保留构思，只有没有画面描述的旧卡片才使用通用场景',()=>{
 expect(imageArtworkPrompt('三张卡片，暖色留白',card,'cover')).toContain('三张卡片，暖色留白');
 expect(imageArtworkPrompt('中文内容卡片',card)).toContain('小程序用户端的软件页面示意');
 expect(imageArtworkPrompt('自定义构图')).toBe('自定义构图');
});
it('绘图边界分开单张封面、精确文字和未附加截图',()=>{
 const mixed='首图：三张空白卡片，大字「需求决定开发费用」。第2张03-config.png截图。末图交付清单表格。';
 const final=imageArtworkPrompt(mixed,card,'cover');
 expect(final).toContain('三张空白卡片');
 expect(final).not.toContain('config.png');
 expect(final).not.toContain('大字');
 expect(final).not.toContain('交付清单表格');
});
it('没有任何可画内容时不把文字清单当作纯模型画面',()=>{
 expect(()=>imageArtworkPrompt('大字「多少钱」+6条横排成本项',undefined,'cover')).toThrow('没有可绘制');
});

it('旧的抽象报价模板在实际绘图边界也升级为正文的软件需求',()=>{
 const legacy='编辑插画。外层通用容器包围内层业务内容，画面中央呈现一组软件业务模块：用户、订单与支付图形相互连接。';
 const full=imageArtworkPrompt(legacy,{heading:'做一个小程序到底多少钱',takeaway:'需求范围决定费用',points:['用户端、商家端与管理后台影响开发范围']},'cover');
 expect(full).toContain('商家端的订单列表');
 expect(full).toContain('管理后台的数据');
 expect(full).not.toContain('外层通用容器');
});
it('封面的旧中文占位卡片不能继续作为可绘制主体',()=>{
 const full=imageArtworkPrompt('中文内容卡片',card,'cover');
 expect(full).toContain('小程序用户端的软件页面示意');
 expect(full).not.toContain('中文内容卡片');
});

it('没有真实截图时两种模式都转换为示意画面，有参考图仍保留布局',()=>{
 const other={heading:'我是独立开发者',takeaway:'展示实际交付',points:['真实项目截图']};
 for(const copy of [undefined,other]) { const prompt=imageArtworkPrompt('首图用用户真实项目过程产物：需求清单表、接口文档、上线后的后台页面、交付说明文档各一张，客户名和敏感信息打码。',copy,'cover'); expect(prompt).toContain('未提供素材的软件页面'); expect(prompt).toContain('模拟后台面板'); }
 expect(()=>imageArtworkPrompt('保留参考截图布局，突出选中的功能',undefined,'cover',true)).not.toThrow();
});
it('不把抽象标题猜成画面；非小程序任务缺场景时也阻断',()=>{
 expect(()=>imageArtworkPrompt('中文内容卡片',{heading:'咖啡店经营心得',takeaway:'用实际经验说明',points:['经验来自实践']},'cover')).toThrow('缺少可绘制');
});
it('所有任务的文字文档与重复用途说明都不能流入插画层',()=>{
 const final=imageArtworkPrompt('浅木桌上三张空白纸，俯拍。需求清单表、接口文档、交付说明文档。制作图文笔记封面：预留标题安全区域，文字由后续排版添加。',undefined,'cover');
 expect(final).toContain('三张空白纸');
 expect(final).not.toMatch(/需求清单|接口文档|交付说明|制作图文/);
});
it('中文排版内容不再重新注入已确认的底图场景',()=>{
 const final=imageArtworkPrompt('三张空白卡片，俯拍',card,'illustration');
 expect(final).toContain('三张空白卡片');
 expect(final).not.toContain(card.heading);
 expect(final).not.toContain(card.takeaway);
 expect(final).not.toContain(card.points[0]);
});

it('已有主体只因素材备注提到截图也能生成，保留五张卡片和手部动作',()=>{
 const prompt=imageArtworkPrompt('首图：桌面俯拍，五张卡片一排铺开，一只手把靠左那张往前推。[素材:自制五张卡片的实拍或打字截图]');
 expect(prompt).toContain('五张卡片');expect(prompt).toContain('一只手');expect(prompt).toContain('未提供素材的软件页面');expect(prompt).not.toContain('[素材:');
});
it('终端截图描述转成模拟面板，文件名不充当图片内容',()=>{
 const prompt=imageArtworkPrompt('展示数据库备份终端截图，导出的文件列表，参考 backup.png');
 expect(prompt).toContain('数据库备份');expect(prompt).toContain('模拟面板');expect(prompt).not.toContain('backup.png');
 expect(()=>imageArtworkPrompt('backup.png截图')).toThrow('只有文件名');
});
it('真实失败样本不会同时要求写五个标签和禁止文字',()=>{
 const prompt=imageArtworkPrompt('这是原方案第 1/6 张，只优化当前画面，保留主体。\n桌面俯拍，五张卡片一排铺开，卡面只写词：备份、环境变量、关键路径、回滚、监控，一只手把靠左那张往前推，全景俯拍');
 expect(prompt).toContain('五张卡片');expect(prompt).toContain('一只手');
 expect(prompt).not.toMatch(/备份、|只写词|1\/6/);
});

it('自拍截图质感经过实际绘图边界保持原意，且不扩大脸部特写',()=>{
 const scene='手机前置自拍，面部占画面75%—85%，9:16，像真实手机自拍视频的一帧截图。保留真实皮肤纹理、自然唇纹，嘴巴闭合，左前方自然光，背景自然虚化';
 for(const purpose of ['cover','illustration'] as const) {
  const final=prepareImageVisualPrompt(imageArtworkPrompt(scene,{heading:'生活自拍',takeaway:'窗边的自然瞬间',points:['自然光']},purpose));
  expect(final).toContain(scene);
  expect(final).not.toContain('示意皮肤');
  expect(final).not.toContain('原创示意插画');
  expect(final).toContain('不为展示肩肘腕而扩大脸部特写');
  expect(final.length).toBeLessThan(1500);
 }
});
it('同一画面包含未提供的界面素材时，只模拟界面，保留摄影肤理',()=>{
 const final=imageArtworkPrompt('真实皮肤纹理的人物坐在电脑旁，屏幕展示后台页面截图，实拍摄影风格');
 expect(final).toContain('真实皮肤纹理');
 expect(final).toContain('实拍摄影风格');
 expect(final).toContain('模拟面板');
 expect(final).not.toContain('原创示意插画');
});
