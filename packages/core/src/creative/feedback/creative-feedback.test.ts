import {it,expect} from 'vitest';
import {creativeFeedbackIssues,creativeFeedbackNote} from './creative-feedback';
it('图片只提供图片问题，视频增加节奏与配音',()=>{
 expect(creativeFeedbackIssues('image').map(i=>i.id)).not.toContain('voice');
 expect(creativeFeedbackIssues('video').map(i=>i.id)).toEqual(expect.arrayContaining(['pace','voice','readability']));
});
it('选择转换为用户可核对的具体意见，保留补充',()=>{
 const note=creativeFeedbackNote('image','crop','full','第二张图');
 expect(note).toContain('使用完整取景');expect(note).toContain('第二张图');expect(note).toContain('其余没有提到的内容尽量保留');
});
it('事实纠错与自由反馈必须有具体内容',()=>{
 expect(()=>creativeFeedbackNote('image','meaning','fact','')).toThrow('具体内容');
 expect(()=>creativeFeedbackNote('image','other','',' ')).toThrow('具体内容');
 expect(()=>creativeFeedbackNote('image','look','','')).toThrow('想要的效果');
 expect(()=>creativeFeedbackNote('image','voice','plain','')).toThrow('先选');
});
