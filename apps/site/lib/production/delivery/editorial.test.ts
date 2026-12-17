import { expect, it } from 'vitest';
import { keepTrimmedBlackOutsidePicture, validateCuts } from './editorial';

const sources = [{id:'reaction',frames:120},{id:'speaker',frames:120}];
const cuts = [{id:'reaction',head:0,tail:6,pictureDelay:4,evidence:'小陈抬眼后切画面'},
  {id:'speaker',head:6,tail:0,pictureDelay:0,evidence:'保留老板开口和完整对白'}];
it('允许画面晚切，声音先入，同时保留可还原的原镜号和剪辑证据',()=>{
  expect(validateCuts(cuts,sources,240)).toEqual(cuts);
});
it('拒绝借用不存在的源帧、更换顺序、截空片段或大幅变速',()=>{
  for(const proposal of [
    [{...cuts[0],pictureDelay:7},cuts[1]], [{...cuts[0],pictureDelay:-7},cuts[1]],
    [cuts[1],cuts[0]], [cuts[0],{...cuts[1],head:120}],
    [{...cuts[0],head:40},cuts[1]], [cuts[0],{...cuts[1],pictureDelay:1}],
  ]) expect(()=>validateCuts(proposal,sources,240)).toThrow();
});

it('提前切画面不会重新引入下一镜已剔除的黑头，声音仍在原计划位置',()=>{
  const proposed = [{...cuts[0],pictureDelay:-6},cuts[1]];
  const adjusted = keepTrimmedBlackOutsidePicture(proposed,[{}, {blackHead:5}]);
  expect(adjusted[0].pictureDelay).toBe(-1);
  expect(adjusted[1].head).toBe(6);
});
