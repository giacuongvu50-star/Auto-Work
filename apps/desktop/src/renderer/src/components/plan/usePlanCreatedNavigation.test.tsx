// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePlanCreatedNavigation } from './usePlanCreatedNavigation';
afterEach(cleanup);
it('保存成功才跳转任务页，忽略其他工作空间并清理旧监听', () => {
  let listener: (event:{profileId:string;planId:string})=>void = () => {};
  const off = vi.fn();
  Object.defineProperty(window,'gravity',{configurable:true,value:{plan:{onCreated:(callback:typeof listener)=>{listener=callback;return off;}}}});
  const openTasks = vi.fn();
  const {rerender,unmount} = renderHook(({profileId})=>usePlanCreatedNavigation(profileId,openTasks),{initialProps:{profileId:'p1'}});
  expect(openTasks).not.toHaveBeenCalled();
  act(()=>listener({profileId:'p2',planId:'other'}));
  expect(openTasks).not.toHaveBeenCalled();
  act(()=>listener({profileId:'p1',planId:'new'}));
  expect(openTasks).toHaveBeenCalledOnce();
  rerender({profileId:'p2'});
  expect(off).toHaveBeenCalledOnce();
  act(()=>listener({profileId:'p1',planId:'late'}));
  expect(openTasks).toHaveBeenCalledOnce();
  unmount();expect(off).toHaveBeenCalledTimes(2);
});
