// @vitest-environment jsdom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';import '@testing-library/jest-dom/vitest';
import {DEFAULT_REPLICA_OPTIONS,type PlanTask,type ReplicaPlan} from '@gravity/core';
import ReferenceReplicaPanel from './ReferenceReplicaPanel';
vi.mock('./ReplicaCompare',()=>({default:({onViewed}:any)=><button onClick={onViewed}>播放完成</button>}));
vi.mock('../../generation/OpenInPlayer',()=>({default:()=>null}));
const task={id:'t',topic:'咖啡',format:'video_script',status:'todo'} as PlanTask;
const refs=[{id:'ref',taskId:'t',type:'video',title:'参考视频',filePath:'/ref.mp4'}] as any;
const shot={id:'s1',start:0,end:3,title:'拿杯',observed:{picture:'原片杯子',action:'拿起',camera:'推进',speech:'你好',sound:'环境声',uncertainty:''},target:{picture:'自己的杯子',action:'慢慢拿起',camera:'推进',dialogue:'你好',sound:'环境声',subtitle:''}};
const plan:ReplicaPlan={id:'p',taskId:'t',topic:'咖啡',referenceId:'ref',sourceHash:'h',duration:3,options:DEFAULT_REPLICA_OPTIONS,analysis:{kind:'audio-video',fps:4,hasAudio:true},summary:'开头动作值得保留',continuity:'同一只杯子',shots:[shot],createdAt:1};
let next:any;const revise=vi.fn(),generate=vi.fn(),judge=vi.fn(),createPlan=vi.fn();
beforeEach(()=>{vi.clearAllMocks();next={plan:structuredClone(plan),stale:false,outputs:[],accepted:[],reviews:[],jobs:[]};revise.mockImplementation(async(_t,_p,edit)=>{next.plan={...next.plan,...edit,id:'p2'};return next.plan;});generate.mockResolvedValue({});judge.mockResolvedValue(undefined);Object.defineProperty(window,'gravity',{configurable:true,value:{creative:{state:async()=>({materials:[]})},replica:{configuration:async()=>({available:true,generationConfigured:true}),state:async()=>structuredClone(next),revise,generate,judge,plan:createPlan}}});});
afterEach(cleanup);
it('修改镜头必须先保存，保存后才生成，其他事实保留',async()=>{render(<ReferenceReplicaPanel task={task} references={refs}/>);const input=await screen.findByLabelText('动作起止');fireEvent.change(input,{target:{value:'用双手慢慢拿起'}});expect(screen.getByRole('button',{name:'先生成这个镜头'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'保存修改'}));await waitFor(()=>expect(revise).toHaveBeenCalledTimes(1));await waitFor(()=>expect(screen.getByRole('button',{name:'先生成这个镜头'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'先生成这个镜头'}));await waitFor(()=>expect(generate).toHaveBeenCalledWith('t','p2','s1'));expect(revise.mock.calls[0]![2].shots[0].observed.speech).toBe('你好');});
it('必须播放后确认；重做只携带当前镜头和当前成果',async()=>{next.outputs=[{id:'out',shotId:'s1',shotKey:'key',planId:'p',filePath:'/out.mp4',hash:'h'}];render(<ReferenceReplicaPanel task={task} references={refs}/>);expect(await screen.findByRole('button',{name:'看过了，保留这个镜头'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'播放完成'}));fireEvent.click(screen.getByRole('button',{name:'看过了，保留这个镜头'}));await waitFor(()=>expect(judge).toHaveBeenCalledWith('t','p','s1','out',true));await waitFor(()=>expect(screen.getByRole('button',{name:'只重做这个镜头'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'只重做这个镜头'}));await waitFor(()=>expect(generate).toHaveBeenCalledWith('t','p','s1','out'));});
it('没有完整参考时不展示虚假的拆解操作',async()=>{next={stale:false,outputs:[],accepted:[],reviews:[],jobs:[]};render(<ReferenceReplicaPanel task={task} references={[]}/>);expect(await screen.findByText(/先在上方导入或录制完整视频/)).toBeVisible();expect(screen.queryByRole('button',{name:'分析声音与动作，生成制作单'})).toBeNull();});
it('服务未配置仍可手动制作，不把手动视为分析',async()=>{next={stale:false,outputs:[],accepted:[],reviews:[],jobs:[]};window.gravity.replica.configuration=async()=>({available:false,message:'音视频分析服务暂不可用，请稍后再试。',generationConfigured:false});render(<ReferenceReplicaPanel task={task} references={refs}/>);expect(await screen.findByRole('button',{name:'分析声音与动作，生成制作单'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'先建手动制作单'}));await waitFor(()=>expect(createPlan).toHaveBeenCalledWith('t','ref',DEFAULT_REPLICA_OPTIONS,true));});
it('用户只看到服务状态，没有密钥、地址、模型配置表单',async()=>{
 window.gravity.replica.configuration=async()=>({available:false,message:'音视频分析服务暂不可用，请稍后再试。',generationConfigured:true});
 render(<ReferenceReplicaPanel task={task} references={refs}/>);
 expect(await screen.findByText(/音视频分析服务暂不可用/)).toBeVisible();
 expect(screen.queryByLabelText(/API Key/)).toBeNull();expect(screen.queryByLabelText(/Base URL/)).toBeNull();expect(screen.queryByLabelText('分析模型')).toBeNull();expect(screen.queryByRole('button',{name:'保存服务配置'})).toBeNull();
});

it('拖动切点预览原片并通过制作单保存新的共同边界', async () => {
  next.plan.duration=6;
  next.plan.shots.push({...shot,id:'s2',start:3,end:6,title:'放杯'});
  window.gravity.replica.preview=vi.fn().mockResolvedValue('/ref.mp4');
  vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});
  try {
    render(<ReferenceReplicaPanel task={task} references={refs}/>);
    fireEvent.click(await screen.findByRole('button',{name:/校准镜头 1 与 2/}));
    const player=screen.getByLabelText('原片切点预览') as HTMLVideoElement;
    await waitFor(()=>expect(player.src).toContain('ref.mp4'));
    fireEvent.loadedData(player);
    fireEvent.change(screen.getByRole('slider'),{target:{value:'3.75'}});
    expect(player.currentTime).toBe(3.75);
    expect(screen.getByText('前镜 0.00–3.75 秒 · 后镜 3.75–6.00 秒')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'保存切点与修改'}));
    await waitFor(()=>expect(revise).toHaveBeenCalledWith('t','p',expect.objectContaining({cuts:[3.75]})));
  } finally { vi.restoreAllMocks(); }
});

it('展开才读取切点图，点击缩略图直接校准，保存后读取新版制作单',async()=>{
  next.plan.duration=6;
  next.plan.shots.push({...shot,id:'s2',start:3,end:6,title:'放杯'});
  const cutFrames=vi.fn().mockResolvedValue([{time:3,before:'data:image/jpeg;base64,AA==',after:'data:image/jpeg;base64,AQ=='}]);
  window.gravity.replica.cutFrames=cutFrames;
  window.gravity.replica.preview=vi.fn().mockResolvedValue('/ref.mp4');
  const pause=vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});
  try {
    render(<ReferenceReplicaPanel task={task} references={refs}/>);
    const summary=await screen.findByText('切点预览 · 1 处');
    expect(cutFrames).not.toHaveBeenCalled();
    fireEvent.click(summary);
    await screen.findByAltText('切点后首帧');
    expect(cutFrames).toHaveBeenCalledWith('t','p');
    fireEvent.click(screen.getByRole('button',{name:/校准第 1 个切点/}));
    const player=await screen.findByLabelText('原片切点预览');
    fireEvent.loadedData(player);
    fireEvent.change(screen.getByRole('slider'),{target:{value:'3.75'}});
    fireEvent.click(screen.getByRole('button',{name:'保存切点与修改'}));
    await waitFor(()=>expect(cutFrames).toHaveBeenCalledWith('t','p2'));
  } finally {pause.mockRestore();}
});
