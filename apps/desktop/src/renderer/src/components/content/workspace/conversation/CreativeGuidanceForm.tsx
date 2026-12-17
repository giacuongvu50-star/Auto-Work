import { useState } from 'react';
import { creativeDirections, parseCreativeGuidance, type CreativeGuidance } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

const productInitial={objective:'understand' as const,scene:'',sellingPoint:'',proof:'',approach:'scene' as const};
const initial:CreativeGuidance={purpose:'account',platform:'xiaohongshu',background:'',audience:'',goal:'',resources:'',presence:'hands',direction:'record',effect:'result',preferences:''};
export default function CreativeGuidanceForm({saved,account,platform,disabled,onSave}:{platform?:string;account?:CreativeGuidance;saved?:CreativeGuidance;disabled:boolean;onSave:(value:CreativeGuidance)=>Promise<void>}){
 const targetPlatform=(['xiaohongshu','douyin','zhihu','bilibili'].includes(platform??'')?platform:saved?.platform??'xiaohongshu') as CreativeGuidance['platform'];
 const [value,setValue]=useState<CreativeGuidance>({...(saved??initial),platform:targetPlatform}),[step,setStep]=useState(0),[error,setError]=useState('');
 const change=<K extends keyof CreativeGuidance>(key:K,next:CreativeGuidance[K])=>setValue(v=>({...v,[key]:next}));
 const directionStep=value.purpose==='product'?2:1,confirmStep=directionStep+1;
 const steps=value.purpose==='product'?['了解产品与制作条件','确认卖点与证据','选择表达方式','确认这次怎么做']:['了解你与制作条件','选择想表达的方向','确认这次怎么做'];
 const product=value.product??productInitial;
 const productChange=(key:keyof NonNullable<CreativeGuidance['product']>,next:string)=>setValue(v=>({...v,product:{...(v.product??productInitial),[key]:next}}));
 const fields=(['background','audience','goal','resources','preferences'] as const);
 const labels={background:value.purpose==='account'?'你平时做什么，有哪些真实经历或作品？':'你要介绍什么产品，有哪些可核实的信息？',audience:'你想让什么样的人看到？暂时不清楚也可以留空',goal:'做这个账号或这次内容，你希望得到什么？',resources:value.purpose==='product'?'有哪些产品照片、操作视频或证明材料？能补拍什么？':'有哪些现成素材？每周能花多少时间？',preferences:'喜欢或不喜欢怎样的表达？也可以描述参考作品'};
 const next=()=>{setError('');if(step===0&&(!value.background.trim()||!value.goal.trim()||!value.resources.trim())){setError('先告诉我真实背景、目标和可用素材或时间，简短说几句就可以。');return;}if(step===1&&value.purpose==='product'&&(!product.scene.trim()||!product.sellingPoint.trim()||!product.proof.trim())){setError('请补充使用场景、重点卖点和证据；没有证据可写“待补充”。');return;}setStep(step+1);};
 return <section className="creative-guidance" aria-label="创作方向引导">
  <p aria-live="polite">{steps[step]} · {step+1}/{steps.length}</p>
  <fieldset disabled={disabled}>
   {step===0&&<>
    <h3>{value.purpose==='account'?'先从你能持续做的内容开始':'先说清产品帮谁解决什么问题'}</h3>{!saved&&account&&<Button variant="outline" onClick={()=>setValue({...account,platform:targetPlatform,goal:''})}>沿用工作空间上次确认的账号背景与偏好</Button>}
    <label>这次的目标<select value={value.purpose} onChange={e=>setValue(v=>({...v,purpose:e.target.value as CreativeGuidance['purpose'],direction:e.target.value==='account'?'record':'demonstrate',product:e.target.value==='product'?(v.product??productInitial):undefined}))}><option value="account">起号与持续创作</option><option value="product">产品宣传</option></select></label>
    <label>这次发布到<select disabled title="平台跟随所属任务；需要切换请先调整任务" value={value.platform} onChange={e=>change('platform',e.target.value as CreativeGuidance['platform'])}><option value="xiaohongshu">小红书</option><option value="douyin">抖音</option><option value="zhihu">知乎</option><option value="bilibili">B站</option></select></label>
    {fields.slice(0,4).map(key=><label key={key}>{labels[key]}<Textarea value={value[key]} maxLength={1500} onChange={e=>change(key,e.target.value)} placeholder={key==='resources'?'例如：手机拍摄、不露脸，每周两个晚上，有过程照片。':undefined}/></label>)}

    <label>你愿意怎样出现？<select value={value.presence} onChange={e=>change('presence',e.target.value as CreativeGuidance['presence'])}><option value="hands">不露脸，用素材和文字表达</option><option value="voice">不露脸，愿意用声音表达</option><option value="face">愿意露脸讲述</option></select></label>
    <p>缺少素材时，先记录过程、结果或细节；不会为你编造使用经历。</p>
   </>}
    {step===1&&value.purpose==='product'&&<>
     <h3>这次只讲清一个有依据的卖点</h3>
     <label>看完后，你最希望用户做到什么？<select value={product.objective} onChange={e=>productChange('objective',e.target.value)}><option value="awareness">知道这是什么、能做什么</option><option value="understand">明白它为什么适合自己</option><option value="inquire">愿意咨询或进一步了解购买</option></select></label>
     <label>用户会在什么具体场景用它？<Textarea value={product.scene} maxLength={1500} onChange={e=>productChange('scene',e.target.value)} placeholder="例如：小厨房台面杂乱，做饭时不好找调料。"/></label>
     <label>这次只讲清哪一个产品特点？<Textarea value={product.sellingPoint} maxLength={1500} onChange={e=>productChange('sellingPoint',e.target.value)}/></label>
     <label>有什么材料能证明？没有也可以写待补充<Textarea value={product.proof} maxLength={1500} onChange={e=>productChange('proof',e.target.value)} placeholder="例如：实拍操作过程、同条件对比、产品规格；目前没有测试结果。"/></label>
     <p>这里记录的是你提供的信息。后续会核对素材，不会把待补证据写成已验证功效。</p>
    </>}
   {step===directionStep&&<>
    <h3>哪一种更像你想做的内容？</h3><p>这些是可试做的表达方向，不是热门榜单；可以随时回来调整。</p>
    {creativeDirections.filter(d=>value.purpose==='account'&&d.id!=='demonstrate').map(d=><label className="creative-direction" key={d.id}><input type="radio" name="creative-direction" checked={value.direction===d.id} onChange={()=>change('direction',d.id)}/><span><strong>{d.title}</strong><small>{d.detail}</small></span></label>)}
    {value.purpose==='product'&&([{id:'result',title:'直接展示可证实的效果',detail:'先展示结果，再交代操作；需要真实结果素材。'},{id:'scene',title:'放进一个真实使用场景',detail:'从用户的麻烦开始，展示产品怎样解决；需要使用过程。'},{id:'compare',title:'讲清一项关键差别',detail:'围绕同一条件比较具体差别；缺对比证据时先补拍，不编结论。'}] as const).map(d=><label className="creative-direction" key={d.id}><input type="radio" name="product-approach" checked={product.approach===d.id} onChange={()=>productChange('approach',d.id)}/><span><strong>{d.title}</strong><small>{d.detail}</small></span></label>)}
    <label>希望别人看完有什么收获？<select value={value.effect} onChange={e=>change('effect',e.target.value as CreativeGuidance['effect'])}><option value="result">先看到结果，再了解怎么做到</option><option value="steps">能跟着步骤学会一件事</option><option value="empathy">觉得这说的就是自己的困扰</option></select></label>
    <label>{labels.preferences}<Textarea value={value.preferences} maxLength={1500} onChange={e=>change('preferences',e.target.value)}/></label>
    <Button variant="ghost" onClick={()=>setValue(v=>({...v,direction:v.purpose==='account'?'record':'demonstrate',effect:'result',...(v.purpose==='product'?{product:{...(v.product??productInitial),approach:'scene'}}:{})}))}>暂时说不上来，先试真实过程与结果</Button>
    <p>{value.purpose==='account'?'先试一次容易提供证据的表达，不代表永久确定账号定位。':'先选一个能用现有素材讲清的卖点，查看参考后还能调整。'}</p>
   </>}
   {step===confirmStep&&<>
    <h3>确认方向，再准备制作方案</h3>
    <dl><dt>创作目标</dt><dd>{value.goal}</dd><dt>制作条件</dt><dd>{value.resources}</dd><dt>表达方向</dt><dd>{creativeDirections.find(d=>d.id===value.direction)?.title}</dd><dt>开头与结构示意</dt><dd>{value.effect==='result'?'先展示可证实的结果 → 交代过程 → 说明适用范围':value.effect==='steps'?'一个具体问题 → 分步骤展示 → 核对结果':'一个真实困扰 → 我的经历或依据 → 可以尝试的办法'}</dd></dl>
    {value.purpose==='product'&&<dl><dt>使用场景</dt><dd>{product.scene}</dd><dt>本次重点</dt><dd>{product.sellingPoint}</dd><dt>用户提供的证据说明</dt><dd>{product.proof}</dd></dl>}
    {value.purpose==='account'&&<p>试做顺序建议：一条真实过程、一条具体问题、一条前后变化。发布后结合多条反馈和制作负担，再决定哪个系列值得继续；不会承诺涨粉。</p>}
    <p>参考按主题、人群、表达方式和制作条件匹配。可在真实榜单中选择依据；未选榜单或没有数据的作品只标注为“创作参考”，不会标成爆款。</p>
    <p>保存方向不会调用生成服务。下一步先推荐具体作品，选择想借鉴的部分后再准备方案；会使用搜索、看图和文案服务；查看分镜或排版草案后，再单独确认制作。</p>
   </>}
   {error&&<p role="alert">{error}</p>}
   <div className="creative-guidance-actions">{step>0&&<Button variant="outline" onClick={()=>setStep(step-1)}>上一步</Button>}{step<confirmStep?<Button onClick={next}>继续</Button>:<Button onClick={()=>{try{const parsed=parseCreativeGuidance(value);void onSave(parsed).catch(e=>setError(String(e.message??e)));}catch(e){setError(e instanceof Error?e.message:String(e));}}}>保存这次创作方向</Button>}</div>
  </fieldset>
 </section>;
}
