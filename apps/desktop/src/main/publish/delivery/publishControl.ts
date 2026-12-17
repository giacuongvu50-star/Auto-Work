import { getSetting, setSetting } from '../../storage';
const KEY = 'publish_paused_globally';
export function publishingPaused(): boolean { return getSetting(KEY) === '1'; }
export function setPublishingPaused(paused: boolean) {
  if (typeof paused !== 'boolean') throw new Error('发布暂停参数无效');
  setSetting(KEY, paused ? '1' : '0');
  return {paused};
}
export function assertPublishingAllowed() {
  if (publishingPaused()) throw new Error('本机发布已暂停。可继续编辑和核对已提交作品；请到发布台账恢复后再发布。');
}
