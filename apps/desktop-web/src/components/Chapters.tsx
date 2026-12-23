import { useState } from 'react';
import { version } from '../../package.json';
import { ArrowDown, ArrowUp, Check, ChevronRight, Download, FileText, Layers, List, Pencil, Plus, Upload, Waves, X } from 'lucide-react';
import * as api from '../studio/api';
import { chapterSettingsMatch, type Chapter, type Snapshot } from '../studio/types';
import { useLocale, useT, errorLabel } from '../studio/i18n';
import type { ProjectController } from '../studio/useProject';
import { Button, Field, IconButton, Modal } from './Controls';
import { clock } from '../studio/types';

interface Preflight { ready:boolean;fingerprint:string;issues?:unknown[];chapters?:{chapter_id:string;title?:string;issues?:unknown[]}[];output?:{duration_ms:number;subtitle_cues:number;sample_rate_hz:number} }
export function ProjectNavigator({controller,onLine,onFocusChat,switchLocked}:{
  controller:ProjectController;onLine:(line:number)=>void;onFocusChat:()=>void;switchLocked:boolean;
}){
  const t=useT();const locale=useLocale();
  const root=controller.root!,snapshot=controller.snapshot!;
  const [chapterDialog,setChapterDialog]=useState<'add'|'rename'|null>(null);
  const [chapterTitle,setChapterTitle]=useState('');
  const [chapterId,setChapterId]=useState('');
  const [compile,setCompile]=useState(false);
  const [gap,setGap]=useState(300);
  const [audioMode,setAudioMode]=useState<'preserve'|'normalize_mono24000'>('preserve');
  const [subs,setSubs]=useState<'required'|'audio_only'>('required');
  const [preflight,setPreflight]=useState<Preflight|null>(null);
  const chapters=root.chapters.filter(chapter=>!chapter.archived);
  const current=controller.active?.chapterId;
  const busy=!!controller.task||switchLocked;
  const interrupted=chapters.some(c=>c.interrupted_unknown);
  const [retry,setRetry]=useState(false);
  const [confirmShared,setConfirmShared]=useState(false);
  const chapterDiffers=!!current&&!chapterSettingsMatch(root.project.draft,controller.document!);
  const differs=(chapter:Chapter)=>chapter.id===current?chapterDiffers:!chapter.shared_settings_current;
  const batchChanges=chapters.some(differs);
  async function batch(){
    setConfirmShared(false);
    await controller.collectionAction('chapter_batch',{retry_interrupted:retry},true);
  }
  async function move(chapter:Chapter,delta:number){
    const all=root.chapters.map(c=>c.id);const index=all.indexOf(chapter.id);
    const target=chapters[chapters.findIndex(c=>c.id===chapter.id)+delta];
    if(!target)return;
    const other=all.indexOf(target.id);
    [all[index],all[other]]=[all[other],all[index]];
    await controller.collectionAction('chapter_reorder',{chapter_ids:all});
  }
  async function add(){
    if(await controller.collectionAction(chapterDialog==='add'?'chapter_add':'chapter_rename',
      chapterDialog==='add'?{title:chapterTitle}:{chapter_id:chapterId,title:chapterTitle})){
      setChapterDialog(null);
    }
  }
  const options={gap_ms:gap,audio_mode:audioMode,subtitles:subs};
  async function checkCompilation(){
    setPreflight(null);
    await controller.doTask('chapter_compilation_preflight',false,async state=>{
      const parent=await api.request<Snapshot>('chapter_list',{path:state.root.path});
      setPreflight(await api.request<Preflight>('chapter_compilation_preflight',{path:parent.path,version:parent.project.version,
        chapter_ids:chapters.map(c=>c.id),options}));
    });
  }
  async function exportCompilation(){
    if(!preflight?.ready)return;
    const destination=await api.choosePackage(root.project.title+'-Compilation');if(!destination)return;
    if(await controller.collectionAction('chapter_compile',{chapter_ids:chapters.map(c=>c.id),options,fingerprint:preflight.fingerprint,destination})){
      setCompile(false);controller.setNotice('exported');
    }
  }
  const sources=[...snapshot.project.sources].reverse();
  return <aside className="project-navigator">
    <div className="navigator-top">
      <button className={'nav-item '+(!current?'active':'')} onClick={()=>void controller.selectChapter(null)} disabled={busy}>
        <FileText size={16}/><span>{t('Script')}</span><ChevronRight size={13}/></button>
      <div className="nav-heading"><span>{t('Chapters')}</span><span className="spacer"/>
        <IconButton label="Add chapter" onClick={()=>{setChapterTitle('');setChapterDialog('add');}} disabled={busy}><Plus size={15}/></IconButton>
        <IconButton label="Import chapters" disabled={busy} onClick={()=>void (async()=>{const files=await api.chooseFiles(['txt','md','markdown'],true);if(files.length)await controller.collectionAction('chapter_import',{files});})().catch(e=>controller.setError(api.reason(e)))}><Upload size={14}/></IconButton>
      </div>
      <div className="chapter-list">{chapters.map((chapter,index)=><div key={chapter.id} className={'chapter-nav '+(chapter.id===current?'active':'')}>
        <button disabled={busy} className="chapter-select" onClick={()=>void controller.selectChapter(chapter.id)}>
          <span className="chapter-index">{String(index+1).padStart(2,'0')}</span><span><strong>{chapter.title}</strong>
            <small>{differs(chapter)?t('Shared settings differ'):chapter.audio_id?t('Accepted'):chapter.candidate_ids.length?t('Candidate'):chapter.completed_segments+'/'+chapter.total_segments}</small></span>
        </button>
        {current===chapter.id&&<div className="chapter-nav-actions">
          <IconButton label="Rename chapter" disabled={busy} onClick={()=>{setChapterId(chapter.id);setChapterTitle(chapter.title);setChapterDialog('rename');}}><Pencil size={13}/></IconButton>
          <IconButton label="Move earlier" disabled={busy||index===0} onClick={()=>void move(chapter,-1)}><ArrowUp size={13}/></IconButton>
          <IconButton label="Move later" disabled={busy||index===chapters.length-1} onClick={()=>void move(chapter,1)}><ArrowDown size={13}/></IconButton>
          <IconButton label="Archive chapter" disabled={busy} onClick={()=>{if(window.confirm(t('Archive chapter')+' · '+chapter.title+'?'))void controller.collectionAction('chapter_archive',{chapter_id:chapter.id});}}><X size={13}/></IconButton>
        </div>}
      </div>)}</div>
      {!!chapters.length&&<div className="chapter-actions">
        {current&&<button disabled={busy} title={t('Publish shared settings')} onClick={()=>void controller.collectionAction('chapter_shared_settings',{chapter_id:current})}><Layers size={14}/>{t('Publish shared settings')}</button>}
        {interrupted&&<label className="checkbox"><input type="checkbox" checked={retry} onChange={e=>setRetry(e.target.checked)}/>{t('Retry interrupted batch')}</label>}
        <button disabled={busy||interrupted&&!retry} onClick={()=>batchChanges?setConfirmShared(true):void batch()}><Waves size={14}/>{t('Generate chapters')}</button>
        <button disabled={busy} onClick={()=>void (async()=>{const destination=await api.choosePackage(root.project.title+'-Chapters');if(destination&&await controller.collectionAction('chapter_export',{destination}))controller.setNotice('exported');})().catch(e=>controller.setError(api.reason(e)))}><Download size={14}/>{t('Export chapters')}</button>
        <button disabled={busy} onClick={()=>{setPreflight(null);setCompile(true);}}><List size={14}/>{t('Compile chapters')}</button>
      </div>}
      <div className="nav-heading history-heading"><span>{t('Script history')}</span><span className="spacer"/><small>{sources.length}</small></div>
      <div className="source-list">{sources.map((source,index)=><button className="source-row" key={source.id} disabled={busy}
        onClick={()=>{if(source.id!==snapshot.project.source_head||controller.dirty){if(window.confirm(t('Restore script')+'?'))void controller.restore(source.id);}else onLine(1);}}>
        <FileText size={13}/><span>{t('Revision')} {sources.length-index}</span>{source.id===snapshot.project.source_head&&<Check size={13}/>}
      </button>)}</div>
      <button className="nav-item conversation-nav" onClick={onFocusChat}><Waves size={15}/><span>{t('Conversation')}</span><ChevronRight size={13}/></button>
    </div>
    {root.chapters_error&&<p className="error-text nav-error">{errorLabel(root.chapters_error,locale)}</p>}
    <div className="nav-bottom"><span className="muted">Vox · v{version}</span></div>
    {chapterDialog&&<Modal title={chapterDialog==='add'?'Add chapter':'Rename chapter'} onClose={()=>setChapterDialog(null)} busy={busy}
      footer={<Button label="Save" primary disabled={busy||!chapterTitle.trim()} onClick={()=>void add()}/>}>
      <Field label="Chapter title"><input value={chapterTitle} autoFocus onChange={e=>setChapterTitle(e.target.value)}/></Field>
    </Modal>}
    {confirmShared&&<Modal title="Shared chapter settings" onClose={()=>setConfirmShared(false)} footer={<>
      <Button label="Cancel" onClick={()=>setConfirmShared(false)}/><span className="spacer"/>
      {chapterDiffers&&<Button label="Publish shared settings" onClick={()=>{setConfirmShared(false);void controller.collectionAction('chapter_shared_settings',{chapter_id:current});}}/>}
      <Button label="Use collection settings" primary onClick={()=>void batch()}/>
    </>}>
      <p>{t('Batch generation uses the collection’s shared voice, cue and pronunciation settings. It will update the differing chapter settings.')}</p>
      <div className="compile-list">{chapters.filter(differs).map(chapter=><div key={chapter.id}>{chapter.title}</div>)}</div>
    </Modal>}
    {compile&&<Modal title="Compile chapters" wide onClose={()=>setCompile(false)} busy={busy} footer={<>
      <Button label="Review export" disabled={busy} onClick={()=>void checkCompilation()}/><span className="spacer"/>
      <Button label="Export" primary disabled={busy||!preflight?.ready} onClick={()=>void exportCompilation().catch(e=>controller.setError(api.reason(e)))}/>
    </>}>
      <div className="compile-list">{chapters.map((chapter,index)=><div key={chapter.id}><span>{index+1}. {chapter.title}</span><small>{chapter.audio_id?t('Accepted'):t('Candidate')}</small></div>)}</div>
      <div className="field-grid">
        <Field label="Gap between chapters (ms)"><input type="number" min={0} max={600000} value={gap} onChange={e=>{setGap(Number(e.target.value));setPreflight(null);}}/></Field>
        <Field label="Format"><select value={audioMode} onChange={e=>{setAudioMode(e.target.value as typeof audioMode);setPreflight(null);}}><option value="preserve">{t('Keep original PCM format')}</option><option value="normalize_mono24000">{t('Normalize to mono 24 kHz')}</option></select></Field>
      </div>
      <Field label="Subtitles"><select value={subs} onChange={e=>{setSubs(e.target.value as typeof subs);setPreflight(null);}}><option value="required">{t('Include required subtitles')}</option><option value="audio_only">{t('Audio only')}</option></select></Field>
      {preflight&&<div className="preflight">{preflight.ready?<><Check size={16}/>{t('Ready to export')} · {clock((preflight.output?.duration_ms??0)/1000)} · {preflight.output?.sample_rate_hz} Hz</>:
        <div className="error-text">{JSON.stringify({issues:preflight.issues,chapters:preflight.chapters?.filter(ch=>ch.issues?.length)})}</div>}</div>}
    </Modal>}
  </aside>;
}
