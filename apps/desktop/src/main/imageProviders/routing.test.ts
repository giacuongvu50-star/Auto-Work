import {expect,it} from 'vitest';
import {routeImageGeneration} from './routing';
it('uses MiniMax for both quality levels',()=>{
 expect(routeImageGeneration({quality:'quick'})).toEqual({quality:'quick',source:'minimax',modelId:'image-01-live'});
 expect(routeImageGeneration({quality:'standard'})).toEqual({quality:'standard',source:'minimax',modelId:'image-01'});
});
it('does not let style change the quality route',()=>{
 expect(routeImageGeneration({quality:'standard',style:'水彩',modelId:'image-01-live'})).toEqual({quality:'standard',source:'minimax',modelId:'image-01-live'});
 expect(routeImageGeneration({quality:'quick',style:'水彩'}).source).toBe('minimax');
});
it('supports MiniMax-only configuration and legacy jobs',()=>{
 expect(routeImageGeneration({})).toEqual({quality:'standard',source:'minimax',modelId:'image-01'});
 expect(routeImageGeneration({modelId:'image-01-live'}).source).toBe('minimax');
 expect(()=>routeImageGeneration({quality:'unknown'})).toThrow('质量');
});
