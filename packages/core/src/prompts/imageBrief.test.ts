import {expect,it} from 'vitest';
import {scanImageBrief} from './imageBrief';
import type {PlanTask} from '../types';
it('扫描软件开发费用正文，提取因果观点与事实，不虚构报价',()=>{
 const result=scanImageBrief({topic:'小程序多少钱'} as PlanTask,'小程序多少钱\n费用取决于需求范围。支付接口需要开发与维护。');
 expect(result.hasSource).toBe(true);expect(result.subject).toContain('软件开发');expect(result.message).toBe('费用取决于需求范围');expect(result.evidence).toContain('支付接口需要开发与维护');expect(JSON.stringify(result)).not.toMatch(/\d+元/);
});
it('无文案时明确标记只读到任务简报',()=>{
 expect(scanImageBrief({topic:'服务器部署',angle:'备份与回滚'} as PlanTask)).toMatchObject({hasSource:false,message:'备份与回滚',evidence:[]});
});
