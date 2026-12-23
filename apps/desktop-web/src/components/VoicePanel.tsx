import { useState } from 'react';
import { BookOpen, Headphones, Mic, Play, Plus, Trash2, Upload, Users, Volume2 } from 'lucide-react';
import { CATALOG_REVISION, type Analysis, type Capabilities, type Document, type Pronunciation } from '../studio/types';
import { deliveryLabel, languageLabel, useT } from '../studio/i18n';
import type { ProjectController } from '../studio/useProject';
import type { Player } from '../studio/usePlayback';
import { Button, Field, IconButton, Modal } from './Controls';

const NAMES: Record<string,string> = {vivian:'Vivian',serena:'Serena',uncle_fu:'Uncle Fu',dylan:'Dylan',eric:'Eric',ryan:'Ryan',aiden:'Aiden',ono_anna:'Ono Anna',sohee:'Sohee'};
export const voiceName = (voice: string, capabilities: Capabilities|null) => {
  const preset=capabilities?.voices.find(p=>p.alias===voice);
  return preset?(NAMES[preset.key]??preset.key):voice;
};
export function VoicePanel({controller,analysis,capabilities,player,onMaterials,onLine}:{
  controller:ProjectController;analysis:Analysis|null;capabilities:Capabilities|null;player:Player;
  onMaterials:()=>void;onLine:(line:number)=>void;
}){
  const t=useT();const document=controller.document!;const project=controller.snapshot!.project;
  const [pronunciation,setPronunciation]=useState<Pronunciation[]|null>(null);
  const voices=capabilities?.voices??[];
  const references=project.voice_library??[];
  const sounds=(project.sound_library??[]).filter(item=>item.content);
  const busy=!!controller.task;
  const change=(fn:(d:Document)=>Document)=>controller.updateDocument(fn);
  const clone=!!document.reference_voice||(document.format==='production_script'&&Object.keys(document.options.reference_roles??{}).length>0);
  function assign(role:string,choice:string){
    change(old=>{
      const next=structuredClone(old);
      const reference=references.find(v=>v.id===choice)?.reference;
      if(role===''){
        if(reference){
          next.reference_voice=reference;next.delivery='neutral';next.speed_milli=1000;
        } else {
          next.voice=choice;delete next.reference_voice;delete next.voice_catalog_revision;
        }
      }else{
        const refs=next.options.reference_roles??={};
        delete next.options.roles[role];delete refs[role];
        if(reference){refs[role]=reference;next.speed_milli=1000;}
        else if(choice)next.options.roles[role]={alias:choice,catalog_revision:CATALOG_REVISION};
      }
      return next;
    });
  }
  const defaultId=document.reference_voice?.source_revision_id??document.voice;
  const row=(role:string,value:string,title:string,missing=false)=>{
    const available=voices.some(p=>p.alias===value)||references.some(r=>r.id===value);
    return <div className={'voice-row'+(missing?' missing':'')} key={role||'default'}>
      <label>{title}</label>
      <div className="voice-choice">
        <select aria-label={title} value={value} disabled={busy} onChange={e=>assign(role,e.target.value)}>
          {role&&<option value="">{t('Select a voice')}</option>}
          {!!value&&!available&&<option value={value}>{value}</option>}
          <optgroup label={t('Preset voices')}>{voices.map(voice=><option key={voice.alias} value={voice.alias}>{NAMES[voice.key]??voice.key} · {t(languageLabel(voice.language))}</option>)}</optgroup>
          {!!references.length&&<optgroup label={t('Reference voices')}>{references.map(ref=><option key={ref.id} value={ref.id}>{ref.name}{ref.origin==='designed'?' · '+t('Synthetic reference'):''}</option>)}</optgroup>}
        </select>
        <IconButton label="Preview voice" disabled={busy||!value||!available} onClick={()=>void controller.runPreview(
          references.some(v=>v.id===value)?'reference_preview':'voice_preview',
          references.some(v=>v.id===value)?{id:value}:{voice:value},
          result=>player.playFile('voice-'+value,result))}><Play size={15}/></IconButton>
      </div>
    </div>;
  };
  return <div className="inspector-scroll">
    <div className="inspector-title"><h3>{t('Voices')}</h3><IconButton label="Import reference" disabled={busy} onClick={onMaterials}><Mic size={16}/></IconButton></div>
    {row('',defaultId,t('Default voice'))}
    <div className="field-grid">
      <Field label="Speech language"><select value={document.language} disabled={busy} onChange={e=>change(d=>({...d,language:e.target.value,voice_catalog_revision:undefined}))}>
        {(capabilities?.languages??[document.language]).map(language=><option value={language} key={language}>{t(languageLabel(language))}</option>)}
      </select></Field>
      {document.format==='plain'&&<Field label="Performance"><select value={document.delivery??'neutral'} disabled={busy||clone} onChange={e=>change(d=>({...d,delivery:e.target.value as Document['delivery']}))}>
        {Object.entries(deliveryLabel).map(([value,label])=><option key={value} value={value}>{t(label)}</option>)}
      </select></Field>}
    </div>
    <div className="pace-label"><span>{t('Pace')}</span><strong>{(document.speed_milli/1000).toFixed(2)}×</strong></div>
    <input aria-label={t('Pace')} type="range" min={500} max={2000} step={50} value={document.speed_milli} disabled={busy||clone}
      onChange={e=>change(d=>({...d,speed_milli:Number(e.target.value)}))}/>
    {clone&&<small className="muted">{t('Reference voices use neutral delivery at 1× pace.')}</small>}
    {!!analysis?.roles.length&&<section className="inspector-section">
      <div className="inspector-title"><h3>{t('Role')}</h3><Users size={16}/></div>
      {analysis.roles.map(role=>row(role,document.options.reference_roles?.[role]?.source_revision_id??document.options.roles[role]?.alias??'',role,analysis.readiness?.missing_roles.some(v=>v.name===role)))}
    </section>}
    {!!analysis?.cues.length&&<section className="inspector-section">
      <div className="inspector-title"><h3>{t('Cue sounds')}</h3><Headphones size={15}/></div>
      {analysis.cues.map(cue=>{
        const action=document.options.cues[cue];
        const value=action?.action==='audio'?(sounds.find(s=>s.content?.digest.join(',')===action.content.digest.join(','))?.id??'legacy'):action?.action??'default';
        return <div className="voice-row" key={cue}><label>{cue}</label><select value={value} disabled={busy} onChange={e=>{
          const selected=e.target.value;
          change(old=>{
            const next=structuredClone(old);
            if(selected==='default')delete next.options.cues[cue];
            else if(selected==='skip'||selected==='chime')next.options.cues[cue]={action:selected};
            else{
              const content=sounds.find(s=>s.id===selected)?.content;
              if(content)next.options.cues[cue]={action:'audio',content};
            }
            return next;
          });
        }}>
          <option value="default">{t('Declared sound')}</option><option value="chime">{t('Chime')}</option><option value="skip">{t('Skip cue')}</option>
          {value==='legacy'&&<option value="legacy">{t('Accepted sounds')}</option>}{value==='beep'&&<option value="beep">{t('Declared sound')}</option>}
          {sounds.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
        </select></div>;
      })}
    </section>}
    {(!!analysis?.readiness?.missing_roles.length||!!analysis?.readiness?.unresolved_cues.length)&&<section className="inspector-section compact-errors">
      <h3>{t('Readiness')}</h3>
      {analysis.readiness.missing_roles.map(item=><button key={item.name} onClick={()=>onLine(item.line)}>{t('Missing voice')} · {item.name} <small>L{item.line}</small></button>)}
      {analysis.readiness.unresolved_cues.map(item=><button key={item.name} onClick={()=>onLine(item.line)}>{t('Unresolved cue')} · {item.name} <small>L{item.line}</small></button>)}
    </section>}
    <section className="inspector-section">
      <button className="inspector-link" disabled={busy} onClick={()=>setPronunciation(structuredClone(document.pronunciation_rules??[]))}><BookOpen size={16}/>{t('Pronunciation dictionary')}<span className="spacer"/>{document.pronunciation_rules?.length??0}</button>
      <button className="inspector-link" onClick={onMaterials}><Volume2 size={16}/>{t('Materials')}<span className="spacer"/><Upload size={14}/></button>
    </section>
    {pronunciation&&<Modal title="Pronunciation dictionary" wide onClose={()=>setPronunciation(null)} footer={<>
      <Button label="Add rule" onClick={()=>setPronunciation([...pronunciation,{text:'',spoken:''}])}><Plus size={14}/></Button>
      <span className="spacer"/><Button label="Cancel" onClick={()=>setPronunciation(null)}/><Button label="Apply" primary
        disabled={pronunciation.some(r=>!r.text.trim()||!r.spoken.trim())} onClick={()=>{
          change(old=>({...old,pronunciation_rules:pronunciation}));setPronunciation(null);
        }}/>
    </>}>
      <div className="rule-table">{pronunciation.map((rule,index)=><div className="rule-row" key={index}>
        <Field label="Original text"><input value={rule.text} onChange={e=>setPronunciation(pronunciation.map((r,i)=>i===index?{...r,text:e.target.value}:r))}/></Field>
        <Field label="Spoken as"><input value={rule.spoken} onChange={e=>setPronunciation(pronunciation.map((r,i)=>i===index?{...r,spoken:e.target.value}:r))}/></Field>
        <Field label="Speech language"><select value={rule.language??''} onChange={e=>setPronunciation(pronunciation.map((r,i)=>i===index?{...r,language:e.target.value||undefined}:r))}><option value="">{t('Any language')}</option>{capabilities?.languages.filter(v=>v!=='auto').map(v=><option key={v}>{v}</option>)}</select></Field>
        <Field label="Role"><select value={rule.role??''} onChange={e=>setPronunciation(pronunciation.map((r,i)=>i===index?{...r,role:e.target.value||undefined}:r))}><option value="">{t('Any role')}</option>{analysis?.roles.map(v=><option key={v}>{v}</option>)}</select></Field>
        <IconButton label="Remove" onClick={()=>setPronunciation(pronunciation.filter((_,i)=>i!==index))}><Trash2 size={14}/></IconButton>
      </div>)}</div>
    </Modal>}
  </div>;
}
