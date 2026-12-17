import { it, expect } from 'vitest';
import { readMaterialSelection, validateMaterialSelection } from './creativeMaterialSelection';
import type { Asset } from '@gravity/core';
it('任务和类型独立保存，取消全部关联不会回退到未设置', () => {
  const assets = [
    { taskId:'a', tags:['creative-material-selection:image'], createdAt:1, body:'["one"]' },
    { taskId:'a', tags:['creative-material-selection:image'], createdAt:2, body:'[]' },
    { taskId:'b', tags:['creative-material-selection:image'], createdAt:3, body:'["other"]' },
  ] as Asset[];
  expect(readMaterialSelection(assets,'a','image')).toEqual([]);
  expect(readMaterialSelection(assets,'b','image')).toEqual(['other']);
  expect(readMaterialSelection(assets,'a','video')).toBeUndefined();
});
it('拒绝丢失、参考、远程和重复素材，支持本地 Windows 路径', () => {
  const assets = [
    {id:'own', type:'image', filePath:'C:\\assets\\photo.png'},
    {id:'ref', type:'image', filePath:'/assets/ref.png',source:'reference'},
    {id:'url', type:'image', filePath:'https://example.com/photo.png'},
    {id:'doc', type:'text', filePath:'/assets/a.pptx'},
  ] as Asset[];
  expect(validateMaterialSelection(['own'],assets)).toEqual(['own']);
  for(const id of ['missing','ref','url','doc'])expect(()=>validateMaterialSelection([id],assets)).toThrow('不可用');
  expect(()=>validateMaterialSelection(['own','own'],assets)).toThrow('不同');
});

it('素材池可保存超过六份输入，容量与成品张数独立，新旧格式均可恢复', () => {
  const assets = Array.from({length:31},(_,i)=>({id:`own${i}`,type:'image',filePath:`/assets/${i}.png`})) as Asset[];
  const ids=assets.slice(0,30).map(a=>a.id);
  expect(validateMaterialSelection(ids,assets)).toEqual(ids);
  for(const body of [JSON.stringify(ids),JSON.stringify({media:ids,documents:[]})]) {
    expect(readMaterialSelection([{taskId:'t',tags:['creative-material-selection:image'],createdAt:1,body}] as Asset[],'t','image')).toEqual(ids);
  }
  expect(()=>validateMaterialSelection(assets.map(a=>a.id),assets)).toThrow('30');
});
