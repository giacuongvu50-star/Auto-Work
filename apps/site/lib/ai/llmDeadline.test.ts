import {expect,it} from 'vitest';
import {llmRequestDeadline,productionLLMRequest,llmOutputBudget} from './llmDeadline';
it('HTTP headers cannot extend the default deadline; only a marked in-process request can',()=>{
 const request=new Request('https://example.test',{headers:{'x-gravity-internal-production':'true'}});
 expect(llmRequestDeadline(request)).toBe(120_000);
 expect(llmRequestDeadline(productionLLMRequest(request))).toBe(240_000);
 expect(llmRequestDeadline(request.clone())).toBe(120_000);
});

it('public budgets stay bounded while internal production can request 16000 tokens',()=>{
 const req=new Request('https://example.test',{headers:{'x-gravity-internal-production':'true'}});
 expect(llmOutputBudget(req,16000)).toBe(8192);
 productionLLMRequest(req);expect(llmOutputBudget(req,16000)).toBe(16000);
 expect(llmOutputBudget(req,999999)).toBe(16000);expect(llmOutputBudget(req,8000)).toBe(8000);
 expect(llmOutputBudget(req.clone(),16000)).toBe(8192);expect(llmOutputBudget(req,undefined)).toBe(8192);
});
