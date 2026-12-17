import {expect,it} from 'vitest';
import {resolveReferenceWindows} from './production-reference-window';
const reference={duration:30.25,segments:[[0,2],[2,5],[5,8],[8,11],[11,15],[15,22],[22,30.25]].map(([start,end],i)=>({id:`segment-${i+1}`,start,end}))} as any;
it('repairs the repeated [2,6] incident without changing selected evidence or actions',()=>{
 const draft={shots:[['segment-1'],['segment-2','segment-3'],['segment-4','segment-5'],['segment-6'],['segment-7']].map((referenceIds,i)=>({id:`s${i+1}`,referenceIds,referenceWindow:i?{start:2,end:6}:{start:0,end:2},action:'保留动作',render:{visual:'保留画面'}}))};
 const original=structuredClone(draft),fixed=resolveReferenceWindows(draft,reference);
 expect(fixed.shots.map((s:any)=>s.referenceWindow)).toEqual([{start:0,end:2},{start:2,end:6},{start:8.5,end:14.5},{start:15.5,end:21.5},{start:23.125,end:29.125}]);
 expect(draft).toEqual(original);
 fixed.shots.forEach((s:any,i:number)=>expect({...s,referenceWindow:original.shots[i].referenceWindow}).toEqual(original.shots[i]));
 expect(resolveReferenceWindows(fixed,reference)).toEqual(fixed);
});
it('preserves valid deliberate excerpts and leaves unknown or impossible references for validation',()=>{
 for(const shot of [{referenceIds:['segment-7'],referenceWindow:{start:24,end:26}}, {referenceIds:['missing'],referenceWindow:{start:2,end:6}}, {referenceIds:['segment-1','segment-7'],referenceWindow:{start:2,end:6}}])expect(resolveReferenceWindows({shots:[shot]},reference).shots[0]).toEqual(shot);
});
it('bounds short evidence at source edges and handles absent references',()=>{
 const r={duration:4,segments:[{id:'a',start:0,end:0.5},{id:'b',start:3.5,end:4}]} as any;
 expect(resolveReferenceWindows({shots:[{referenceIds:['a']},{referenceIds:['b']}]},r).shots.map((s:any)=>s.referenceWindow)).toEqual([{start:0,end:2},{start:2,end:4}]);
 const draft={shots:[]};expect(resolveReferenceWindows(draft,null)).toBe(draft);
});
