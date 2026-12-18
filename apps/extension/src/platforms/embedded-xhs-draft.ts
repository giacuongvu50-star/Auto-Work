import type { PublishCommand } from '../../../../packages/core/src/publishing/schedule/extension-publish';
import { checkDraft, fillPublish, preparePublish, uploadedImageState, visible } from './xiaohongshu-publish';

// This entry point has no submission step or access to the publish queue.
function current(command: PublishCommand, name: string) {
  return () => {
    if (location.origin !== 'https://creator.xiaohongshu.com' || location.pathname !== '/publish/publish')
      throw Error('小红书编辑页已切换');
    const names = [...document.querySelectorAll('.user-info .name-box')].filter(visible);
    if (names.length !== 1 || names[0].textContent?.trim() !== name)
      throw Error('小红书页面账号已变化，请重新核对');
    return command.expectedAccountId;
  };
}

export function verify(command: PublishCommand, name: string) {
  checkDraft(document, command, current(command, name));
  return command.images.length;
}

export async function fill(command: PublishCommand, name: string, images: string[]) {
  const identity = current(command, name);
  const empty = () => {
    const state = uploadedImageState(document);
    const fields = document.querySelectorAll<HTMLInputElement>('input[placeholder*="标题"],input[name="title"]');
    if (state.count || state.busy || state.failed || state.ambiguous ||
      [...fields].some(e => visible(e) && e.value.trim()) ||
      [...document.querySelectorAll('[contenteditable="true"]')].some(e => visible(e) && e.textContent?.trim()))
      throw Error('当前编辑页已有内容，请先人工核对，未重复上传');
  };
  // The editor shell finishes loading before its account header is hydrated.
  for (let i = 0; i < 100 && !document.querySelector('.user-info .name-box')?.textContent?.trim(); i++)
    await new Promise(resolve => setTimeout(resolve, 150));
  identity();
  empty();
  await preparePublish(document, command, identity);
  empty();
  const files = images.map((data, i) => new File([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))],
    command.images[i].name, { type: command.images[i].mime }));
  await fillPublish(document, command, files, identity, 'draft');
  const editor = document.querySelector<HTMLElement>('.ProseMirror[contenteditable="true"]');
  editor?.blur();
  return verify(command, name);

}
