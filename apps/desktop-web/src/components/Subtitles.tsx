import { useEffect, useState } from 'react';
import { ArrowDownToLine, Check, Merge, Play, Plus, Split, Trash2, Upload } from 'lucide-react';
import type { ProjectController } from '../studio/useProject';
import type { Player } from '../studio/usePlayback';
import { useT, useLocale, errorLabel, languageLabel, type Message } from '../studio/i18n';
import { clock, type Cue, type Playback, type Snapshot, type SubtitlePreview } from '../studio/types';
import { Button, Field, IconButton, Modal } from './Controls';
import * as api from '../studio/api';

const sources:Record<string,Message>={manual_revision:'Manual correction',imported_subtitles:'Imported subtitles',measured_segments:'Measured segments',forced_alignment:'Forced alignment'};
export function validateCues(cues:Cue[],duration:number){
  let previous=0;
  return cues.length>0&&cues.every(cue=>{
    const valid=Number.isSafeInteger(cue.start_ms)&&Number.isSafeInteger(cue.end_ms)&&
      cue.start_ms>=previous&&cue.start_ms>=0&&cue.end_ms>cue.start_ms&&cue.end_ms<=duration&&!!cue.text.trim();
    previous=cue.end_ms;return valid;
  });
}
export function SubtitleDialog({controller,player,onClose,languages}:{
  controller:ProjectController;player:Player;onClose:()=>void;languages:string[];
}){
  const t=useT(),locale=useLocale();
  const take=controller.currentTake;
  const audioId=take?.id??'';
  const [preview,setPreview]=useState<SubtitlePreview|null>(null);
  const [candidate,setCandidate]=useState('');
  const [cues,setCues]=useState<Cue[]>([]);
  const [selected,setSelected]=useState(0);
  const [split,setSplit]=useState('');
  const [mode,setMode]=useState<'edit'|'align'>('edit');
  const [transcript,setTranscript]=useState('');
  const [language,setLanguage]=useState('English');
  const [confirmed,setConfirmed]=useState(false);
  const [format,setFormat]=useState<'srt'|'vtt'>('srt');
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [textCursor,setTextCursor]=useState(0);
  const changed=!!preview&&JSON.stringify(cues)!==JSON.stringify(preview.track?.cues??[]);
  const busy=!!controller.task||loading;
  const cue=cues[selected];
  const allowed=!!preview&&validateCues(cues,preview.duration_ms);
  function mayDiscard(){return !changed||window.confirm(t('Discard unsaved subtitle edits?'));}
  function close(){if(!busy&&mayDiscard()){player.stop();onClose();}}
  async function load(id=''){
    setLoading(true);setError('');
    try{
      const value=await controller.currentCall<SubtitlePreview>('subtitle_preview',{audio_id:audioId,candidate_id:id||null});
      setPreview(value);setCandidate(id);setCues(value.track?.cues??[]);setSelected(0);
      setTranscript(value.transcript??'');setConfirmed(false);
      setLanguage(languages.includes(value.language)&&value.language!=='auto'?value.language:'English');
    }catch(e){setError(api.reason(e));}
    finally{setLoading(false);}
  }
  useEffect(()=>{void load();return()=>player.stop();},[audioId]);
  useEffect(()=>{if(cue){setSplit(String(Math.floor((cue.start_ms+cue.end_ms)/2)));setTextCursor(cue.text.length);}},[selected,cue?.start_ms,cue?.end_ms]);
  function update(fields:Partial<Cue>){setCues(previous=>previous.map((value,index)=>index===selected?{...value,...fields}:value));}
  async function save(){
    if(!changed||!allowed)return;
    let id='';
    const ok=await controller.doTask('subtitle_edit',false,async state=>{
      const result=await api.request<Snapshot&{subtitle_candidate_id:string}>('subtitle_edit',{
        path:state.current.path,version:state.current.project.version,audio_id:audioId,candidate_id:candidate||null,cues,
      });
      controller.applyResult(result);id=result.subtitle_candidate_id;
    });
    if(ok)await load(id);
  }
  async function importFile(){
    if(!mayDiscard())return;
    const [file]=await api.chooseFiles(['srt','vtt']);if(!file)return;
    let id='';
    const ok=await controller.doTask('subtitle_import',false,async state=>{
      const result=await api.request<Snapshot&{subtitle_candidate_id:string}>('subtitle_import',{
        path:state.current.path,version:state.current.project.version,audio_id:audioId,file,
        format:file.toLowerCase().endsWith('.vtt')?'vtt':'srt',language,
      });
      controller.applyResult(result);id=result.subtitle_candidate_id;
    });
    if(ok)await load(id);
  }
  async function accept(discard=false){
    if(!candidate||!mayDiscard())return;
    if(await controller.mutate(discard?'discard_subtitles':'accept_subtitles',{id:candidate}))await load();
  }
  function audition(){
    if(!cue||!allowed)return;
    void player.play(audioId+'-cue-'+selected,()=>controller.currentCall<Playback>('playback',{audio_id:audioId}),
      {start:cue.start_ms/1000,end:cue.end_ms/1000});
  }
  function splitCue(){
    if(!cue)return;
    const time=Number(split);const left=cue.text.slice(0,textCursor).trim(),right=cue.text.slice(textCursor).trim();
    if(!left||!right||time<=cue.start_ms||time>=cue.end_ms||!Number.isSafeInteger(time))return;
    const next=cues.slice();next.splice(selected,1,{...cue,text:left,end_ms:time},{...cue,text:right,start_ms:time});
    setCues(next);
  }
  function mergeCue(){
    if(!cue||selected+1>=cues.length)return;
    const next=cues.slice();const following=next[selected+1];
    next.splice(selected,2,{...cue,end_ms:following.end_ms,text:cue.text+'\n'+following.text});setCues(next);
  }
  function addCue(){
    if(!preview)return;
    const insert=cue?selected+1:0;const start=insert>0?cues[insert-1].end_ms:0;
    const end=Math.min(cues[insert]?.start_ms??preview.duration_ms,start+1000);
    if(end<=start)return;
    const next=cues.slice();next.splice(insert,0,{start_ms:start,end_ms:end,text:''});setCues(next);setSelected(insert);
  }
  const canAdd=!!preview&&(cue?cue.end_ms:0)<(cues[selected+1]?.start_ms??preview.duration_ms);
  const align=async()=>{
    if(!mayDiscard())return;
    let id='';
    const ok=await controller.generateMaterial('align_subtitles',{audio_id:audioId,spec:{transcript,language}},result=>{
      id=(result.subtitle_outcome as {candidate_id?:string})?.candidate_id??'';
    });
    if(ok){await load(id);setMode('edit');}
  };
  useEffect(()=>{
    const handle=(event:KeyboardEvent)=>{
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'&&!busy&&changed&&allowed){event.preventDefault();event.stopImmediatePropagation();void save();}
    };
    window.addEventListener('keydown',handle,true);return()=>window.removeEventListener('keydown',handle,true);
  },[busy,changed,allowed,candidate,cues,controller.snapshot?.project.version]);
  return <Modal title="Subtitles" wide onClose={close} busy={busy} footer={<>
    <select aria-label={t('Format')} value={format} onChange={e=>setFormat(e.target.value as typeof format)}><option value="srt">SubRip (.srt)</option><option value="vtt">WebVTT (.vtt)</option></select>
    <span className="spacer"/><Button label="Close" onClick={close} disabled={busy}/>
    <Button label="Export subtitles" primary disabled={busy||!!candidate||changed||!preview?.track} onClick={()=>void controller.exportTake(audioId,format)}><ArrowDownToLine size={14}/></Button>
  </>}>
    <div className="subtitle-head"><strong>{t(sources[preview?.track?.source??'']??'Subtitles')}</strong>
      <span className="muted">{t(changed?'Unsaved changes':candidate?'Candidate':'Current subtitles')}</span>
      <span className="spacer"/><small>{cues.length} · {clock((preview?.duration_ms??0)/1000,true)}</small>
      <IconButton label="Play" disabled={busy} onClick={()=>void player.play(audioId,()=>controller.currentCall<Playback>('playback',{audio_id:audioId}))}><Play size={15}/></IconButton>
    </div>
    <div className="subtitle-controls">
      <select aria-label={t('Current subtitles')} value={candidate} disabled={busy} onChange={e=>{if(mayDiscard())void load(e.target.value);}}>
        <option value="">{t('Current subtitles')}</option>{preview?.candidates.map((c,index)=><option value={c.id} key={c.id}>{t('Candidate')} {index+1} · {t(sources[c.source]??'Subtitles')}</option>)}
      </select>
      <Button label="Import subtitles" disabled={busy} onClick={()=>void importFile().catch(e=>setError(api.reason(e)))}><Upload size={14}/></Button>
      {candidate&&<><Button label="Accept subtitles" primary disabled={busy||changed} onClick={()=>void accept()}><Check size={14}/></Button>
      <IconButton label="Discard subtitle candidate" onClick={()=>void accept(true)} disabled={busy}><Trash2 size={14}/></IconButton></>}
    </div>
    <div className="subtitle-tabs"><button className={mode==='edit'?'active':''} onClick={()=>setMode('edit')}>{t('Correct cues')}</button><button className={mode==='align'?'active':''} onClick={()=>setMode('align')}>{t('Align transcript')}</button></div>
    {mode==='edit'?<>
      {preview?.track?<div className="subtitle-editor">
        <div className="cue-list">{cues.map((value,index)=><button key={index} className={index===selected?'active':''} onClick={()=>{player.stop();setSelected(index);}}>
          <small>{index+1} · {clock(value.start_ms/1000,true)} – {clock(value.end_ms/1000,true)}</small><span>{value.text}</span></button>)}</div>
        <section className="cue-inspector">
          <div className="cue-toolbar"><span>{Math.min(selected+1,cues.length)}/{cues.length}</span><span className="spacer"/>
            <IconButton label="Audition cue" disabled={busy||!allowed} onClick={audition}><Play size={15}/></IconButton>
            <IconButton label="Add cue" disabled={busy||!canAdd} onClick={addCue}><Plus size={15}/></IconButton>
            <IconButton label="Remove" disabled={busy||!cue} onClick={()=>{setCues(cues.filter((_,i)=>i!==selected));setSelected(Math.max(0,selected-1));}}><Trash2 size={15}/></IconButton>
          </div>
          {cue&&<>
            <div className="field-grid">
              <Field label="Start (ms)"><input type="number" value={cue.start_ms} min={0} max={preview.duration_ms} disabled={busy} onChange={e=>update({start_ms:Number(e.target.value)})}/></Field>
              <Field label="End (ms)"><input type="number" value={cue.end_ms} min={0} max={preview.duration_ms} disabled={busy} onChange={e=>update({end_ms:Number(e.target.value)})}/></Field>
            </div>
            <textarea aria-label={t('Cue text')} value={cue.text} disabled={busy} onSelect={e=>setTextCursor(e.currentTarget.selectionStart)}
              onChange={e=>{update({text:e.target.value});setTextCursor(e.target.selectionStart);}}/>
            <div className="cue-toolbar"><Field label="Split (ms)"><input type="number" value={split} onChange={e=>setSplit(e.target.value)}/></Field>
              <IconButton label="Split cue" disabled={busy||!textCursor||textCursor>=cue.text.length||Number(split)<=cue.start_ms||Number(split)>=cue.end_ms} onClick={splitCue}><Split size={17}/></IconButton>
              <IconButton label="Merge next" disabled={busy||selected+1>=cues.length} onClick={mergeCue}><Merge size={17}/></IconButton>
            </div>
          </>}
          <div className="cue-toolbar"><span className="spacer"/><Button label="Reset" disabled={busy||!changed} onClick={()=>{if(mayDiscard()){setCues(preview.track?.cues??[]);setSelected(0);}}}/>
            <Button label="Save as candidate" primary disabled={busy||!changed||!allowed} onClick={()=>void save()}/></div>
        </section>
      </div>:<p className="empty">{t('No timing available. Import subtitles or align the actual transcript.')}</p>}
      {preview?.track&&!allowed&&<span className="error-text">{t('Check script and voices')}</span>}
    </>:<div className="align-form">
      <p className="muted">{t('The cue times are estimated. Listen and correct before accepting.')}</p>
      <textarea value={transcript} aria-label={t('Exact reference transcript')} disabled={busy} rows={9} onChange={e=>{setTranscript(e.target.value);setConfirmed(false);}}/>
      <Field label="Speech language"><select value={language} disabled={busy} onChange={e=>setLanguage(e.target.value)}>{languages.filter(l=>l!=='auto').map(l=><option key={l} value={l}>{t(languageLabel(l))}</option>)}</select></Field>
      <label className="checkbox"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{t('The transcript matches this recording.')}</label>
      <Button label="Align locally" primary disabled={busy||!confirmed||!transcript.trim()} onClick={()=>void align()}/>
    </div>}
    {controller.task?.cancellable&&<Button label={controller.task.stopping?'Stopping after current request…':'Stop generation'} onClick={()=>void controller.cancel()} disabled={controller.task.stopping}/>}
    {error&&<p className="error-text">{errorLabel(error,locale)}</p>}
    {!!controller.error&&<p className="error-text">{errorLabel(controller.error,locale)}</p>}
  </Modal>;
}
