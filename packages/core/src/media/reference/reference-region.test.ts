import {it,expect} from 'vitest';
import {parseReferenceRegion,sameReferenceRegion,referenceCropFilter} from './reference-region';
import {parseVideoEffectSelection} from '../../prompts/videoEffect';
import {cleanLegacyGuidedOutline,type GuidedVideoOutline} from '../../prompts/guidedVideo';
import {visibilityConflict} from '../../production/direction/video-script-safety';
it('validates normalized regions and round-trips through the selection contract',()=>{
 const region={x:.3,y:.5,width:.4,height:.3};
 expect(parseVideoEffectSelection({start:0,end:6,focus:'look',region}).region).toEqual(region);
 expect(sameReferenceRegion(undefined,{x:0,y:0,width:1,height:1})).toBe(true);
 for(const invalid of [{...region,x:-1},{...region,width:2},{...region,height:0},{...region,x:NaN},{...region,y:Infinity},{...region,width:'1'}])expect(()=>parseReferenceRegion(invalid)).toThrow();
 expect(referenceCropFilter(region)).toContain('floor(iw*0.7/2)*2-ceil(iw*0.3/2)*2');
});
it('rejects positive face visibility conflicts without misreading negated lip requirements',()=>{
 expect(visibilityConflict('下巴以下，口型自然')).toBe(true);
 expect(visibilityConflict('不露脸；展示眼神')).toBe(true);
 expect(visibilityConflict('下巴以下；不要求口型同步')).toBe(false);
 expect(visibilityConflict('正面自拍；口型自然')).toBe(false);
});
it('removes unconfirmed legacy speech and embedded prompt without overwriting history or approved speech',()=>{
 const outline={continuity:'不露脸',shots:[{title:'开口说一句',picture:'下巴以下伸手开门',prompt:'记录者说今天下班了，口型自然，然后开门',camera:'selfie',speech:{kind:'dialogue',speaker:'我',text:'今天下班了'}}]} as GuidedVideoOutline;
 const original=JSON.stringify(outline),clean=cleanLegacyGuidedOutline(outline);
 expect(clean.issues).toHaveLength(2);expect(clean.outline.shots[0].speech).toBe(null);
 expect(JSON.stringify(clean.outline)).not.toContain('今天下班');expect(JSON.stringify(outline)).toBe(original);
 expect(cleanLegacyGuidedOutline(outline,[0]).outline.shots[0].speech).toEqual(outline.shots[0].speech);
});
