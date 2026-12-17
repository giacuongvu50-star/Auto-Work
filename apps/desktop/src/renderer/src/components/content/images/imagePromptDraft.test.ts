// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { readImagePromptDraft } from './imagePromptDraft';
afterEach(()=>localStorage.clear());
it('忽略损坏和不兼容的草稿，不让错误数据进入编辑器',()=>{
 for(const value of ['{', 'null', JSON.stringify({version:2}), JSON.stringify({version:1,prompt:'',imageCount:3,imageLayout:'model',imagePrompts:[{title:'a',prompt:'b',card:{points:42}}],sourceImageCount:3,promptEdited:false,editedPages:[],failedOptimizations:[],singleImageDraft:{prompt:''}})]) {
  localStorage.setItem('draft',value);
  expect(readImagePromptDraft('draft')).toBeNull();
 }
});
