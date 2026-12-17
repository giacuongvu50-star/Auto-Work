import { randomUUID } from 'node:crypto';
import { getSetting, setSetting } from '../../storage';

const KEY = 'workspace_device_id';
/** Installation identity, not an auth credential. Sign-out must not remove it. */
export function workspaceHeaders(): Record<string, string> {
  let id = getSetting(KEY);
  if (!id || !/^[a-f0-9-]{36}$/.test(id)) {
    id = randomUUID();
    setSetting(KEY, id);
  }
  // Retain session-v1 for servers that have not yet learned the device header.
  return { 'X-Gravity-Workspace': 'session-v1', 'X-Gravity-Workspace-Device': id };
}
