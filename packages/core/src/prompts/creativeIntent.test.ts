import {expect,it} from 'vitest';
import type {Asset} from '../types';
import {creativeIntentContext,selectedCreativeReference} from './creativeIntent';
const guidance={purpose:'product',platform:'douyin',background:'产品',audience:'',goal:'演示',resources:'截图',presence:'voice',direction:'demonstrate',effect:'steps',preferences:''};
const asset=(tag:string,body:unknown,createdAt=1):Asset=>({id:tag+createdAt,profileId:'p',taskId:'t',kind:'real',type:'text',title:'',body:JSON.stringify(body),createdAt,tags:[tag,'video']});
const choice={topic:'周报',guidance,borrow:'hook',advice:{work:{title:'示例作品',url:'https://example.com/video/123'},borrow:'先展示结果',avoid:'照搬文案'}};
const assets=[asset('creative-guidance',guidance),asset('creative-work-choice',choice)];
it('将当前任务选定的具体作品和借鉴点传给脚本，切换选题、档案或取消选择后不再使用',()=>{
 expect(creativeIntentContext(assets,'p','t','周报')).toContain('开头吸引方式');
 expect(selectedCreativeReference(assets,'p','t','周报')?.url).toBe(choice.advice.work.url);
 expect(selectedCreativeReference(assets,'p','t','新选题')).toBeUndefined();
 expect(selectedCreativeReference(assets,'other','t','周报')).toBeUndefined();
 expect(selectedCreativeReference([...assets,asset('creative-work-choice',null,2)],'p','t','周报')).toBeUndefined();
});
