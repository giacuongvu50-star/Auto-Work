export const BROWSER_HOME_URL = 'https://www.baidu.com/';
export interface WorkspaceTab {
  id: string; title: string; url: string; loading: boolean; error: string;
  accountId: string | null; canGoBack: boolean; canGoForward: boolean;
  zoom?: number;
}
export interface BrowserWorkspaceState {
  profileId: string;
  tabs: WorkspaceTab[]; activeId: string | null;
  control: 'human' | 'ai'; message: string; running: boolean;
  entries: { id: string; role: 'user' | 'assistant'; text: string }[];
}
export interface WorkspaceBounds { x: number; y: number; width: number; height: number }
export type WorkspaceCommand =
  | { kind: 'open'; url: string; accountId?: string }
  | { kind: 'select' | 'close'; id: string }
  | { kind: 'navigate'; url: string }
  | { kind: 'zoom'; factor: number | 'fit' }
  | { kind: 'back' | 'forward' | 'reload' | 'takeover' }
  | { kind: 'run'; goal: string; text?: string; readOnly: boolean };
