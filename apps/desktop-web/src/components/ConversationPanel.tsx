import { useEffect, useRef, useState } from 'react';
import { ArrowUp, AtSign, Check, CircleAlert, FileText, Loader2, MessageCircle, RotateCcw, Square, WandSparkles, X } from 'lucide-react';
import * as api from '../studio/api';
import { useLocale, useT, errorLabel, languageLabel, deliveryLabel, toolLabel, type Message } from '../studio/i18n';
import type { ProjectController } from '../studio/useProject';
import { sameDocument, type Capabilities, type Conversation, type Exchange, type Proposal, type Selection, type Snapshot } from '../studio/types';
import { providerName, type AssistantSettings } from '../studio/assistantModels';
import { effortMessage } from './AssistantSettings';
import { ModelPicker } from './ModelPicker';
import { Button, IconButton, Modal } from './Controls';
import { voiceName } from './VoicePanel';

const stateLabel:Record<string,Message>={continued:'Continued conversation',restored:'Restored conversation',started:'New conversation'};

export function proposalIsCurrent(proposal:Proposal,snapshot:Snapshot,document:Snapshot['project']['draft']) {
  return proposal.projectId===snapshot.project.id && proposal.baseVersion===snapshot.project.version &&
    sameDocument(proposal.before,document) && sameDocument(proposal.before,snapshot.project.draft);
}
function ProposalReview({proposal,onClose,onApply,current,capabilities,snapshot}:{
  proposal:Proposal;onClose:()=>void;onApply:()=>void;current:boolean;capabilities:Capabilities|null;snapshot:Snapshot;
}){
  const t=useT();
  const changed=proposal.before.text!==proposal.document.text;
  const settingsChanged=!sameDocument({...proposal.before,text:''},{...proposal.document,text:''});
  const old=proposal.before;const next=proposal.document;
  const roles=new Set([...Object.keys(old.options.roles),...Object.keys(next.options.roles),
    ...Object.keys(old.options.reference_roles??{}),...Object.keys(next.options.reference_roles??{})]);
  const binding=(doc:typeof old,role:string)=>doc.options.reference_roles?.[role]?.source_revision_id??doc.options.roles[role]?.alias??'—';
  const roleChanges=[...roles].filter(role=>binding(old,role)!==binding(next,role));
  const beforeVoice=old.reference_voice?.source_revision_id??old.voice;
  const afterVoice=next.reference_voice?.source_revision_id??next.voice;
  const name=(id:string)=>snapshot.project.voice_library?.find(v=>v.id===id)?.name??voiceName(id,capabilities);
  return <Modal title="Review changes" wide onClose={onClose} footer={<>
    <span className="spacer"/><Button label="Close" onClick={onClose}/>
    <Button label="Apply to script" primary onClick={onApply} disabled={!current}><Check size={14}/></Button>
  </>}>
    {changed?<div className="proposal-comparison">
      <section><h3>{t('Before')}</h3><pre>{old.text||'—'}</pre></section>
      <section><h3>{t('After')}</h3><pre>{next.text}</pre></section>
    </div>:<p className="muted">{t('No script changes')}</p>}
    {settingsChanged&&<section className="proposal-settings"><h3>{t('Voice and cue changes')}</h3>
      {old.format!==next.format&&<p>{t('Format')}: {old.format} → {next.format}</p>}
      {beforeVoice!==afterVoice&&<p>{t('Default voice')}: {name(beforeVoice)} → {name(afterVoice)}</p>}
      {roleChanges.map(role=><p key={role}>{role}: {name(binding(old,role))} → {name(binding(next,role))}</p>)}
      {old.language!==next.language&&<p>{t('Speech language')}: {t(languageLabel(old.language))} → {t(languageLabel(next.language))}</p>}
      {old.speed_milli!==next.speed_milli&&<p>{t('Pace')}: {old.speed_milli/1000}× → {next.speed_milli/1000}×</p>}
      {old.delivery!==next.delivery&&<p>{t('Performance')}: {t(deliveryLabel[old.delivery??'neutral'])} → {t(deliveryLabel[next.delivery??'neutral'])}</p>}
      {JSON.stringify(old.options.cues)!==JSON.stringify(next.options.cues)&&<p>{t('Cue sounds')}: {Object.keys(next.options.cues).join(', ')||'—'}</p>}
    </section>}
    {!proposal.analysis.ready&&<small className="error-text">{t('Proposed script needs review')}</small>}
  </Modal>;
}

export function ConversationPanel({controller,selection,focusNonce,initialBrief,onActive,onVoices,assistant,active,capabilities}:{
  controller:ProjectController;selection:Selection|null;focusNonce:number;initialBrief?:string;
  onActive:(active:boolean)=>void;onVoices:()=>void;assistant:AssistantSettings;active:boolean;capabilities:Capabilities|null;
}){
  const t=useT();const locale=useLocale();
  const snapshot=controller.snapshot!;
  const [history,setHistory]=useState<Conversation|null>(null);
  const [chatError,setChatError]=useState('');
  const [message,setMessage]=useState(initialBrief??'');
  const [scope,setScope]=useState<'script'|'selection'>('script');
  const [request,setRequest]=useState<{id:string;user:string}|null>(null);
  const [phase,setPhase]=useState<Message>('Thinking…');
  const [tools,setTools]=useState<string[]>([]);
  const [review,setReview]=useState<Exchange|null>(null);
  const composer=useRef<HTMLTextAreaElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const pending=useRef<string|null>(null);
  const mounted=useRef(true);
  const {provider,choice,connection,ready:modelReady}=assistant;
  const {model,effort,executable}=choice;
  const connecting=connection.busy;
  const connectionError=connection.error||(!modelReady&&!connecting&&connection.catalog?(provider==='codex'?'codex_model_unavailable':'agy_model_unavailable'):'');
  const returnSends=api.readLocal('return-sends',true);

  useEffect(()=>{
    mounted.current=true;
    return()=>{mounted.current=false;if(pending.current)void api.cancelChat(pending.current).catch(()=>{});};
  },[]);
  useEffect(()=>{
    if(focusNonce || initialBrief)composer.current?.focus();
  },[focusNonce]);
  useEffect(()=>{if(initialBrief)setMessage(previous=>previous||initialBrief);},[initialBrief]);
  useEffect(()=>{
    if(selection)setScope('selection');else setScope('script');
  },[selection?.from,selection?.to]);
  useEffect(()=>{
    let current=true;
    void api.history(snapshot).then(value=>{if(current)setHistory(value);}).catch(e=>{if(current)setChatError(api.reason(e));});
    return()=>{current=false;};
  },[snapshot.path,snapshot.project.id]);
  useEffect(()=>{
    let disposed=false;let cleanup:(()=>void)|undefined;
    void api.onChatProgress(event=>{
      if(disposed||event.requestId!==pending.current)return;
      if(event.phase==='tool'&&event.tool){
        setPhase(toolLabel[event.tool]??'Thinking…');
        if(event.status==='completed')setTools(old=>[...old.filter(v=>v!==event.tool),event.tool!]);
      }else if(event.phase==='session')setPhase(stateLabel[event.state??'']??'Reading project');
      else setPhase('Thinking…');
    }).then(fn=>{if(disposed)fn();else cleanup=fn;}).catch(()=>{});
    return()=>{disposed=true;cleanup?.();};
  },[]);
  useEffect(()=>{if(scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;},[history,phase,request]);

  const canSend=message.trim()&&modelReady&&!request&&!controller.task&&!connecting;
  async function send(){
    if(!canSend||pending.current)return;
    const id=crypto.randomUUID();const user=message.trim();
    const effectiveSelection=scope==='selection'?selection:null;
    const textAtSend=controller.document!.text;
    pending.current=id;setRequest({id,user});setMessage('');setTools([]);setPhase('Reading project');setChatError('');onActive(true);
    try{
      // Pin a saved draft for model context. Editing can continue during the
      // response; applying an obsolete proposal then requires a new turn.
      const saved=await controller.flush();
      if(effectiveSelection&&saved.project.draft.text!==textAtSend)throw new Error('selection_changed');
      const result=await api.chat(saved,{requestId:id,provider,executable,model,effort,message:user,
        scope:effectiveSelection?'selection':'script',selection:effectiveSelection,selectedAudio:controller.selectedAudio});
      if(mounted.current&&pending.current===id)setHistory(result);
    }catch(e){
      if(mounted.current){setChatError(api.reason(e));setMessage(previous=>previous||user);}
    }finally{
      if(pending.current===id)pending.current=null;
      if(mounted.current){setRequest(null);onActive(false);}
    }
  }
  async function resolve(exchange:Exchange,apply:boolean,execute=false){
    if(request||controller.task)return;
    setChatError('');
    let action:import('../studio/types').PreparedAction|null=null;
    const ok=await controller.doTask('assistant_resolve',false,async state=>{
      const result=await api.resolveProposal(state.current,exchange.id,apply);
      setHistory(result.history);action=result.action;
      if(apply)await controller.syncAfterProposal();
      setReview(null);
    });
    if(ok&&apply&&execute&&action)await controller.executeAction(action);
  }
  const promptSelection=scope==='selection'&&selection?controller.document!.text.slice(selection.from,selection.to):'';
  const showExchange=(entry:Exchange)=>{
    const proposal=entry.proposal;
    const current=!!proposal&&proposalIsCurrent(proposal,snapshot,controller.document!);
    const pendingProposal=entry.status==='proposed'&&proposal;
    const isExport=proposal?.action?.kind==='export';
    const hasAction=!!proposal?.action;
    return <article className="exchange" key={entry.id}>
      <div className="user-message"><small><AtSign size={11}/>{t(entry.target==='selection'?'Selection only':'Whole script')}</small><p>{entry.user}</p></div>
      <div className="session-note">{providerName[entry.provider??'codex']} · {entry.model}{entry.provider!=='agy'&&entry.effort?' · '+t(effortMessage(entry.effort)):''}{entry.session?' · '+t(stateLabel[entry.session]??'New conversation'):''}</div>
      {!!entry.tools.length&&<div className="tool-activity">{[...new Set(entry.tools)].map(tool=><span key={tool}><Check size={12}/>{t(toolLabel[tool]??'Working…')}</span>)}</div>}
      {entry.reply&&<div className="assistant-message">{entry.reply}</div>}
      {entry.error&&<div className="chat-error"><CircleAlert size={14}/>{errorLabel(entry.error,locale)}</div>}
      {pendingProposal&&<div className="proposal-card">
        <header><FileText size={17}/><strong>{t(current?'Suggested edit':'Outdated proposal')}</strong>
          <span className="spacer"/><IconButton label="Dismiss" disabled={!!request||!!controller.task} onClick={()=>void resolve(entry,false)}><X size={14}/></IconButton>
        </header>
        {proposal.before.text!==proposal.document.text&&<p className="proposal-excerpt">{proposal.document.text}</p>}
        {!current&&<small className="muted">{t('The draft changed. Ask for an updated edit.')}</small>}
        <div className="proposal-actions">
          <Button label="Review changes" onClick={()=>setReview(entry)}/>
          <Button label={hasAction?(isExport?'Apply and export':'Apply and generate'):'Apply to script'} primary
            disabled={!current||!!request||!!controller.task} onClick={()=>void resolve(entry,true,hasAction)}><Check size={14}/></Button>
        </div>
      </div>}
      {entry.status==='applied'&&<div className="action-receipt"><Check size={12}/>{t('Applied')}</div>}
      {entry.status==='dismissed'&&<div className="action-receipt">{t('Dismissed')}</div>}
    </article>;
  };
  return <div className="conversation">
    <header className="conversation-header">
      <span className={'connection-dot '+(modelReady?'ready':'')}/>
      <span>{connecting?t('Connecting AI service…'):providerName[provider]}</span>
      <span className="spacer"/>
      <IconButton label="Reconnect" disabled={connecting||!!request} onClick={()=>void assistant.connect(provider)}><RotateCcw size={15}/></IconButton>
      <IconButton label="Start a new model session" disabled={!!request||!!controller.task} onClick={()=>void api.newConversation(snapshot).then(setHistory).catch(e=>setChatError(api.reason(e)))}><MessageCircle size={16}/></IconButton>
    </header>
    <div ref={scroll} className="conversation-scroll">
      {!history?.exchanges.length&&!request&&<div className="chat-intro">
        <div className="chat-symbol"><WandSparkles size={23} strokeWidth={1.6}/></div>
        <h3>{t('Write, direct and refine a voice together.')}</h3>
        <p>{t('Describe what you want to make…')}</p>
        <div className="starter-prompts">
          <button onClick={()=>{setMessage(locale==='zh'?'帮我起草一段温暖、自然的旁白。':'Help me write a warm, natural narration.');composer.current?.focus();}}>{t('Narration')} <ArrowUp size={13}/></button>
          <button onClick={()=>{setMessage(locale==='zh'?'把这段内容改成双人对话，为每个角色选合适的声音。':'Turn this into a two-person dialogue and choose suitable voices.');composer.current?.focus();}}>{t('Dialogue')} <ArrowUp size={13}/></button>
          <button onClick={()=>{setMessage(locale==='zh'?'帮我制作英语听力材料，用正确的重复、提示音和停顿。':'Help me prepare an English listening exercise with repetition, cues and pauses.');composer.current?.focus();}}>{t('Listening material')} <ArrowUp size={13}/></button>
        </div>
      </div>}
      {history?.exchanges.map(showExchange)}
      {request&&<article className="exchange pending"><div className="user-message"><p>{request.user}</p></div>
        {!!tools.length&&<div className="tool-activity">{tools.map(tool=><span key={tool}><Check size={12}/>{t(toolLabel[tool]??'Working…')}</span>)}</div>}
        <div className="chat-thinking"><Loader2 size={15} className="spin"/>{t(phase)}</div></article>}
      {chatError&&<div className="chat-error"><CircleAlert size={14}/>{errorLabel(chatError,locale)}</div>}
    </div>
    {connectionError&&<div className="connection-error"><CircleAlert size={14}/><span>{errorLabel(connectionError,locale)}</span></div>}
    <div className="composer-wrap">
      <div className="composer">
        <div className="composer-target">
          <AtSign size={14}/><select aria-label={t('Script context')} value={scope} disabled={!!request}
            onChange={e=>setScope(e.target.value as typeof scope)}>
            <option value="script">{t('Whole script')}</option><option value="selection" disabled={!selection}>{t('Selection only')}</option>
          </select>
          {!!promptSelection&&<span title={promptSelection} className="selection-preview">{promptSelection}</span>}
          <span className="spacer"/><IconButton label="Voices" onClick={onVoices}><WandSparkles size={14}/></IconButton>
        </div>
        <textarea ref={composer} value={message} placeholder={t('Ask about this script…')} rows={3} aria-label={t('Ask about this script…')}
          onChange={e=>setMessage(e.target.value)} onKeyDown={e=>{
            if(e.key==='Enter'&&!e.nativeEvent.isComposing&&((returnSends&&!e.shiftKey)||e.metaKey||e.ctrlKey)){e.preventDefault();void send();}
          }}/>
        <div className="composer-actions"><span className="spacer"/>
          <ModelPicker settings={assistant} active={active} disabled={!!request} last={history?.exchanges.at(-1)}/>
          {request?<button className="send-button" title={t('Stop response')} aria-label={t('Stop response')} onClick={()=>void api.cancelChat(request.id)}><Square size={15}/></button>:
            <button className="send-button" title={t('Send')} aria-label={t('Send')} disabled={!canSend} onClick={()=>void send()}><ArrowUp size={19}/></button>}
        </div>
      </div>
      <small className="conversation-privacy">{t('Conversation uses your selected local CLI login. The current script and project text context are sent to that service. Audio and credentials stay local.')}</small>
    </div>
    {review?.proposal&&<ProposalReview proposal={review.proposal} snapshot={snapshot} capabilities={capabilities} current={proposalIsCurrent(review.proposal,snapshot,controller.document!)}
      onClose={()=>setReview(null)} onApply={()=>void resolve(review,true)}/>}
  </div>;
}
