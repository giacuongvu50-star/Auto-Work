"use client";

import { useState } from "react";
import { ConsoleTrend } from "./ConsoleSections";

export default function UserGrowthTrend({ values }: { values: { label: string; value: number }[] }) {
  const [days, setDays] = useState(7);
  return <ConsoleTrend title="用户新增" note={`近 ${days} 天注册人数 · 按 UTC 日期统计，含今天`} values={values.slice(-days)} controls={
    <label className="console-trend-range">统计周期
      <select value={days} onChange={event => setDays(Number(event.target.value))} aria-label="用户新增统计周期">
        <option value={7}>近 7 天</option><option value={15}>近 15 天</option><option value={30}>近 30 天</option>
      </select>
    </label>
  }/>;
}
