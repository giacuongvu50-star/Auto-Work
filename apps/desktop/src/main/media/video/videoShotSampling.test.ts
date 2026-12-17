import { expect,it } from 'vitest';
import { shotSampleTimes } from './videoShotSampling';

it('保留短开场、每次切镜两侧与尾帧附近，顺序唯一',()=>{
  const times=shotSampleTimes({start:0,end:6},[.18,2.4,2.4,NaN,9]);
  expect(times).toEqual([...new Set(times)].sort((a,b)=>a-b));
  expect(times).toEqual(expect.arrayContaining([0,.09,.139,.18,1.29,2.36,2.4,4.2,5.96]));
  expect(times.every(t=>t>=0&&t<6)).toBe(true);
});
it('非零选段保留起点且补采开场，不能读到选段外',()=>{
  const times=shotSampleTimes({start:12,end:18},[11,13,19]);
  expect(times[0]).toBe(12);expect(times).toContain(12.25);expect(times.at(-1)).toBe(17.96);
});
it('超预算明确缩短片段而非静默丢镜头',()=>{
  expect(()=>shotSampleTimes({start:0,end:6},Array.from({length:20},(_,i)=>(i+1)/4))).toThrow('更短片段');
  expect(()=>shotSampleTimes({start:0,end:100},[])).toThrow('更短片段');
  expect(()=>shotSampleTimes({start:6,end:0},[])).toThrow();
});
