import { expect,it } from 'vitest';
import {parseCreativeGuidance,creativeGuidanceRules,type CreativeGuidance} from './creative-guidance';
const valid:CreativeGuidance={purpose:'account',platform:'douyin',background:'上班族学做饭',audience:'',goal:'分享真实过程',resources:'手机，每周两个晚上',presence:'hands',direction:'record',effect:'result',preferences:''};
it('保存用户选择并拒绝未知字段，不把任意输入传播到提示词',()=>{expect(parseCreativeGuidance({...valid,hot:true})).toEqual(valid);});
it.each([{purpose:'unknown'},{platform:'unknown'},{direction:'unknown'},{presence:'unknown'},{effect:'unknown'},{background:''},{resources:''},{goal:''},{preferences:'a'.repeat(1501)},{direction:'demonstrate'}])('拒绝不完整或不相容的引导条件 %j',patch=>{expect(()=>parseCreativeGuidance({...valid,...patch})).toThrow();});
it('起号规则接受教程，禁止虚构经历、热度和营销套用',()=>{const rules=creativeGuidanceRules(valid);expect(rules).toContain('教程和生活记录是有效参考');expect(rules).toContain('不得强行推广产品');expect(rules).toContain('不能称热门或爆款');expect(rules).toContain('不依赖配音');});
it('产品规则单独约束实际效果',()=>{expect(creativeGuidanceRules({...valid,purpose:'product',direction:'demonstrate'})).toContain('这是产品宣传');});
