import { expect, it } from 'vitest';
import { SIDEBAR_GROUPS, groupOfPage, PRIMARY_NAV, WORKSHOP_CHILDREN, OPS_GROUPS } from './nav-data';
it('所有公开页面唯一归属三个合并模块，自动发布属于系统', () => {
  expect(SIDEBAR_GROUPS.map(group => group.label)).toEqual(['规划与洞察', '内容与发布', '系统与账号']);
  const ids = SIDEBAR_GROUPS.flatMap(group => group.items.map(item => item.id));
  expect(new Set(ids).size).toBe(ids.length);
  const expected = new Set([...PRIMARY_NAV, ...WORKSHOP_CHILDREN, ...OPS_GROUPS.flatMap(group => group.children)].map(item => item.id));
  expect(new Set(ids)).toEqual(expected);
  expect(groupOfPage('calendar')).toBe('content');
  expect(groupOfPage('queue')).toBe('content');
  expect(groupOfPage('data')).toBe('planning');
  expect(groupOfPage('topics')).toBe('planning');
  expect(groupOfPage('diagnosis')).toBe('planning');
  expect(groupOfPage('weekly')).toBe('planning');
  expect(groupOfPage('autopublish')).toBe('system');
  expect(groupOfPage('comments')).toBeUndefined();
});

it("旧指挥中心归入工作台，导航只保留一个入口",()=>{expect(PRIMARY_NAV.filter(i=>i.id==="chat")).toHaveLength(1);expect(PRIMARY_NAV.some(i=>i.id==="command")).toBe(false);expect(groupOfPage("command")).toBe("planning");});
