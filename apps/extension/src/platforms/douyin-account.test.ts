import { describe, expect, it } from 'vitest';
import { douyinAccountMetrics, readDouyinAccount } from './douyin-account';
import { accountStatsPatch, type AccountReadTask } from '../../../../packages/core/src/collection/accounts/account-collection';
const id = 'MS4wLjABAAAAabcdefghijklmnop';
const task: AccountReadTask = { protocolVersion: 'account-v2', platform: 'douyin', taskId: 'task', expectedAccountId: id };
const payload = (extra = {}) => ({ status_code: 0, user: { sec_uid: id, follower_count: 123, following_count: 0, aweme_count: '12', total_favorited: 456, ...extra } });
const snapshot = () => ({ id, metrics: douyinAccountMetrics(payload())! });
describe('抖音正式插件账号统计', () => {
  it('只取四项累计统计，精确零保留并能写入既有账号接口', () => {
    const result = readDouyinAccount('https://www.douyin.com/user/self', task, snapshot());
    expect(accountStatsPatch(result, task)).toEqual({ followerCount: 123, followingCount: 0, noteCount: 12, totalLikes: 456 });
  });
  it('缺失、约数、负数和非整数不被当成精确统计', () => {
    const metrics = douyinAccountMetrics(payload({ follower_count: '1.2万', following_count: -1, aweme_count: 1.2, total_favorited: undefined }))!;
    expect(Object.values(metrics).every(metric => metric.value === null)).toBe(true);
    expect(() => readDouyinAccount('https://www.douyin.com/user/self', task, { id, metrics })).toThrow('未提供');
  });
  it('失败或缺少本人身份的响应不采集', () => {
    expect(douyinAccountMetrics({ ...payload(), status_code: 1 })).toBeNull();
    expect(douyinAccountMetrics(payload({ sec_uid: null }))).toBeNull();
  });
  it('不允许公开他人页、身份缺失或账号不符', () => {
    expect(() => readDouyinAccount(`https://www.douyin.com/user/${id}`, task, snapshot())).toThrow('本人主页');
    expect(() => readDouyinAccount('https://www.douyin.com/user/self', task, null)).toThrow('登录');
    expect(() => readDouyinAccount('https://www.douyin.com/user/self', task, { ...snapshot(), id: 'MS4wLjABAAAAotheraccount' })).toThrow('不一致');
  });
  it('桌面端拒绝跨平台、旧协议、原文不符和额外字段', () => {
    const result = readDouyinAccount('https://www.douyin.com/user/self', task, snapshot());
    expect(() => accountStatsPatch(result, { ...task, platform: 'xiaohongshu' })).toThrow('不一致');
    expect(() => accountStatsPatch(result, { ...task, protocolVersion: 'account-v1' })).toThrow('不一致');
    expect(() => accountStatsPatch({ ...result, cookie: 'secret' }, task)).toThrow('字段');
    result.metrics.followerCount.value = 999;
    expect(() => accountStatsPatch(result, task)).toThrow('原文');
  });
});
