import {isIndependentCreation} from '@gravity/core';
import type {Channel,PlanTask} from '@gravity/core';
import { useState } from 'react';
import MediaFormatChoice, { type MediaFormat } from '../../generation/MediaFormatChoice';
import {CHANNEL_LABELS,supportsMediaFormatChoice} from '@gravity/core';
import {ArrowRight} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Segmented} from '@/components/ui/segmented';
import ChannelIcon from '@/components/layout/ChannelIcon';
export default function WorkshopTaskToolbar({tasks,channel,onChannelChange,onCreate,disabled=false,label,onChooseCreation,onChoosing}:{tasks:PlanTask[];channel:Channel|'all';onChannelChange:(value:Channel|'all')=>void;onCreate?:()=>void;disabled?:boolean;label:string;onChooseCreation?:(channel:Channel,format:MediaFormat)=>void;onChoosing?:(choosing:boolean)=>void}) {
 const [pending,setPending]=useState<Channel|null>(null);
 const change=(next:Channel|'all')=>{const choosing=!!onChooseCreation&&supportsMediaFormatChoice(next);setPending(choosing?next as Channel:null);onChoosing?.(choosing);onChannelChange(next);};
 const channels=Array.from(new Set(tasks.map(task=>task.channel)));
 if(tasks.length===1&&isIndependentCreation(tasks[0]))return null;
 return <><div className="gravity-draft-toolbar"><fieldset disabled={disabled} className="min-w-0 border-0 p-0"><Segmented ariaLabel={label} value={channel} onChange={change} options={[{key:'all',label:'全部渠道',count:tasks.length},...channels.map(key=>({key,label:CHANNEL_LABELS[key],icon:<ChannelIcon channel={key} size={24}/>,count:tasks.filter(task=>task.channel===key).length}))]}/></fieldset>{onCreate && <Button variant="outline" disabled={disabled} onClick={onCreate}>新建创作任务 <ArrowRight size={16}/></Button>}</div>{pending && <MediaFormatChoice channel={pending} value="" disabled={disabled} onChange={format=>{onChooseCreation?.(pending,format);setPending(null);onChoosing?.(false);}}/>}</>;
}
