// Only an in-process caller can mark a Request. HTTP headers cannot extend the deadline.
const structuredRequests=new WeakSet<Request>();
export function productionLLMRequest(request:Request){structuredRequests.add(request);return request;}
export function llmRequestDeadline(request:Request){return structuredRequests.has(request)?240_000:120_000;}

/** Public requests stay capped; only the server's production workflow gets its declared script budget. */
export function llmOutputBudget(request:Request,raw:unknown){
 const cap=structuredRequests.has(request)?16000:8192;
 return typeof raw==='number'&&Number.isFinite(raw)?Math.min(cap,Math.max(1,Math.floor(raw))):8192;
}
