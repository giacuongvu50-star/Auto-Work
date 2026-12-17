// @vitest-environment jsdom
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import ReferenceCreativePanel from './ReferenceCreativePanel';
vi.mock('../../images/GeneratedImagePreview',()=>({default:()=> <div>作品预览</div>}));
vi.mock('../../generation/OpenInPlayer',()=>({default:()=> <div>视频预览</div>}));
const state={references:[{id:'ref',title:'测试参考',type:'image',source:'reference'}],materials:[{id:'own',title:'自有截图',type:'image',filePath:'/own.png'}],drafts:[],outputs:[],reviews:[]};
const api={discover:vi.fn(),openReference:vi.fn(),fetchReference:vi.fn(),state:vi.fn(),analyze:vi.fn(),render:vi.fn(),import:vi.fn(),search:vi.fn(),review:vi.fn()};
const tasks=[{id:'t',planId:'p',topic:'测试',format:'note',channel:'xiaohongshu',status:'todo'}] as any;
beforeEach(()=>{localStorage.clear();vi.clearAllMocks();api.state.mockResolvedValue(state);Object.defineProperty(window,'gravity',{configurable:true,value:{creative:api}})});afterEach(cleanup);
it('只有链接时不能跳过真实参考拆解',async()=>{render(<ReferenceCreativePanel kind="image" tasks={tasks}/>);await screen.findByText('自有截图');fireEvent.change(screen.getByLabelText('参考库作品'),{target:{value:'ref'}});fireEvent.click(screen.getByLabelText(/自有截图/));expect((screen.getByRole('button',{name:'拆解参考并编排素材'}) as HTMLButtonElement).disabled).toBe(true);expect(api.analyze).not.toHaveBeenCalled();});
it('将实际参考与自有素材ID交给拆解，不直接进入生成',async()=>{api.state.mockResolvedValue({...state,references:[{...state.references[0],filePath:'/ref.png'}]});render(<ReferenceCreativePanel kind="image" tasks={tasks}/>);await screen.findByText('自有截图');fireEvent.change(screen.getByLabelText('参考库作品'),{target:{value:'ref'}});fireEvent.click(screen.getByLabelText(/自有截图/));fireEvent.click(screen.getByRole('button',{name:'拆解参考并编排素材'}));await waitFor(()=>expect(api.analyze).toHaveBeenCalledWith('t','image','ref',['own']));expect(api.render).not.toHaveBeenCalled();});
it('修改制作单后禁止用旧方案生成，必须先保存新版本',async()=>{
 const draft={id:'d',taskId:'t',kind:'image',topic:'测试',referenceId:'ref',materialIds:['own'],analysis:{hook:'焦点',composition:'构图',rhythm:'层级',selling:'展示',limits:'未知',evidence:['画面证据']},plan:{title:'测试',body:'配文',palette:'light',layout:'hero',shots:[{assetId:'own',durationSec:4,heading:'原标题',caption:'辅助说明',narration:'台词',reason:'依据素材'}]}};
 api.state.mockResolvedValue({...state,references:[{...state.references[0],filePath:'/ref.png'}],drafts:[draft]});
 render(<ReferenceCreativePanel kind="image" tasks={tasks}/>);await screen.findByLabelText('画面标题 1');
 fireEvent.change(screen.getByLabelText('画面标题 1'),{target:{value:'修改后的标题'}});
 expect((screen.getByRole('button',{name:'按制作单生成图片'}) as HTMLButtonElement).disabled).toBe(true);
 expect(screen.getByRole('button',{name:'保存修改后的制作单'})).toBeTruthy();expect(api.render).not.toHaveBeenCalled();
});

it('搜索候选可先查看，读取原文件成功后才选中真实参考，不自动生成',async()=>{
 api.discover.mockResolvedValue([{title:'公开演示',url:'https://example.com/demo',snippet:'真实摘要'}]);
 api.fetchReference.mockResolvedValue('downloaded');
 render(<ReferenceCreativePanel kind="image" tasks={tasks}/>);await screen.findByText('自有截图');
 fireEvent.click(screen.getByRole('button',{name:'搜索参考'}));await screen.findByText('公开演示');
 expect(api.analyze).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'在 App 内查看'}));
 await waitFor(()=>expect(api.openReference).toHaveBeenCalledWith('t','image','https://example.com/demo'));
 expect(api.fetchReference).not.toHaveBeenCalled();
 expect(api.analyze).not.toHaveBeenCalled();
 api.state.mockResolvedValue({...state,references:[{id:'downloaded',title:'公开演示',type:'image',source:'reference',filePath:'/reference.png'}]});
 await waitFor(()=>expect((screen.getByRole('button',{name:'读取原文件用于分析'}) as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(screen.getByRole('button',{name:'读取原文件用于分析'}));
 await screen.findByText('参考原文件已保存，可以开始拆解。');
 expect(api.fetchReference).toHaveBeenCalledWith('t','image','https://example.com/demo','公开演示');
 expect((screen.getByLabelText('参考库作品') as HTMLSelectElement).value).toBe('downloaded');
 expect(api.render).not.toHaveBeenCalled();
});
