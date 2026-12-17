import {describe,expect,it} from 'vitest';
import {parseProductionBrief} from '@gravity/core';
import {applyScreenplayEdits} from './storyEditor';

const brief=parseProductionBrief({intent:'司机递还手套',duration:12,workflow:'studio',scriptType:'story',ratio:'9:16',audio:'silent'});
describe('剧本修订',()=>{
  it('保留未指明修改的段落和换行',()=>{
    expect(applyScreenplayEdits('开门。\n花束落地。\n挥手。',[{before:'花束',after:'雨伞'}],brief)).toBe('开门。\n雨伞落地。\n挥手。');
  });
  it('歧义或互相覆盖的修改不能落稿',()=>{
    expect(()=>applyScreenplayEdits('挥手，挥手。',[{before:'挥手',after:'点头'}],brief)).toThrow('不唯一');
    expect(()=>applyScreenplayEdits('举手挥动',[{before:'举手',after:'抬手'},{before:'手挥动',after:'手停住'}],brief)).toThrow('重叠');
  });
  it('静音片拒绝配上音效的稿件',()=>{
    expect(()=>applyScreenplayEdits('开门。\n【音效】脚步声',[],brief)).toThrow('静音');
    expect(applyScreenplayEdits('开门。\n【音效】无',[],brief)).toContain('开门');
  });
});
