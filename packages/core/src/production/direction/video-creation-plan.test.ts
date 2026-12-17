import {it,expect} from 'vitest';
import {parseVideoCreationPlan,renderVideoCreationPlan,speechUnits} from './video-creation-plan';
const plan=()=>({title:'任务来了',idea:'把需求交代清楚',audience:'需要做汇报的人',duration:10,ratio:'9:16',hook:'临时来了汇报任务',continuity:'两人同一工位，右侧自然光',claims:[{claim:'整理资料',source:'用户提供的功能说明',shotIds:['s1']}],shots:[{id:'s1',duration:10,purpose:'提出需求',visual:'小林坐在电脑前',action:'点击上传文件',camera:'固定近景',endState:'手指离开触控板',speech:'帮我整理这份资料。',sound:'键盘声',route:'composite',source:'真实录屏待提供',composite:'将录屏透视贴合屏幕，品牌原文件后期添加',imagePrompt:'小林右手食指停在触控板上方，屏幕留空'}],copy:{title:'任务来了',cover:'交代清楚',body:'把需求说清楚，结果仍需核对。',cta:''},pendingAssets:['产品录屏','角色关键帧待制作并审核']});
it('同镜号输出脚本、素材路线、关键帧和发布文案，不冒充成片验收',()=>{const p=parseVideoCreationPlan(plan()),body=renderVideoCreationPlan(p);expect(body).toContain('s1｜0–10秒');expect(body).toContain('真实录屏待提供');expect(body).toContain('关键帧尚未生成或确认');expect(body).toContain(p.shots[0].imagePrompt);});
it.each([
 ['时长之和',(p:any)=>p.duration=11],
 ['重复',(p:any)=>{p.shots.push({...p.shots[0]});p.duration=20;}],
 ['有效镜号',(p:any)=>p.claims[0].shotIds=['missing']],
 ['台词明显',(p:any)=>{p.duration=4;p.shots[0].duration=4;p.shots[0].speech='这个季度汇报明早九点会议室你出个幻灯片明早我今天数据都在里头';}],
 ['合成',(p:any)=>p.shots[0].composite=''],
 ['关键帧',(p:any)=>p.shots[0].imagePrompt=''],
])('拒绝 %s 缺陷', (error,mutate)=>{const p=plan();mutate(p);expect(()=>parseVideoCreationPlan(p)).toThrow(error);});
it('无产品主张的静音空镜不强塞卖点、对白或行动号召',()=>{const p=plan();p.claims=[];p.shots[0].speech='';p.shots[0].sound='无声';p.copy={title:'',cover:'',body:'',cta:''};expect(renderVideoCreationPlan(parseVideoCreationPlan(p))).not.toContain('## 发布文案');});
it('真实素材路线无需另造图片提示词，运动镜头不被强制静止',()=>{const p=plan();p.shots[0].route='original';p.shots[0].imagePrompt='';p.shots[0].composite='';p.shots[0].camera='跟随人物走入办公室';expect(parseVideoCreationPlan(p).shots[0].camera).toContain('跟随');});
it('中文与英文均估算明显超量，不把英文长句当几个字符',()=>{expect(speechUnits('你好，世界。')).toBe(4);expect(speechUnits('Please check the final file.')).toBe(10);});
