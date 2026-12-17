import { secureHandle } from '../../ipcSecurity';
import { runSessionWork } from '../../sessionWork';
import { adoptGrowthIdea, controlGrowthLearning, readGrowthLearning } from './growthLearning';
import type { GrowthAdoption } from '@gravity/core';
export function registerGrowthLearningIpc() {
  secureHandle('growth-learning:state', (_e, profileId: string) => runSessionWork(()=>readGrowthLearning(profileId)));
  secureHandle('growth-learning:control', (_e, profileId: string, command: 'refresh'|'pause'|'resume') => runSessionWork(()=>controlGrowthLearning(profileId, command)));
  secureHandle('growth-learning:adopt', (_e, input: GrowthAdoption) => adoptGrowthIdea(input));
}
