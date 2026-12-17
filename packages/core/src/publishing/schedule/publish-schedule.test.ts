import { describe, expect, it } from "vitest";
import { DEADLINE_HOURS_KEY_BY_CHANNEL, publishHold, unattendedDeadline } from "./publish-schedule";
import type { Channel, PublishJob, PublishJobPayload } from "../../types";

type HoldJob = Pick<PublishJob, "channel" | "scheduledAt" | "lastError" | "payload">;
const payload = (dispatch?: "adapter" | "extension"): PublishJobPayload =>
  ({ variantId: "v", title: "t", body: "b", hashtags: [], coverPaths: [], ...(dispatch ? { dispatch } : {}) });
const job = (channel: Channel, scheduledAt: number, lastError: string | null = null, dispatch?: "adapter" | "extension"): HoldJob =>
  ({ channel, scheduledAt, lastError, payload: payload(dispatch) });
const now = 1_000_000;
/** 默认上下文:一切就绪。每条用例只翻自己要测的那一项,免得漏改一个字段把判据测歪 */
const ready = { channelEnabled: true, accountNeedsConsent: false, pluginAvailable: true, now };

describe("publishHold —— 一条排队任务卡在哪一步", () => {
  it("顺序就是闸门顺序:能力位 > 开关 > 同意", () => {
    // 抖音/B站没有可用的无人值守执行器 —— 哪怕开关开着、也同意了,它**不会**自动发出去
    expect(publishHold(job("douyin", 0), ready)).toBe("channel-not-automatic");
    // 不支持时不该被更靠后的原因盖掉:否则会显示成「还没到点」,让人一直等一个不会发生的事
    expect(publishHold(job("douyin", now + 10_000), { ...ready, channelEnabled: false, accountNeedsConsent: true })).toBe("channel-not-automatic");
    expect(publishHold(job("xiaohongshu", 0), { ...ready, channelEnabled: false, accountNeedsConsent: true })).toBe("channel-off");
    expect(publishHold(job("xiaohongshu", 0), { ...ready, accountNeedsConsent: true })).toBe("needs-consent");
  });

  it("被顺延过的看 lastError;没到点的说「还没到点」;都不挡就返 null(下一轮拣它)", () => {
    expect(publishHold(job("xiaohongshu", now + 86_400_000, "今日频率已达上限,推到次日 9 点"), ready)).toBe("rescheduled");
    expect(publishHold(job("xiaohongshu", now, "标题共30字，最多20字"), ready)).toBe("dispatch-error");
    expect(publishHold(job("xiaohongshu", now + 60_000), ready)).toBe("waiting");
    expect(publishHold(job("xiaohongshu", now - 1), ready)).toBeNull();
  });

  describe("等条件:插件路径要插件连着(docs/41 §3.3)", () => {
    it("到点了而插件没连 → plugin-offline", () => {
      expect(publishHold(job("zhihu", now - 1, null, "extension"), { ...ready, pluginAvailable: false })).toBe("plugin-offline");
    });

    it("⚠️ 没到点时说的是「还没到点」—— 这时候喊「插件没连」会让人白去开浏览器", () => {
      expect(publishHold(job("zhihu", now + 60_000, null, "extension"), { ...ready, pluginAvailable: false })).toBe("waiting");
    });

    it("⚠️ playwright 那条与插件无关:插件没连照样返 null", () => {
      // 小红书的排队任务走 adapter(自己开浏览器)。把它也说成「等插件」是纯粹的误导。
      expect(publishHold(job("xiaohongshu", now - 1, null, "adapter"), { ...ready, pluginAvailable: false })).toBeNull();
      // 老数据没有 dispatch 字段,按 adapter 解释(与 extensionDispatchBlock 同一口径)
      expect(publishHold(job("xiaohongshu", now - 1), { ...ready, pluginAvailable: false })).toBeNull();
    });

    it("插件连着就不挡", () => {
      expect(publishHold(job("zhihu", now - 1, null, "extension"), ready)).toBeNull();
    });
  });
});

describe("unattendedDeadline —— 前提不满足最多等到什么时候", () => {
  const 某天中午 = new Date(2026, 8, 24, 12, 0, 0, 0).getTime();

  it("默认等到计划时刻**当天结束**", () => {
    const end = new Date(unattendedDeadline(某天中午));
    expect([end.getFullYear(), end.getMonth(), end.getDate()]).toEqual([2026, 8, 24]);
    expect([end.getHours(), end.getMinutes(), end.getSeconds()]).toEqual([23, 59, 59]);
  });

  it("配了小时数就按小时数", () => {
    expect(unattendedDeadline(某天中午, 2)).toBe(某天中午 + 2 * 3_600_000);
  });

  it("⚠️ 配置读出来是空串 / 非数字 / 负数时退回当天结束,而不是算出一个已经过期的时刻", () => {
    // settings 存的是字符串:Number("") === 0、Number("abc") === NaN。
    // 不兜底的话截止时间会等于(或早于)计划时刻,每条任务一到点就立刻转人工。
    const 当天结束 = unattendedDeadline(某天中午);
    expect(unattendedDeadline(某天中午, Number(""))).toBe(当天结束);
    expect(unattendedDeadline(某天中午, Number("abc"))).toBe(当天结束);
    expect(unattendedDeadline(某天中午, -1)).toBe(当天结束);
    expect(unattendedDeadline(某天中午, null)).toBe(当天结束);
    expect(unattendedDeadline(某天中午, undefined)).toBe(当天结束);
  });

  it("每个渠道都有自己的截止时间键(Channel 加新值时必须同步)", () => {
    const channels: Channel[] = ["xiaohongshu", "zhihu", "bilibili", "douyin"];
    for (const c of channels) expect(DEADLINE_HOURS_KEY_BY_CHANNEL[c], `${c} 没有截止时间键`).toBeTruthy();
    expect(new Set(Object.values(DEADLINE_HOURS_KEY_BY_CHANNEL)).size).toBe(channels.length);
  });
});

import { validatePublishTime, assertScheduleEditable } from './publish-schedule';
it('用户排期只接受未来的有限时间',()=>{
 for(const value of [NaN,Infinity,0,100,'200',null])expect(()=>validatePublishTime(value,100)).toThrow('未来');
 expect(()=>validatePublishTime(undefined,100)).not.toThrow();
 expect(()=>validatePublishTime(101,100)).not.toThrow();
});
it('已执行或已有回执的任务不可取消或改期',()=>{
 const queued={status:'queued' as const,payload:payload(),startedAt:null,publishRecordId:null};
 expect(()=>assertScheduleEditable(queued)).not.toThrow();
 expect(()=>assertScheduleEditable({...queued,status:'uploading'})).toThrow('已开始');
 expect(()=>assertScheduleEditable({...queued,startedAt:1})).toThrow('已开始');
 expect(()=>assertScheduleEditable({...queued,publishRecordId:'r'})).toThrow('已开始');
});
