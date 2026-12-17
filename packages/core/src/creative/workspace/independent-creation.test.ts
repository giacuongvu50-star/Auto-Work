import {expect,it} from 'vitest';
import {creationTitleFromIntent,isDefaultCreationTitle} from './independent-creation';
it('recognizes old and new placeholders without matching user titles',()=>{
 for(const title of ['未命名图片','未命名视频','自主文案','自主视频脚本'])expect(isDefaultCreationTitle(title)).toBe(true);
 expect(isDefaultCreationTitle('自主视频创作指南')).toBe(false);
});
it('uses the first idea as a concise name and handles empty input',()=>{
 expect(creationTitleFromIntent('请帮我制作钳多多办公室小剧场。时长45秒')).toBe('制作钳多多办公室小剧场');
 expect(creationTitleFromIntent('  ')).toBe('');
 expect(Array.from(creationTitleFromIntent('🎬'.repeat(40)))).toHaveLength(32);
});
