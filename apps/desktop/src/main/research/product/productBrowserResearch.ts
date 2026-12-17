import { activeBrowserWorkspace } from '../../browserWorkspace';

export async function researchProduct(url: string, signal?: AbortSignal) {
  const workspace = await activeBrowserWorkspace();
  return workspace.readProduct(url, signal ?? new AbortController().signal);
}
