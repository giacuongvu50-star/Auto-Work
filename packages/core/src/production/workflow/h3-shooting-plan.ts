import type {ProductionBrief,ProductionScript} from './production-video';

/** The edit uses film seconds; H3 instructions and trim points use clip-relative seconds. */
export function h3ShootingPlan(brief:ProductionBrief,board:ProductionScript,minimumSeconds:number){
  const lines=brief.confirmedSpeech.length?brief.confirmedSpeech:board.speechDrafts??[];
  return board.shots.map((shot,index)=>{
    const seconds=shot.end-shot.start;
    const speech=lines.filter(line=>line.shot===index);
    const fullCard=shot.screenCard?.start===shot.start&&shot.screenCard.end===shot.end;
    const ambience=shot.sound.ambience.trim();
    const roomTone=!!ambience&&/^(?:低音量|轻微|平稳|的|安静|客厅|室内|房间|环境|[、，, ]|底噪|底声|。)+$/.test(ambience)&&/底噪|底声/.test(ambience);
    // An interior card can inherit the opening shot's actual output dimensions.
    const localCard=index>0&&fullCard&&!speech.length&&!shot.sound.music&&(!ambience||roomTone);
    return {id:shot.id,source:localCard?'local-card' as const:'h3' as const,
      filmStart:shot.start,filmEnd:shot.end,requestSeconds:localCard?0:Math.max(seconds,minimumSeconds),
      keepSeconds:seconds,purpose:shot.purpose,transition:shot.transition,actionCheck:shot.actionCheck,opening:shot.initialState,action:shot.action,closing:shot.endState,
      framing:shot.framing,movement:shot.movement,speech,sound:shot.sound,
      ...(shot.screenCard?{screenCard:shot.screenCard}:{}),...(localCard?{roomTone}:{}),
      ...(shot.cutAcceptance?{cutAcceptance:shot.cutAcceptance}:{}),
      ...(shot.transition.referenceShotId?{matchFrom:shot.transition.referenceShotId}:index&&(shot.transition.kind==='continuous'||shot.transition.matchAction)?{matchFrom:board.shots[index-1].id}:{})};
  });
}
export type H3ShootingPlan=ReturnType<typeof h3ShootingPlan>;

export function h3TimingNote(requestSeconds:number,keepSeconds:number){
  return requestSeconds>keepSeconds?'\nFinish all approved speech and action within the first '+keepSeconds+
    ' seconds. Then hold the final position with the approved ambience until the clip ends at '+requestSeconds+
    ' seconds. Editing retains only the first '+keepSeconds+' seconds.':'';
}
