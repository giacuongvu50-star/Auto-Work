// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { WorkbenchStateProvider, useWorkbenchState } from './useWorkbenchState';
afterEach(cleanup);
it('新建档案立即清空旧状态，旧请求晚到不会恢复旧档案', async () => {
 let emit!:(event:unknown)=>void;
 let finish!:(value:unknown)=>void;
 const state=vi.fn().mockResolvedValueOnce({profile:{id:'old',name:'旧档案'}}).mockImplementationOnce(()=>new Promise(r=>finish=r)).mockResolvedValue({profile:null});
 Object.defineProperty(window,'gravity',{configurable:true,value:{workbench:{state,recomputeStatus:async()=>null},chat:{onEvent:(cb:typeof emit)=>{emit=cb;return ()=>{};}}}});
 function View(){const {state}=useWorkbenchState();return <div>{state?.profile?.name??'全新空间'}</div>}
 render(<WorkbenchStateProvider><View/></WorkbenchStateProvider>);
 await screen.findByText('旧档案');
 act(()=>emit({type:'state-changed'}));
 await waitFor(()=>expect(state).toHaveBeenCalledTimes(2));
 act(()=>emit({type:'state-changed',chatReset:true}));
 await waitFor(()=>expect(state).toHaveBeenCalledTimes(3));
 expect(screen.queryByText('旧档案')).toBeNull();
 await act(async()=>finish({profile:{id:'old',name:'旧档案'}}));
 expect(screen.queryByText('旧档案')).toBeNull();
 expect(screen.getByText('全新空间')).toBeTruthy();
});
