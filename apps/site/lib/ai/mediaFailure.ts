import {MEDIA_SERVICE_MESSAGES} from '../../../../packages/core/src/providers/mediaServiceErrors';

/** Classify both v1 base_resp and v2 error envelopes without exposing their text. */
export function mediaFailure(httpStatus: number, payload: unknown, querying: boolean) {
  const p = payload && typeof payload === 'object' ? payload as Record<string, any> : {};
  const detail = typeof p.error?.message === 'string' ? p.error.message : typeof p.base_resp?.status_msg === 'string' ? p.base_resp.status_msg : '';
  const rawCode = p.base_resp?.status_code ?? p.error?.code;
  const messageCode = /\((\d{4,5})\)\s*$/.exec(detail)?.[1];
  const vendorCode = /^\d{4,5}$/.test(String(rawCode)) ? Number(rawCode) : messageCode ? Number(messageCode) : undefined;
  let code: string;
  if (vendorCode === 1008 || vendorCode === 2053) code = 'MEDIA_PROVIDER_BALANCE';
  else if ([1004, 2049].includes(vendorCode ?? 0) || httpStatus === 401) code = 'MEDIA_PROVIDER_AUTH';
  else if ([2022, 2061, 2068, 2069].includes(vendorCode ?? 0) || /(?:TokenPlan|Credit|套餐).{0,60}(?:不支持|not support)|(?:不支持|not support).{0,40}(?:MiniMax|model)/i.test(detail) || httpStatus === 403) code = 'MEDIA_PROVIDER_MODEL';
  else if ([1026, 1027, 1040, 1046].includes(vendorCode ?? 0)) code = 'MEDIA_PROVIDER_CONTENT';
  else if (vendorCode === 2056) code = 'MEDIA_PROVIDER_USAGE_LIMIT';
  else if (vendorCode === 1045) code = 'MEDIA_PROVIDER_CONCURRENCY';
  else if ([1002, 1039, 1041, 2045, 2046, 2047, 2062].includes(vendorCode ?? 0) || httpStatus === 429) code = 'MEDIA_PROVIDER_BUSY';
  else if ([2013, 2014, 1042].includes(vendorCode ?? 0) || httpStatus === 400 || httpStatus === 422) code = 'MEDIA_PROVIDER_PARAMS';
  else if ([1000, 1001, 1024, 1033, 2064, 2066].includes(vendorCode ?? 0) || httpStatus >= 500) code = 'MEDIA_PROVIDER_ERROR';
  else if (httpStatus === 402) code = 'MEDIA_PROVIDER_PAYMENT';
  else code = querying ? 'MEDIA_QUERY_FAILED' : 'MEDIA_REQUEST_REJECTED';
  return {code, error: MEDIA_SERVICE_MESSAGES[code], vendorCode};
}
