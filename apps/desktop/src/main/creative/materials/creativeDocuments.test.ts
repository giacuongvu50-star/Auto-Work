import { it, expect } from 'vitest';
import type { Asset } from '@gravity/core';
import { documentEvidence,readDocumentSelection,validateDocumentSelection } from './creativeDocuments';
import { readMaterialSelection } from './creativeMaterialSelection';
const doc={id:'d',title:'真实演示稿',type:'text',tags:['导入文档','PPTX'],body:'第 1 页\n产品功能'} as Asset;
it('画面及内容用途同一记录原子保存，并兼容旧关联',()=>{
 const assets=[doc,{id:'s',taskId:'t',tags:['creative-material-selection:image'],createdAt:1,body:JSON.stringify({media:['p2','p1'],documents:['d']})}] as Asset[];
 expect(readDocumentSelection(assets,'t','image')).toEqual(['d']);
 expect(readMaterialSelection(assets,'t','image')).toEqual(['p2','p1']);
 expect(documentEvidence(assets,'t','image')).toEqual([{id:'d',title:'真实演示稿',text:'第 1 页\n产品功能',limits:[]}]);
 expect(readDocumentSelection(assets,'other','image')).toEqual([]);
});
it('不接受未提取文字或已删除的文档',()=>{
 expect(()=>validateDocumentSelection(['d'],[{...doc,body:''}])).toThrow('未提取');
 expect(()=>validateDocumentSelection(['missing'],[doc])).toThrow('不可用');
});
