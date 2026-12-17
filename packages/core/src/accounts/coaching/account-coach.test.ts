import {expect,it} from 'vitest';
import {parseAccountCoachInput,parseAccountCoachOutput,accountKnowledge,retrieveAccountKnowledge,type AccountCoachSource} from './account-coach';
const source:AccountCoachSource={id:'c1',title:'原话',text:'太累时怎么做？',capturedAt:1,kind:'comment'};
it('拒绝缺少依据的请求与异常参数',()=>{
 expect(()=>parseAccountCoachInput({profileId:'p',action:'topics'})).toThrow('做过');
 expect(()=>parseAccountCoachInput({profileId:'p',action:'needs',comments:' '})).toThrow('评论');
 expect(()=>parseAccountCoachInput({profileId:'p',action:'outreach',offer:'做表格'})).toThrow('合作');
 expect(()=>parseAccountCoachInput({profileId:'p',action:'topics',experience:'做表格',minutes:1})).toThrow('时间');
 expect(parseAccountCoachInput({profileId:'p',action:'topics',experience:' 做过表格 '})).toMatchObject({experience:'做过表格',minutes:30,platform:'xiaohongshu'});
});
it('评论需求必须对应实际原话，不能引用搜索或模型虚构的id',()=>{
 expect(()=>parseAccountCoachOutput({needs:[{category:'emotion',summary:'需要支持',topic:'简化步骤',sourceIds:['fake']}]},'needs',[source])).toThrow('原话');
 expect(parseAccountCoachOutput({needs:[{category:'practical',summary:'可能需要低负担方法',topic:'五分钟版本',sourceIds:['c1','fake','c1']}]},'needs',[source]).needs?.[0].sourceIds).toEqual(['c1']);
});
it('不接受空选题或缺失合作文案，合作引用限定为真实输入',()=>{
 expect(()=>parseAccountCoachOutput({topics:[{title:'标题'}]},'topics',[])).toThrow('选题');
 expect(()=>parseAccountCoachOutput({outreach:{pitch:'你好'}},'outreach',[])).toThrow('完整');
 expect(parseAccountCoachOutput({outreach:{introduction:'我是…',pitch:'可以沟通吗',followup:'补充资料',sourceIds:['fake']}},'outreach',[]).outreach?.sourceIds).toEqual([]);
});
it('经验只取当前空间、未删除、用户确认的内容，按相关性检索而非盲取最新',()=>{
 const a=(id:string,profileId:string,title:string,body:string,tags=['account-knowledge'])=>({id,profileId,title,body:JSON.stringify({body}),tags,createdAt:1,kind:'real',type:'text'} as any);
 const items=accountKnowledge([a('own','p','表格开头','先展示排班表'),a('foreign','q','表格开头','不该读取'),{...a('trash','p','表格开头','已删除'),deletedAt:2},a('raw','p','表格','未经确认的模型分析',['account-coach-result']),a('unrelated','p','厨房整理','先整理调料')],'p');
 expect(items.map(x=>x.id)).toEqual(['own','unrelated']);expect(retrieveAccountKnowledge(items,'排班表格')).toHaveLength(1);expect(retrieveAccountKnowledge(items,'排班表格')[0].id).toBe('own');expect(retrieveAccountKnowledge(items,'')).toEqual([]);
});
