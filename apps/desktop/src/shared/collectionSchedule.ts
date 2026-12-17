import type { Channel } from '@gravity/core';
export interface ScheduledWork {
  channel?: Channel; accountName?: string;
  id: string; accountId: string; title: string; fingerprint: string;
  nextAt: number; lastAttempt?: number; lastSuccess?: number;
  result?: string; blocked?: string;
}
export interface CollectionScheduleState {
  enabled: boolean; intervalHours: 3 | 6; works: ScheduledWork[];
  message: string; runningId?: string;
}
