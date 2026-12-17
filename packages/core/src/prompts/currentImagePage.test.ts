import {expect,it} from 'vitest';
import {imagePageVisualConcept,currentImagePageConcept} from './currentImagePage';
it('从旧备用描述中恢复当前页，不混入前后页或指令',()=>{
 const pages=[{prompt:'一台终端，深蓝背景'},{prompt:'三部手机'}];
 expect(imagePageVisualConcept(currentImagePageConcept(0,2,pages),0)).toBe(pages[0].prompt);
 expect(imagePageVisualConcept(pages[1].prompt,1)).toBe(pages[1].prompt);
});
