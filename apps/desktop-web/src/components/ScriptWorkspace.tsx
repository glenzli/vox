import { useEffect, useRef, useState } from 'react';
import { EditorState, Compartment, EditorSelection, Transaction } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { StreamLanguage, syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { BookOpen, Braces, Check, ChevronDown, FileText, Headphones, ListMusic, Pause, Play, Upload, Users, Waves, AlertCircle, Hash, RotateCcw, ArrowDownToLine, ExternalLink } from 'lucide-react';
import type { ProjectController } from '../studio/useProject';
import type { Analysis, ReadingBlock, Selection } from '../studio/types';
import { useT, useLocale, errorLabel, deliveryLabel, languageLabel } from '../studio/i18n';
import * as api from '../studio/api';
import { Button, IconButton, Modal } from './Controls';
import { Player } from '../studio/usePlayback';
import { clock } from '../studio/types';
import { exportDubbingClip } from '../studio/dubbing';
import { insertionEnding, logicalText, sourceOffset } from '../studio/scriptText';
import scriptGuide from '../../../../docs/SPEECH_SCRIPT.md?raw';

// Highlighting is lexical presentation; core's parser supplies actual issues
// and reading events. No executable grammar is recreated in the frontend.
const language=StreamLanguage.define({
  startState:()=>({directive:false}),
  token(stream,state){
    if(stream.sol())state.directive=false;
    if(stream.sol()&&stream.match(/^\s*#/)){stream.skipToEnd();return 'heading';}
    if(stream.match(/^\s*\[/)){state.directive=true;return 'punctuation';}
    if(state.directive){
      if(stream.match(/^\]/)){state.directive=false;return 'punctuation';}
      if(stream.match(/^[\w\-一-鿿]+(?=\s*[:：])/)){return 'keyword';}
      if(stream.match(/^\d+(?:\.\d+)?(?:s|秒|次)?/))return 'number';
      if(stream.match(/^[;；:：]/))return 'punctuation';
      stream.next();return 'string';
    }
    stream.skipToEnd();return null;
  },
});
const highlighting=HighlightStyle.define([
  {tag:tags.keyword,color:'var(--syntax-key)',fontWeight:'600'},
  {tag:tags.string,color:'var(--syntax-value)'},
  {tag:tags.number,color:'var(--syntax-number)'},
  {tag:tags.heading,color:'var(--muted)',fontWeight:'600'},
  {tag:tags.punctuation,color:'var(--muted)'},
]);
export const EXAMPLES={
  narration:'[production: narration]\n[delivery: warm]\n\nAt the end of the lane, a little light was still shining.\n[pause: 0.4s]\nSomeone was waiting for the stars.',
  dialogue:'[production: dialogue]\n[role: Mia; language: English]\n[role: Leo; language: English]\n\n[speaker: Mia]\nHave you ever heard the sea at night?\n[pause: 0.4s]\n[speaker: Leo]\nYes. It sounds like a story with no end.',
  listening:'[production: listening]\n[delivery: clear]\n[role: Narrator; language: English]\n[role: Reader; language: English]\n[cue: turn; sound: chime]\n\n[speaker: Narrator]\nListen to the following sentence twice.\n[repeat: 2; gap: 1s; cue: turn]\n[speaker: Reader]\nThe library opens at nine.\n[end-repeat]\n[pause: 2s]',
};
export interface EditorPreferences { lineNumbers:boolean; font:string; size:number; }
export interface Navigation { line:number; nonce:number }
function ScriptEditor({text,onChange,onSelect,prefs,navigation,disabled}:{
  text:string;onChange:(text:string)=>void;onSelect:(selection:Selection|null)=>void;prefs:EditorPreferences;
  navigation:Navigation|null;disabled:boolean;
}){
  const t=useT();
  const host=useRef<HTMLDivElement>(null);
  const view=useRef<EditorView|null>(null);
  const callbacks=useRef({onChange,onSelect});callbacks.current={onChange,onSelect};
  const external=useRef(false);
  const rawSource=useRef(text);
  const lines=useRef(new Compartment());
  const editable=useRef(new Compartment());
  const prompt=useRef(new Compartment());
  const attributes=useRef(new Compartment());
  useEffect(()=>{
    const editor=new EditorView({
      parent:host.current!,
      state:EditorState.create({doc:logicalText(rawSource.current),extensions:[
        history(),keymap.of([...defaultKeymap,...historyKeymap,indentWithTab]),
        lines.current.of(prefs.lineNumbers?[lineNumbers(),highlightActiveLineGutter()]:[]),
        editable.current.of(EditorView.editable.of(!disabled)),
        prompt.current.of(placeholder(t('Write a passage, or ask the co-editor to help you begin.'))),
        highlightActiveLine(),EditorView.lineWrapping,language,syntaxHighlighting(highlighting),
        attributes.current.of(EditorView.contentAttributes.of({'aria-label':t('Script editor'),'spellcheck':'false'})),
        EditorView.updateListener.of(update=>{
          if(update.docChanged&&!external.current){
            const old=rawSource.current;
            const ending=insertionEnding(old);
            let next='',cursor=0;
            update.changes.iterChanges((from,to,_newFrom,_newTo,inserted)=>{
              const start=sourceOffset(old,from),end=sourceOffset(old,to);
              next+=old.slice(cursor,start)+inserted.toString().replace(/\n/g,ending);
              cursor=end;
            });
            rawSource.current=next+old.slice(cursor);
            callbacks.current.onChange(rawSource.current);
          }
          if(update.selectionSet || update.docChanged){
            const range=update.state.selection.main;
            callbacks.current.onSelect(range.empty?null:{from:sourceOffset(rawSource.current,range.from),to:sourceOffset(rawSource.current,range.to)});
          }
        }),
      ]}),
    });
    view.current=editor;
    return ()=>{editor.destroy();view.current=null;};
    // The project/view key owns history. Text and preferences update below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  useEffect(()=>{
    const editor=view.current;
    const normalized=logicalText(text);
    rawSource.current=text;
    if(editor&&editor.state.doc.toString()!==normalized){
      const old=editor.state.doc.toString();
      let from=0;while(from<old.length&&from<normalized.length&&old[from]===normalized[from])from++;
      let tail=0;while(tail<old.length-from&&tail<normalized.length-from&&old[old.length-1-tail]===normalized[normalized.length-1-tail])tail++;
      // A single transaction keeps collaboration edits undoable.
      external.current=true;
      try{editor.dispatch({changes:{from,to:old.length-tail,insert:normalized.slice(from,normalized.length-tail)},annotations:Transaction.userEvent.of('input')});}
      finally{external.current=false;}
    }
    if(editor){const range=editor.state.selection.main;callbacks.current.onSelect(range.empty?null:{from:sourceOffset(text,range.from),to:sourceOffset(text,range.to)});}
  },[text]);
  useEffect(()=>{view.current?.dispatch({effects:lines.current.reconfigure(prefs.lineNumbers?[lineNumbers(),highlightActiveLineGutter()]:[])});},[prefs.lineNumbers]);
  useEffect(()=>{view.current?.dispatch({effects:editable.current.reconfigure(EditorView.editable.of(!disabled))});},[disabled]);
  const locale=useLocale();
  useEffect(()=>{view.current?.dispatch({effects:[
    prompt.current.reconfigure(placeholder(t('Write a passage, or ask the co-editor to help you begin.'))),
    attributes.current.reconfigure(EditorView.contentAttributes.of({'aria-label':t('Script editor'),'spellcheck':'false'})),
  ]});},[locale]);
  useEffect(()=>{
    const editor=view.current;
    if(!editor||!navigation||navigation.line<1)return;
    const line=editor.state.doc.line(Math.min(navigation.line,editor.state.doc.lines));
    editor.dispatch({selection:EditorSelection.single(line.from,line.to),effects:EditorView.scrollIntoView(line.from,{y:'center'})});
    editor.focus();
  },[navigation]);
  return <div className="script-editor" ref={host} style={{'--editor-font':prefs.font,'--editor-size':prefs.size+'px'} as React.CSSProperties}/>;
}

function Reading({blocks,onLine}:{blocks:ReadingBlock[];onLine:(n:number)=>void}){
  const t=useT();const locale=useLocale();
  return <div className="reading-blocks">{blocks.map((block,index)=>{
    const key=block.line+'-'+index;
    if(block.kind==='repeat')return <section className="repeat-block" key={key}>
      <button className="reading-meta" onClick={()=>onLine(block.line)}>
        <RotateCcw size={14}/> {t('Repeat')} ×{block.count} {block.gap_ms? ' · '+block.gap_ms/1000+'s':''}
        {block.between_cue?' · '+block.between_cue:''}</button>
      <Reading blocks={block.blocks??[]} onLine={onLine}/>
    </section>;
    if(block.kind==='speech')return <article className="spoken-block" key={key}>
      <div className="spoken-meta"><span>{block.role||t('Narration')}</span>
        {block.language&&<span>{t(languageLabel(block.language))}</span>}
        {block.delivery&&<span>{t(deliveryLabel[block.delivery])}</span>}
        <button className="line-link" onClick={()=>onLine(block.line)} title={t('Script editor')}>L{block.line}</button>
      </div><p>{block.text}</p>
      {block.issues?.map(issue=><small className="error-text" key={issue}>{errorLabel(issue,locale)}</small>)}
    </article>;
    const label=block.kind==='pause'?t('Pause cue')+' '+(block.milliseconds??0)/1000+'s':
      block.kind==='cue'?t('Cue sounds')+' · '+block.label:
      block.kind==='scene'?t('Scene')+' · '+block.label:block.kind==='note'?t('Note')+' · '+block.text:block.text??block.label??'';
    return <button className={'reading-marker '+(block.kind==='issue'?'error-text':'')} key={key} onClick={()=>onLine(block.line)}>
      {block.kind==='pause'?<Waves size={14}/>:block.kind==='cue'?<Headphones size={14}/>:<Hash size={14}/>}
      <span>{label}</span><span className="line-link">L{block.line}</span>
    </button>;
  })}</div>;
}

function Segments({controller,player,onLine}:{controller:ProjectController;player:Player;onLine:(n:number)=>void}){
  const t=useT();const plan=controller.snapshot?.segment_plan;
  return <div className="segment-list">
    <div className="segment-summary">
      <span>{(plan?.segments??[]).filter(s=>s.accepted_id).length}/{plan?.segments.length??0} {t('Selected')}</span>
      <Button label="Assemble selected segments" primary disabled={!!controller.task||controller.dirty||!plan?.all_accepted}
        onClick={()=>void controller.render('assemble_segments')}><Waves size={14}/></Button>
    </div>
    {!plan?.segments.length&&<div className="empty">{t('Check script and voices')}</div>}
    {plan?.segments.map(segment=><article className="segment" key={segment.index+'-'+segment.key}>
      <header><button className="line-link" onClick={()=>onLine(segment.line)}>L{segment.line||1}</button>
        <strong>{segment.role||t('Narration')}</strong><span className="muted">{t(languageLabel(segment.language))}</span>
        <span className="spacer"/>
        <Button label="Generate segment" onClick={()=>void controller.render('render_segment',{segment_key:segment.key})}
          disabled={!!controller.task||controller.dirty||!plan.ready}><Play size={13}/></Button>
      </header>
      <p>{segment.text}</p>
      {segment.spoken_text!==segment.text&&<small className="muted">{t('Spoken as')} · {segment.spoken_text}</small>}
      <div className="segment-takes">{segment.candidates.map((take,index)=><div className={'mini-take '+(segment.accepted_id===take.id?'selected':'')} key={take.id}>
        <IconButton label={player.state.id===take.id&&player.state.playing?'Pause':'Play'} active={player.state.id===take.id&&player.state.playing}
          onClick={()=>void player.play(take.id,()=>controller.currentCall<import('../studio/types').Playback>('segment_playback',{segment_id:take.id}))}>{player.state.id===take.id&&player.state.playing?<Pause size={14}/>:<Play size={14}/>}</IconButton>
        <span>{t(take.accepted?'Accepted':'Candidate')} {index+1}</span><small>{clock(take.duration_millis/1000)}</small>
        <IconButton label="Select this segment take" disabled={!!controller.task||controller.dirty||segment.accepted_id===take.id}
          onClick={()=>void controller.chooseSegment(take.id)}><Check size={15}/></IconButton>
        {take.accepted&&<>
          <IconButton label="Export voice clip" disabled={!!controller.task} onClick={()=>void exportDubbingClip(controller,'segment',take.id,false)}><ArrowDownToLine size={14}/></IconButton>
          <IconButton label="Open voice clip in Wave" disabled={!!controller.task} onClick={()=>void exportDubbingClip(controller,'segment',take.id,true)}><ExternalLink size={14}/></IconButton>
        </>}
      </div>)}</div>
    </article>)}
  </div>;
}
export function ScriptWorkspace({controller,analysis,player,prefs,onSelect,navigation,onNavigate}:{
  controller:ProjectController;analysis:Analysis|null;player:Player;prefs:EditorPreferences;
  onSelect:(s:Selection|null)=>void;navigation:Navigation|null;onNavigate:(line:number)=>void;
}){
  const t=useT();const locale=useLocale();
  const [guide,setGuide]=useState(false);
  const [examples,setExamples]=useState(false);
  const document=controller.document!;
  const busy=!!controller.task;
  function insertExample(key:keyof typeof EXAMPLES){
    if(document.text.trim()&&!window.confirm(t('Replace the current script with this example?')))return;
    controller.updateDocument(old=>({...old,text:EXAMPLES[key],format:'production_script'}));
    controller.setWorkspace('script');setExamples(false);
  }
  const issue=analysis?.issues[0];
  return <section className="script-workspace">
    <header className="workspace-toolbar">
      <div className="workspace-tabs">
        {([{id:'script',label:'Script',icon:FileText},{id:'read',label:'Read',icon:BookOpen},{id:'segments',label:'Segments',icon:ListMusic}] as const).map(({id,label,icon:Icon})=>
          <button key={id} className={controller.workspace===id?'active':''} onClick={()=>controller.setWorkspace(id)}><Icon size={15}/>{t(label)}</button>)}
      </div>
      <span className="spacer"/>
      <select aria-label={t('Format')} value={document.format} disabled={busy} onChange={e=>controller.updateDocument(old=>({...old,format:e.target.value as typeof old.format}))}>
        <option value="plain">{t('Plain narration')}</option><option value="production_script">{t('Production script')}</option>
      </select>
      <IconButton label="Import text" disabled={busy} onClick={()=>void (async()=>{
        try{const [file]=await api.chooseFiles(['txt','md','markdown']);if(file)await controller.mutate('import_script',{file});}
        catch(e){controller.setError(api.reason(e));}
      })()}><Upload size={16}/></IconButton>
      <div className="menu-anchor"><IconButton label="Insert example" disabled={busy} active={examples} onClick={()=>setExamples(!examples)}><Braces size={16}/><ChevronDown size={10}/></IconButton>
        {examples&&<div className="popup-menu">
          <button onClick={()=>insertExample('narration')}><FileText size={15}/>{t('Narration')}</button>
          <button onClick={()=>insertExample('dialogue')}><Users size={15}/>{t('Dialogue')}</button>
          <button onClick={()=>insertExample('listening')}><Headphones size={15}/>{t('Listening material')}</button>
        </div>}
      </div>
      <IconButton label="Script guide" onClick={()=>setGuide(true)}><BookOpen size={16}/></IconButton>
    </header>
    <div className="script-main">
      {controller.workspace==='script'?<ScriptEditor text={document.text} prefs={prefs} navigation={navigation} disabled={busy}
        onSelect={onSelect} onChange={text=>controller.updateDocument(old=>({...old,text}))}/>:
        controller.workspace==='read'?<div className="reading-page">
          {document.format==='plain'?<p className="plain-reading">{document.text||t('No script')}</p>:
            analysis?.reading?.source_text===document.text?<Reading blocks={analysis.reading.blocks} onLine={onNavigate}/>:<div className="empty">{t('Checking script…')}</div>}
        </div>:<Segments controller={controller} player={player} onLine={onNavigate}/>}
    </div>
    <footer className="script-footer">
      <span className={'status-chip '+(analysis?.ready?'ready':'')}>
        {analysis?.ready?<Check size={13}/>:<AlertCircle size={13}/>}
        {t(!document.text.trim()?'Write a script to begin':!analysis?'Checking script…':analysis.ready?'Script ready':'Check script and voices')}
      </span>
      {issue&&<button className="issue-link" onClick={()=>onNavigate(issue.line)} title={errorLabel(issue.code,locale)}>L{issue.line} · {errorLabel(issue.code,locale)}</button>}
      <span className="spacer"/>
      <span className="muted char-count">{document.text.length}</span>
      {controller.task?.cancellable?<Button label={controller.task.stopping?'Stopping after current request…':'Stop generation'} onClick={()=>void controller.cancel()} disabled={controller.task.stopping}/>:<Button label="Generate voiceover" primary
        disabled={busy||!analysis?.ready} onClick={()=>void controller.render('render')}><Waves size={15}/></Button>}
    </footer>
    {guide&&<Modal title="Script guide" wide onClose={()=>setGuide(false)} footer={<Button label="Close" onClick={()=>setGuide(false)}/>}>
      <pre className="script-guide">{scriptGuide}</pre>
    </Modal>}
  </section>;
}
