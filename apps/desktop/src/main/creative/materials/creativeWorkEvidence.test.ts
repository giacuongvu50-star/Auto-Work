import {it,expect} from 'vitest';
import {parsePublicWorkEvidence} from './creativeWorkEvidence';
const url='https://www.douyin.com/video/123';
const html=(v:unknown)=>'<script type="application/ld+json">'+JSON.stringify(v)+'</script>';
it('只提取明确属于当前作品的结构化计数，保留时间与来源',()=>{const r=parsePublicWorkEvidence(html({'@type':'VideoObject',url,uploadDate:'2026-01-01',interactionStatistic:[{interactionType:'https://schema.org/LikeAction',userInteractionCount:'123'},{interactionType:'WatchAction',userInteractionCount:0}]}),url,'video');expect(r?.metrics).toEqual({likes:123,views:0});expect(r?.sourceUrl).toBe(url);expect(r?.scope).toContain('非平台认证');});
it('不把页面其他作品或跨服务计数算到当前作品',()=>{expect(parsePublicWorkEvidence(html({'@type':'VideoObject',url:url+'4',interactionStatistic:{interactionType:'LikeAction',userInteractionCount:999}}),url,'video')).toBeUndefined();const r=parsePublicWorkEvidence(html({'@type':'VideoObject',url,interactionStatistic:{interactionType:'LikeAction',userInteractionCount:999,interactionService:{name:'other'}}}),url,'video');expect(r?.metrics).toEqual({});});
it('不从摘要数字、损坏JSON或类型不符的对象猜测指标',()=>{expect(parsePublicWorkEvidence('爆款100万播放 '+html({'@type':'ImageObject',url}),url,'video')).toBeUndefined();});
