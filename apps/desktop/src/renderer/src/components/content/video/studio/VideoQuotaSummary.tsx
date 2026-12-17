import {useEffect,useState} from 'react';
export default function VideoQuotaSummary({revision}:{revision?:number}){
 const [value,setValue]=useState<{dailyQuota:number;usedToday:number;pending?:number;serviceNotice?:string}>();
 const [error,setError]=useState('');
 useEffect(()=>{let alive=true;if(!window.gravity?.quota)return;const load=()=>window.gravity.quota.get('video').then(v=>{if(alive){setValue(v);setError('');}}).catch(()=>{if(alive)setError('暂时无法同步今日额度，生成前会重新核对。');});void load();const timer=setInterval(()=>void load(),30000);return()=>{alive=false;clearInterval(timer);};},[revision]);
 return <div className="text-sm text-muted-foreground"><p>{value?`今日已用 ${value.usedToday} / ${value.dailyQuota} 次`:'视频额度按成功结果计算'}{value?.pending?` · ${value.pending} 项处理中，尚未计入已用`:''}</p><p>每版试片成功交付计 1 次，重做成功另计；完整成片成功交付另计 1 次。失败不扣，重复下载或恢复同一结果不重复扣；中间分镜不单独计量。</p>{value?.serviceNotice&&<p role="status">{value.serviceNotice}</p>}{error&&<p role="status">{error}</p>}</div>;
}
