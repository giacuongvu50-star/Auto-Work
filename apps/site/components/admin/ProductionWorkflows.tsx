'use client';
import { useState, useId } from 'react';
import { ArrowRight, Workflow, Info } from 'lucide-react';
import { productionBlueprints, WORKFLOW_DESIGN_VERSION, type WorkflowKind, type WorkflowPart } from '@/lib/admin/productionBlueprints';
import ProductionServiceIcon from './ProductionServiceIcon';

const kinds = [{ key: 'video', label: '视频' }, { key: 'multi', label: '多图' }, { key: 'image', label: '单图' }, { key: 'text', label: '文案 / 长文' }] as const;
const parts = [{ key: 'overview', label: '整体制作' }, { key: 'trial', label: '试片子流程' }, { key: 'full', label: '完整成片子流程' }] as const;
export default function ProductionWorkflows() {
  const [kind, setKind] = useState<WorkflowKind>('video');
  const [part, setPart] = useState<WorkflowPart>('overview');
  const [selected, setSelected] = useState(0);
  const arrow = useId();
  const blueprint = productionBlueprints[kind];
  const nodes = blueprint[part] ?? blueprint.overview;
  const node = nodes[selected] ?? nodes[0];
  function changePart(next: WorkflowPart) { setPart(next); setSelected(0); }
  return <>
    <div className="production-heading"><div><h2>制作工作流</h2><p>从用户想法到交付结果，逐步查看制作职责。</p></div><span className="production-status">设计版本 {WORKFLOW_DESIGN_VERSION}</span></div>
    <div className="production-note"><Info size={20} aria-hidden="true" /><p><strong>这里展示完整制作设计。</strong> 本机 ComfyUI 接入状态见上方。节点图用于解释职责，点击不会提交生成任务；创作理解、参考分析与专业脚本仍由 Gravity 负责。</p></div>
    <div className="production-tabs" role="group" aria-label="内容形式">{kinds.map(({ key, label }) => <button className="production-button" data-service={key} type="button" aria-pressed={kind === key} key={key} onClick={() => { setKind(key); changePart('overview'); }}><ProductionServiceIcon kind={key} compact />{label}</button>)}</div>
    {kind === 'video' && <div className="production-parts" role="group" aria-label="视频流程范围">{parts.map(({ key, label }) => <button key={key} type="button" aria-pressed={part === key} onClick={() => changePart(key)}>{label}</button>)}</div>}
    <div className="production-flow-summary"><h3>{blueprint.name} · {parts.find(p => p.key === part)?.label}</h3><p>{kind === 'video' ? '试片与成片独立执行。等待用户确认时保存进度，释放制作资源。' : kind === 'text' ? '文字由 Gravity 编排文本服务，不需要经过 ComfyUI。' : kind === 'multi' ? '先确认代表性样张，再自动完成整组；精确文字独立排版。' : '按用途生成或编辑图片，通过检查后交付给用户。'}</p></div>
    <div className="production-flow-board">
      <svg viewBox="0 0 1000 630" preserveAspectRatio="none" className="production-wires" aria-hidden="true"><defs><marker id={arrow} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10z" fill="currentColor" /></marker></defs>{['M470 85 H530', 'M765 170 V230', 'M530 315 H470', 'M235 400 V460', 'M470 545 H530'].map(path => <path key={path} d={path} fill="none" stroke="currentColor" strokeWidth="2" markerEnd={`url(#${arrow})`} />)}</svg>
      <ol className="production-nodes" aria-label={`${blueprint.name}流程节点`}>{nodes.map((item, index) => <li key={item.id} style={{ gridArea: `n${index}` }}><button type="button" className={`production-node ${item.gate ? 'gate' : ''}`} onClick={() => { setSelected(index); requestAnimationFrame(() => document.getElementById('production-node-detail')?.scrollIntoView({ block: 'nearest' })); }} aria-pressed={selected === index} aria-controls="production-node-detail"><span className="production-node-top"><span>{index + 1} / {nodes.length}</span><span>{item.gate ? '用户确认' : item.owner}</span></span><strong>{item.title}</strong><span>{item.summary}</span></button></li>)}</ol>
    </div>
    <p className="production-flow-order">执行顺序：{nodes.map(n => n.id).join(' → ')}。点击节点查看输入、输出和处理分支。</p>
    <section className="production-node-detail" id="production-node-detail" aria-live="polite" aria-atomic="true"><div className="production-heading"><h3>{node.id} · {node.title}</h3><span>{node.owner}</span></div><dl><dt>输入什么</dt><dd>{node.input}</dd><dt>产出什么</dt><dd>{node.output}</dd><dt>检查与分支</dt><dd>{node.check}</dd></dl>{node.part && <button type="button" className="production-button primary" onClick={() => { changePart(node.part!); document.querySelector('.production-parts')?.scrollIntoView({ block: 'nearest' }); }}>展开{node.part === 'trial' ? '试片' : '完整成片'}子流程<ArrowRight size={18} aria-hidden="true" /></button>}</section>
    <details className="production-boundaries"><summary><Workflow size={18} aria-hidden="true" />查看服务边界与落地状态</summary><dl><dt>Gravity</dt><dd>负责创作资料、参考证据、脚本版本、用户确认、持久化任务、文件索引与成功计次。</dd><dt>ComfyUI</dt><dd>作为服务端媒体执行器。本机节点支持图片生成、试片与成片分别提交；连接状态和执行记录见上方。</dd><dt>管理员</dt><dd>监控服务、定位异常、维护模型配置。不能代替用户确认试片，也不自动获得查看创作内容的权限。</dd><dt>现已接入</dt><dd>真实模型请求监控、持久化执行队列、结果回收与版本确认接口。现有客户端迁移、真实收费模型验收和内容授权支持尚未完成。</dd></dl></details>
  </>;
}
