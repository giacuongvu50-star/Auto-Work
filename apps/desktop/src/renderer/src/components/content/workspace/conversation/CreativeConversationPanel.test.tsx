// @vitest-environment jsdom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import CreativeConversationPanel from './CreativeConversationPanel';
const initial={id:'new',taskId:'t',kind:'video',platform:'xiaohongshu',topic:'计划书',messages:[{role:'assistant',text:'你想让观众记住什么？'}]};
const reply={message:'先试试从工作场景出发。',question:'你更想看到哪种感觉？',suggestions:['不要像教程'],ideas:[{title:'接着把事做完',opening:'计划书之后，怎么做？',visual:'同一资料转方案和PPT',feeling:'有人接着完成后面的工作'}],understanding:'测试App计划书案例，不露脸无配音',uncertain:['没有完整录屏'],proposal:{goal:'看懂工作过程'}};
const next={...initial,id:'v1',messages:[...initial.messages,{role:'user',text:'没想好'},{role:'assistant',text:reply.message,reply}],reply};
const api={conversation:vi.fn(),conversationTurn:vi.fn(),confirmConversation:vi.fn()};
beforeEach(()=>{vi.clearAllMocks();api.conversation.mockResolvedValue(initial);api.conversationTurn.mockResolvedValue(next);api.confirmConversation.mockResolvedValue({...next,confirmed:true});Object.defineProperty(window,'gravity',{configurable:true,value:{creative:api}});});afterEach(cleanup);
it('单个输入开始，不自动调用模型；说不清时可以比较具体画面',async()=>{render(<CreativeConversationPanel taskId="t" kind="video" disabled={false} onConfirmed={async()=>{}}/>);await screen.findByText('你想让观众记住什么？');expect(screen.getAllByRole('textbox')).toHaveLength(1);expect(api.conversationTurn).not.toHaveBeenCalled();fireEvent.click(screen.getByText('我还没想清楚，先给我几个具体例子'));await screen.findByText('接着把事做完');expect(screen.getByText('同一资料转方案和PPT')).toBeTruthy();fireEvent.click(screen.getByText('更接近这个感觉'));await waitFor(()=>expect(api.conversationTurn).toHaveBeenCalledTimes(2));expect(api.conversationTurn.mock.calls[1][4]).toContain('接着把事做完');});
it('错误保留输入并复用请求ID重试；确认才进入参考',async()=>{api.conversationTurn.mockRejectedValueOnce(Error('暂时离线'));const confirmed=vi.fn();render(<CreativeConversationPanel taskId="t" kind="video" disabled={false} onConfirmed={confirmed}/>);const input=await screen.findByLabelText('你的想法');fireEvent.change(input,{target:{value:'没想好'}});fireEvent.click(screen.getByText('发送想法'));await screen.findByText('暂时离线');expect((input as HTMLTextAreaElement).value).toBe('没想好');const id=api.conversationTurn.mock.calls[0][3];fireEvent.click(screen.getByText('发送想法'));await screen.findByText('方向对了，接着看参考');expect(api.conversationTurn.mock.calls[1][3]).toBe(id);expect(confirmed).not.toHaveBeenCalled();fireEvent.click(screen.getByText('方向对了，接着看参考'));await waitFor(()=>expect(api.confirmConversation).toHaveBeenCalledWith('t','video','v1'));expect(confirmed).toHaveBeenCalledTimes(1);});
it('有未发送的修改时不能跳过它确认旧方向',async()=>{api.conversation.mockResolvedValue(next);render(<CreativeConversationPanel taskId="t" kind="video" disabled={false} onConfirmed={async()=>{}}/>);await screen.findByText('方向对了，接着看参考');fireEvent.change(screen.getByLabelText('你的想法'),{target:{value:'我想改开头'}});expect((screen.getByText('方向对了，接着看参考') as HTMLButtonElement).disabled).toBe(true);});
it('点击建议时把已经写下的补充一起发送，不丢掉用户输入',async()=>{render(<CreativeConversationPanel taskId="t" kind="video" disabled={false} onConfirmed={async()=>{}}/>);const input=await screen.findByLabelText('你的想法');fireEvent.change(input,{target:{value:'不要口播'}});fireEvent.click(screen.getByText('我还没想清楚，先给我几个具体例子'));await waitFor(()=>expect(api.conversationTurn).toHaveBeenCalled());expect(api.conversationTurn.mock.calls[0][4]).toBe('不要口播\n我还没想清楚，先给我几个具体例子');});
it('可直接推荐样式，不要求先填写答案',async()=>{render(<CreativeConversationPanel taskId="t" kind="video" disabled={false} onConfirmed={async()=>{}}/>);fireEvent.click(await screen.findByText('按当前任务推荐样式'));await waitFor(()=>expect(api.conversationTurn).toHaveBeenCalled());expect(api.conversationTurn.mock.calls[0][4]).toBe('按当前任务推荐样式');});

it('视频单选构想后直接采用并继续，不再要求页面底部确认',async()=>{
 api.conversation.mockResolvedValue(next);const confirmed=vi.fn();
 render(<CreativeConversationPanel taskId="t" kind="video" disabled={false} continueOnChoice onConfirmed={confirmed}/>);
 fireEvent.click(await screen.findByText('选这个，继续'));
 await waitFor(()=>expect(confirmed).toHaveBeenCalledTimes(1));
 expect(api.confirmConversation).toHaveBeenCalledWith('t','video','v1');
});
it('选构想后仍缺必要信息时留在当前问题，不确认未完成的方案',async()=>{
 api.conversation.mockResolvedValue(next);api.conversationTurn.mockResolvedValue({...next,reply:{...reply,proposal:undefined,question:'需要用哪份素材？'}});const confirmed=vi.fn();
 render(<CreativeConversationPanel taskId="t" kind="video" disabled={false} continueOnChoice onConfirmed={confirmed}/>);
 fireEvent.click(await screen.findByText('选这个，继续'));await screen.findByText('需要用哪份素材？');
 expect(api.confirmConversation).not.toHaveBeenCalled();expect(confirmed).not.toHaveBeenCalled();
});
