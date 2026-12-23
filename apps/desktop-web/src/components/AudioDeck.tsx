import { useEffect, useState } from 'react';
import { ArrowDownToLine, AudioLines, Check, FileText, Headphones, Pause, Play, Repeat, Square, Volume2, VolumeX, X, Upload, ExternalLink, Send } from 'lucide-react';
import type { ProjectController } from '../studio/useProject';
import { canAcceptTake } from '../studio/useProject';
import type { Player } from '../studio/usePlayback';
import { allTakes, clock, duration, type Playback, type Take } from '../studio/types';
import { useT } from '../studio/i18n';
import * as api from '../studio/api';
import { exportDubbingClip } from '../studio/dubbing';
import { Button, IconButton, Modal } from './Controls';

type EchoTicket = { path: string; projectId:string; audioId:string; handoff:string; source:string };
export function takeLabel(take:Take,number:number,t:ReturnType<typeof useT>){
  return take.origin==='echo_file_return'?t('Edited audio'):take.origin==='segment_assembly'?t('Assembled take'):take.origin.startsWith('shape_import')?t('Imported recording'):t('Synthetic speech')+' '+number;
}
export function AudioDeck({controller,player,onSubtitles}:{controller:ProjectController;player:Player;onSubtitles:()=>void}){
  const t=useT();
  const project=controller.snapshot!.project;
  const take=controller.currentTake;
  const takes=allTakes(project);
  const isAccepted=!!take&&project.audio.some(a=>a.id===take.id);
  const isCurrent=!!take&&project.audio_head===take.id;
  const busy=!!controller.task;
  const [echo,setEcho]=useState<EchoTicket|null>(null);
  const [returned,setReturned]=useState('');
  const [allow24,setAllow24]=useState(false);
  const [ticket,setTicket]=useState<EchoTicket|null>(()=>api.readLocal('echo.'+project.id,null));
  const [preview,setPreview]=useState<{id:string;data:Playback}|null>(null);
  const playing=player.state.id===take?.id&&player.state.playing;
  const loaded=player.state.id===take?.id;
  useEffect(()=>{
    setTicket(api.readLocal('echo.'+project.id,null));setEcho(null);setReturned('');
  },[project.id]);
  const selectedId=take?.id;
  useEffect(()=>{
    setPreview(null);
    if(!selectedId||busy)return;
    let current=true;
    void controller.currentCall<Playback>('playback',{audio_id:selectedId}).then(data=>{
      if(current)setPreview({id:selectedId,data});
    }).catch(error=>{if(current)controller.setError(api.reason(error));});
    return()=>{current=false;};
  },[selectedId,busy,controller.currentCall,controller.setError]);
  function select(id:string){player.stop();controller.selectAudio(id);}
  function play(id:string){
    controller.selectAudio(id);
    void player.play(id,()=>controller.currentCall<Playback>('playback',{audio_id:id}));
  }
  async function beginEcho(){
    if(!take||!isAccepted)return;
    try{const destination=await api.prepareEcho();
    await controller.echoAction('begin_echo',{audio_id:take.id,destination},async result=>{
      if(!result.handoff_file||!result.source_file)throw new Error('invalid_worker_reply');
      const next={path:result.path,projectId:result.project.id,audioId:take.id,handoff:result.handoff_file,source:result.source_file};
      api.writeLocal('echo.'+next.projectId,next);setTicket(next);setEcho(next);setReturned('');setAllow24(false);
      await api.launchEcho(result.source_file);
    });
    }catch(e){controller.setError(api.reason(e));}
  }
  async function reviewEcho(){
    if(!echo||!returned)return;
    if(echo.path!==controller.snapshot?.path||echo.projectId!==project.id){controller.setError('stale_project');return;}
    const ok=await controller.echoAction('review_echo',{handoff:echo.handoff,file:returned,allow_pcm24:allow24},result=>{
      controller.selectAudio(result.project.candidates.at(-1)?.id??null);
    });
    if(ok){setEcho(null);setReturned('');}
  }
  const mediaId=player.state.id;
  const externalPlaying=!!mediaId&&mediaId!==take?.id&&(player.state.playing||player.state.loading);
  const currentMedia=loaded||externalPlaying;
  const peaks=currentMedia?player.state.peaks:preview?.id===take?.id?preview?.data.peaks??[]:[];
  const shownDuration=currentMedia?player.state.duration:take?duration(take.contract):0;
  const waveProgress=currentMedia&&shownDuration>0?player.state.position/shownDuration:0;
  return <section className="audio-deck">
    <header className="audio-deck-header">
      <span className="deck-heading"><AudioLines size={17}/><strong>{t('Recordings')}</strong><span>{takes.length}</span></span>
      <span className="spacer"/>
      {take&&!isAccepted&&<Button label="Accept take" primary disabled={busy||!canAcceptTake(project,take.id,controller.document!)} onClick={()=>void controller.mutate('accept',{audio_id:take.id})}><Check size={14}/></Button>}
      {take&&isAccepted&&<span className={'take-state '+(isCurrent?'current':'')}><Check size={13}/>{t('Accepted')}</span>}
      <IconButton label="Discard candidate" disabled={busy||!take||isAccepted} onClick={()=>take&&void controller.mutate('discard',{audio_id:take.id})}><X size={16}/></IconButton>
      <div className="toolbar-separator"/>
      <IconButton label="Edit audio" disabled={busy||!isAccepted||!take||take.source_revision!==project.source_head} onClick={()=>void beginEcho()}><ExternalLink size={16}/></IconButton>
      {take&&isAccepted&&['synthesis','segment_assembly'].includes(take.origin)&&
        <IconButton label="Open voice clip in Wave" disabled={busy} onClick={()=>void exportDubbingClip(controller,'recording',take.id,true)}><Send size={15}/></IconButton>}
      <IconButton label="Return edited audio" disabled={busy||!ticket||ticket.path!==controller.snapshot?.path} onClick={()=>{setEcho(ticket);setReturned('');setAllow24(false);}}><Upload size={16}/></IconButton>
      <IconButton label="Export WAV" disabled={!take||busy} onClick={()=>take&&void controller.exportTake(take.id,'wav')}><ArrowDownToLine size={16}/></IconButton>
      <IconButton label="Subtitle review" disabled={!isAccepted||busy} onClick={onSubtitles}><FileText size={16}/></IconButton>
    </header>
    {takes.length?<div className="take-strip">{takes.map((item,index)=>{
      const accepted=project.audio.some(a=>a.id===item.id);
      return <div key={item.id} className={'take-card '+(item.id===take?.id?'active':'')} role="group">
        <button className="take-select" onClick={()=>select(item.id)} aria-label={takeLabel(item,takes.length-index,t)} title={takeLabel(item,takes.length-index,t)}>
          <span className="take-icon"><AudioLines size={18}/></span>
          <span><strong>{takeLabel(item,takes.length-index,t)}</strong><small>{t(accepted?'Accepted':'Candidate')} · {clock(duration(item.contract))}</small></span>
          {item.id===project.audio_head&&<Check size={14} className="accepted-mark"/>}
        </button>
        <IconButton label={player.state.id===item.id&&player.state.playing?'Pause':'Play'} onClick={()=>play(item.id)} disabled={busy}>{player.state.id===item.id&&player.state.playing?<Pause size={15}/>:<Play size={15}/>}</IconButton>
      </div>;
    })}</div>:<div className="empty-recordings"><Headphones size={22}/><div><strong>{t('No recordings yet')}</strong><small>{t('Generate and compare takes here.')}</small></div></div>}
    {take&&!isAccepted&&!canAcceptTake(project,take.id,controller.document!)&&<div className="audio-note">{t('Restore the matching script to use this take.')}</div>}
    <div className="transport">
      <button className="transport-play" disabled={(!take&&!externalPlaying)||busy&&!externalPlaying}
        aria-label={t(playing||externalPlaying&&player.state.playing?'Pause':'Play')}
        title={t(playing||externalPlaying&&player.state.playing?'Pause':'Play')} onClick={()=>{
          if(externalPlaying){player.stop();return;}if(take)play(take.id);
        }}>{playing||externalPlaying&&player.state.playing?<Pause size={17} fill="currentColor"/>:<Play size={17} fill="currentColor"/>}</button>
      <IconButton label="Stop" disabled={!player.state.id} onClick={player.stop}><Square size={13}/></IconButton>
      <div className="waveform" aria-label={t('Waveform')} role="img">
        {peaks.length?<svg width="100%" height="30" viewBox="0 0 320 30" preserveAspectRatio="none">
          {peaks.map((peak,index)=>{
            const height=Math.max(1.1,Math.min(30,peak*30));return <rect key={index} x={index*320/peaks.length} y={(30-height)/2}
              width={Math.max(.25,320/peaks.length-0.7)} height={height} fill={index/peaks.length<waveProgress?'var(--ink)':'var(--wave)'}/>;
          })}
        </svg>:<div className="wave-empty"/>}
        {loaded&&player.state.duration>0&&<input type="range" className="wave-seek" min={0} max={player.state.duration} step={0.01} value={player.state.position}
          aria-label={t('Seek')} onChange={e=>player.seek(Number(e.target.value))}/>}
      </div>
      <span className="transport-time">{clock(currentMedia?player.state.position:0)} / {clock(shownDuration)}</span>
      {externalPlaying&&<small className="muted">{t('Audio preview')}</small>}
      <IconButton label="Loop" active={player.state.loop} onClick={player.toggleLoop}><Repeat size={16}/></IconButton>
      <IconButton label={player.state.muted?'Unmute':'Mute'} active={player.state.muted} onClick={player.toggleMute}>{player.state.muted?<VolumeX size={16}/>:<Volume2 size={16}/>}</IconButton>
    </div>
    {echo&&<Modal title="Return edited audio" onClose={()=>setEcho(null)} busy={busy} footer={<>
      <Button label="Edit audio" disabled={busy} onClick={()=>void api.launchEcho(echo.source).catch(e=>controller.setError(api.reason(e)))}><ExternalLink size={15}/></Button>
      <span className="spacer"/><Button label="Save as candidate" primary disabled={busy||!returned} onClick={()=>void reviewEcho()}/>
    </>}>
      <p className="muted">{t('Audio editing copy')}</p><code className="file-path">{echo.source}</code>
      <Button label="Choose returned WAV" onClick={()=>void api.chooseFiles(['wav']).then(files=>setReturned(files[0]??'')).catch(e=>controller.setError(api.reason(e)))}><Upload size={15}/></Button>
      {returned&&<code className="file-path">{returned}</code>}
      <label className="checkbox"><input type="checkbox" checked={allow24} onChange={e=>setAllow24(e.target.checked)}/>{t('Allow conversion from PCM24 to PCM16')}</label>
    </Modal>}
  </section>;
}
