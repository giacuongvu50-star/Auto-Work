import {apiBaseUrl,getApiToken} from '../../apiClient';
import {getMiniMaxKey} from '../../secrets';
import {PLATFORM_MINIMAX} from './minimaxTransport';
/** Signed-in users use platform credentials. Offline BYOK remains available for existing local workflows. */
export function getMiniMaxAccess():string|null{return apiBaseUrl()&&getApiToken()?PLATFORM_MINIMAX:getMiniMaxKey();}
