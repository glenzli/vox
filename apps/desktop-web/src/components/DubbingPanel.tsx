import { useEffect, useState } from 'react';
import { AudioLines, Check, CircleAlert, Clock3, ExternalLink, MessageCircle, Play, Send } from 'lucide-react';
import * as api from '../studio/api';
import { allTakes, clock, sameDocument, type DubbingMode, type DubbingStatus, type DubbingTakeKind, type Playback, type PublishedDubbing } from '../studio/types';
import { useT, type Message } from '../studio/i18n';
import type { ProjectController } from '../studio/useProject';
import type { Player } from '../studio/usePlayback';
import { Button, IconButton, Modal } from './Controls';
import { takeLabel } from './AudioDeck';

const modeLabel:Record<DubbingMode,Message>={overlay:'Overlay voice',replace:'Replace a passage',insert:'Insert voice'};
const modeHelp:Record<DubbingMode,Message>={
  overlay:'Add the voice above the original audio. The editor retains the original timing.',
  replace:'Fit the voice within the selected range. The editor retains later timing.',
  insert:'Insert the voice at the anchor. The editor shifts subsequent audio by its duration.',
};
type Choice={ id:string; kind:DubbingTakeKind; label:string; frames:number; rate:number };

export function DubbingPanel({controller,player,locked,onConversation}:{
  controller:ProjectController;player:Player;locked:boolean;onConversation:()=>void;
}){
  const t=useT();
  const snapshot=controller.snapshot!;
  const link=snapshot.project.dubbing!;
  const {mode,target,context}=link.request;
  const seconds=(target.end_ms-target.start_ms)/1000;
  const [status,setStatus]=useState<DubbingStatus|null>(null);
  const [statusError,setStatusError]=useState(false);
  const [review,setReview]=useState(false);
  const [choiceId,setChoiceId]=useState('');
  const [showContext,setShowContext]=useState(false);

  useEffect(()=>{
    let live=true;
    let refreshing=false;
    let timer:number|undefined;
    async function poll(){
      if(refreshing||controller.task)return;
      refreshing=true;
      try {
        const reply=await controller.currentCall<DubbingStatus>('dubbing_status');
        if(live){
          setStatus(reply);setStatusError(false);
          // A completed result contains verified audio bytes. Avoid reading
          // that same WAV on every timer tick while the user edits elsewhere.
          if(reply.state!=='pending'&&timer!==undefined)window.clearInterval(timer);
        }
      } catch { if(live)setStatusError(true); }
      finally{refreshing=false;}
    }
    timer=window.setInterval(()=>void poll(),2500);
    window.addEventListener('focus',poll);
    void poll();
    return()=>{live=false;window.clearInterval(timer);window.removeEventListener('focus',poll);};
  },[controller.task,snapshot.path,controller.currentCall]);

  const currentSource=snapshot.project.sources.find(source=>source.id===snapshot.project.source_head);
  const currentDraft=!!currentSource&&sameDocument(currentSource.document,controller.document!);
  const takes=allTakes(snapshot.project);
  const choices:Choice[]=[];
  if(currentDraft) {
    takes.forEach((take,index)=>{
      if(take.source_revision!==currentSource.id||!['synthesis','segment_assembly'].includes(take.origin)||
        !snapshot.project.audio.some(accepted=>accepted.id===take.id))return;
      choices.push({id:take.id,kind:'recording',label:takeLabel(take,takes.length-index,t),
        frames:take.contract.frame_count,rate:take.contract.sample_rate_hz});
    });
  }
  if(currentDraft&&snapshot.segment_plan.adopted) {
    for(const segment of snapshot.segment_plan.segments){
      const take=segment.candidates.find(take=>take.id===segment.accepted_id&&take.accepted);
      if(take&&take.frame_count&&take.sample_rate_hz)choices.push({id:take.id,kind:'segment',label:'L'+(segment.line||1)+' · '+segment.text,
        frames:take.frame_count,rate:take.sample_rate_hz});
    }
  }
  const choice=choices.find(item=>item.id===choiceId)??choices.find(item=>item.id===controller.selectedAudio)??choices[0];
  const overBudget=mode==='replace'&&!!choice&&choice.frames*1000>(target.end_ms-target.start_ms)*choice.rate;
  const canReturn=status?.state==='pending'&&!statusError&&!locked&&!!choice;
  const time=mode==='insert'?clock(target.start_ms/1000,true):clock(target.start_ms/1000,true)+' – '+clock(target.end_ms/1000,true);

  async function send(){
    if(!canReturn||!choice||overBudget)return;
    const take=choice;
    player.stop();
    const ok=await controller.doTask('deliver_dubbing',false,async state=>{
      if(state.current.path!==snapshot.path||state.current.project.id!==snapshot.project.id)throw new Error('stale_project');
      const published=await api.request<PublishedDubbing>('deliver_dubbing',{
        path:state.current.path,version:state.current.project.version,take_kind:take.kind,take_id:take.id,
      });
      setStatus({state:'sent',published});setStatusError(false);controller.setNotice('dubbing_sent');
    });
    if(ok)setReview(false);
  }
  function preview(){
    if(!choice)return;
    void player.play(choice.id,()=>controller.currentCall<Playback>(
      choice.kind==='segment'?'segment_playback':'playback',
      choice.kind==='segment'?{segment_id:choice.id}:{audio_id:choice.id}
    ));
  }
  return <section className="dubbing-panel" aria-label={t('Wave dubbing request')}>
    <div className="dubbing-heading">
      <AudioLines size={17}/>
      <strong>{t(modeLabel[mode])}</strong>
      <span className="dubbing-time" title={t('Audio range')}><Clock3 size={13}/>{time}</span>
      {mode==='replace'&&<span className="muted">{t('Time budget')} {clock(seconds,true)}</span>}
      <span className="spacer"/>
      {context&&<IconButton label="Source context" active={showContext} onClick={()=>setShowContext(!showContext)}><ExternalLink size={14}/></IconButton>}
      <IconButton label="Open conversation" disabled={locked} onClick={onConversation}><MessageCircle size={15}/></IconButton>
      {status?.state==='applied'?<span className="status-chip ready"><Check size={15}/>{t('Confirmed in Wave')}</span>:
        status?.state==='sent'?<span className="status-chip ready"><Check size={15}/>{t('Sent to Wave')}</span>:
        status?.state==='cancelled'?<span className="muted">{t('Request cancelled')}</span>:
        <Button label="Return voice to Wave" disabled={!canReturn} primary onClick={()=>{setChoiceId(choice?.id??'');setReview(true);}}><Send size={14}/></Button>}
    </div>
    <div className="dubbing-detail">
      {statusError?<span className="error-text"><CircleAlert size={13}/>{t('Wave request unavailable')}</span>:
        status?.state==='applied'?<>{t('Wave recorded an adoption of this clip.')}</>:
        status?.state==='sent'?<>{t('Review and apply the returned audio in Wave.')}</>:
        status?.state==='cancelled'?<>{t('You can keep editing or export a separate clip.')}</>:
        <>
          <span>{t(modeHelp[mode])}</span>
          {!choices.length&&<span>{t('Generate and adopt a recording or a segment to return.')}</span>}
        </>}
    </div>
    {showContext&&context&&<p className="dubbing-context">{context}</p>}
    {review&&<Modal title="Return voice to Wave" onClose={()=>setReview(false)} busy={!!controller.task} footer={<>
      <Button label="Play" disabled={!choice||locked} onClick={preview}><Play size={14}/></Button>
      <span className="spacer"/>
      <Button label="Cancel" onClick={()=>setReview(false)} disabled={!!controller.task}/>
      <Button label="Return voice to Wave" primary disabled={!canReturn||overBudget} onClick={()=>void send()}><Send size={14}/></Button>
    </>}>
      <p>{t(modeHelp[mode])}</p>
      <div className="dubbing-review-time"><Clock3 size={15}/>{time}</div>
      <label className="field"><span>{t('Select a take')}</span><select value={choice?.id??''} onChange={event=>setChoiceId(event.target.value)}>
        {choices.map(item=><option key={item.id} value={item.id}>{item.label.slice(0,96)} · {clock(item.frames/item.rate,true)}</option>)}
      </select></label>
      {choice&&<p className="muted">{t('Generated duration')} {clock(choice.frames/choice.rate,true)}</p>}
      {overBudget&&<p className="error-text">{t('The recording exceeds the selected time range. Shorten the script or generate another take.')}</p>}
      <p className="muted">{t('Wave will ask you to apply the returned voice to the timeline.')}</p>
    </Modal>}
  </section>;
}
