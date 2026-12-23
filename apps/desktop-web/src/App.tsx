import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, Check, ChevronRight, CircleAlert, FileAudio, FileText, FolderOpen, History, Loader2, MessageCircle, Mic, Plus, RotateCcw, Save, Settings2, Waves, X, AudioLines } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { version } from '../package.json';
import brand from '../../../assets/branding/app-icon.png';
import * as api from './studio/api';
import { useProject, type ProjectController } from './studio/useProject';
import { usePlayback } from './studio/usePlayback';
import { useAssistantSettings, type AssistantSettings } from './studio/assistantModels';
import { useNativeTitlebar } from './studio/nativeTitlebar';
import { LocaleContext, errorLabel, localeFrom, useT, zh, type Language, type Message } from './studio/i18n';
import type { Analysis, Capabilities, Selection } from './studio/types';
import { Button, Field, IconButton, Modal } from './components/Controls';
import { ScriptWorkspace, type EditorPreferences, type Navigation } from './components/ScriptWorkspace';
import { ProjectNavigator } from './components/Chapters';
import { AudioDeck } from './components/AudioDeck';
import { ConversationPanel } from './components/ConversationPanel';
import { AssistantConfiguration } from './components/AssistantSettings';
import { VoicePanel } from './components/VoicePanel';
import { MaterialsPanel } from './components/MaterialsPanel';
import { SubtitleDialog } from './components/Subtitles';
import { DubbingPanel } from './components/DubbingPanel';
import './styles.css';

type Preferences = {
  locale:Language|'system';theme:'system'|'light'|'dark';editor:EditorPreferences;returnSends:boolean;
};
const defaults:Preferences={locale:'system',theme:'system',editor:{lineNumbers:true,font:'ui-monospace, SFMono-Regular, Menlo, monospace',size:15},returnSends:true};
type Inspector='chat'|'voices'|'materials';
function Welcome({controller,onCreate,onOpen,onRecent,onDubbing}:{
  controller:ProjectController;onCreate:(chat:boolean)=>void;onOpen:()=>void;onRecent:(path:string)=>void;onDubbing:()=>void;
}){
  const t=useT();
  return <main className="welcome">
    <div className="welcome-top">
      <img src={brand} width={66} height={66} alt="Vox"/>
      <h1>Vox</h1><p>{t('Write, direct and refine a voice together.')}</p>
    </div>
    <div className="welcome-body">
      <div className="welcome-actions">
        <button className="welcome-action primary" disabled={!!controller.task} onClick={()=>onCreate(true)}>
          <span className="welcome-action-icon"><MessageCircle size={24} strokeWidth={1.7}/></span>
          <span><strong>{t('Create with conversation')}</strong><small>{t('Start from an idea, dialogue or listening exercise.')}</small></span><ChevronRight size={17}/>
        </button>
        <button className="welcome-action" disabled={!!controller.task} onClick={()=>onCreate(false)}>
          <span className="welcome-action-icon"><FileText size={24} strokeWidth={1.7}/></span>
          <span><strong>{t('Start with a script')}</strong><small>{t('New project')}</small></span><ChevronRight size={17}/>
        </button>
        <button className="welcome-action" disabled={!!controller.task} onClick={onOpen}>
          <span className="welcome-action-icon"><FolderOpen size={24} strokeWidth={1.7}/></span>
          <span><strong>{t('Open project')}</strong><small>{t('Continue an existing production.')}</small></span><ChevronRight size={17}/>
        </button>
        <button className="welcome-action" disabled={!!controller.task} onClick={onDubbing}>
          <span className="welcome-action-icon"><AudioLines size={24} strokeWidth={1.7}/></span>
          <span><strong>{t('Open dubbing request')}</strong><small>{t('Continue a voiceover request from Wave.')}</small></span><ChevronRight size={17}/>
        </button>
      </div>
      <section className="recent-panel"><h2><History size={16}/>{t('Recent projects')}</h2>
        {controller.recents.length?controller.recents.map(item=><button key={item.path} className="recent-item" disabled={!!controller.task} onClick={()=>onRecent(item.path)}>
          <span className="recent-icon"><FileAudio size={19}/></span><span><strong>{item.title}</strong><small>{item.path}</small></span><ChevronRight size={14}/>
        </button>):<div className="recent-empty">{t('No recent projects')}</div>}
      </section>
    </div>
    <small className="welcome-version">Vox · v{version}</small>
  </main>;
}
function Settings({value,onChange,onClose,assistant,chatActive}:{
  value:Preferences;onChange:(p:Preferences)=>void;onClose:()=>void;assistant:AssistantSettings;chatActive:boolean;
}){
  const t=useT();
  const [editor,setEditor]=useState(()=>api.editorExecutable()??'');
  function editorPath(path:string){setEditor(path);api.writeLocal('wave.executable',path.trim()||null);}
  return <Modal title="Settings" onClose={onClose} footer={<Button label="Close" primary onClick={onClose}/>}>
    <div className="field-grid">
      <Field label="Interface language"><select value={value.locale} onChange={e=>onChange({...value,locale:e.target.value as Preferences['locale']})}>
        <option value="system">{t('System')}</option><option value="zh">{t('Chinese (Simplified)')}</option><option value="en">English</option>
      </select></Field>
      <Field label="Theme"><select value={value.theme} onChange={e=>onChange({...value,theme:e.target.value as Preferences['theme']})}>
        <option value="system">{t('System')}</option><option value="light">{t('Light')}</option><option value="dark">{t('Dark')}</option>
      </select></Field>
    </div>
    <div className="field-grid">
      <Field label="Script font"><select value={value.editor.font} onChange={e=>onChange({...value,editor:{...value.editor,font:e.target.value}})}>
        <option value={defaults.editor.font}>{t('System monospace')}</option>
        <option value="-apple-system, BlinkMacSystemFont, sans-serif">{t('System sans serif')}</option>
        <option value="Menlo, monospace">Menlo</option><option value="Monaco, monospace">Monaco</option><option value="Georgia, serif">Georgia</option>
        <option value="Arial, sans-serif">Arial</option><option value="'PingFang SC', sans-serif">苹方</option>
      </select></Field>
      <Field label="Script font size"><input type="number" min={11} max={32} value={value.editor.size}
        onChange={e=>onChange({...value,editor:{...value.editor,size:Math.max(11,Math.min(32,Number(e.target.value)||15))}})}/></Field>
    </div>
    <label className="checkbox"><input type="checkbox" checked={value.editor.lineNumbers} onChange={e=>onChange({...value,editor:{...value.editor,lineNumbers:e.target.checked}})}/>{t('Line numbers')}</label>
    <label className="checkbox"><input type="checkbox" checked={value.returnSends} onChange={e=>onChange({...value,returnSends:e.target.checked})}/>{t('Return sends messages')}</label>
    <AssistantConfiguration settings={assistant} disabled={chatActive}/>
    <Field label="Audio editor executable"><div className="inline"><input placeholder={t('Detect Wave automatically')} value={editor} onChange={e=>editorPath(e.target.value)} style={{flex:1}}/>
      <IconButton label="Choose executable" onClick={()=>void api.chooseCli('Wave').then(path=>{if(path)editorPath(path);}).catch(()=>{})}><FolderOpen size={15}/></IconButton></div></Field>
    <p className="muted">{t('Shortcuts: Cmd/Ctrl+S saves, Cmd/Ctrl+K focuses chat.')}</p>
    <div className="settings-footer"><Button label="Reset" onClick={()=>onChange(defaults)}/></div>
  </Modal>;
}
function Workbench(){
  const controller=useProject();
  const assistant=useAssistantSettings();
  const player=usePlayback(controller.setError);
  const [prefs,setPrefs]=useState<Preferences>(()=>({...defaults,...api.readLocal('preferences',defaults)}));
  const [theme,setTheme]=useState<'light'|'dark'>(()=>matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
  const [settings,setSettings]=useState(false);
  const [create,setCreate]=useState<'chat'|'script'|null>(null);
  const [name,setName]=useState('');
  const [brief,setBrief]=useState('');
  const [initialBrief,setInitialBrief]=useState('');
  const [inspector,setInspector]=useState<Inspector>('chat');
  const [selection,setSelection]=useState<Selection|null>(null);
  const [navigation,setNavigation]=useState<Navigation|null>(null);
  const [focusNonce,setFocusNonce]=useState(0);
  const [chatActive,setChatActive]=useState(false);
  const [recording,setRecording]=useState(false);
  const [subtitles,setSubtitles]=useState(false);
  const [caps,setCaps]=useState<Capabilities|null>(null);
  const [runtime,setRuntime]=useState<'checking'|'ready'|'unavailable'>('checking');
  const [analysis,setAnalysis]=useState<Analysis|null>(null);
  const closePending=useRef(false);
  const controllerRef=useRef(controller);controllerRef.current=controller;
  const restrictions=useRef({chatActive,recording,subtitles});restrictions.current={chatActive,recording,subtitles};
  const snapshot=controller.snapshot;
  const documentId=snapshot?snapshot.project.id+':'+snapshot.path:'';
  const lock=!!controller.task||chatActive||recording||subtitles;
  const locale=localeFrom(prefs.locale);
  const actualTheme=prefs.theme==='system'?theme:prefs.theme;
  const titlebar=useNativeTitlebar(documentId,actualTheme);
  const tr=(key:Message)=>locale==='zh'?zh[key]:key;
  function updatePreferences(value:Preferences){setPrefs(value);api.writeLocal('preferences',value);api.writeLocal('return-sends',value.returnSends);}
  useEffect(()=>{
    const query=matchMedia('(prefers-color-scheme: dark)');
    const changed=()=>setTheme(query.matches?'dark':'light');
    query.addEventListener('change',changed);return()=>query.removeEventListener('change',changed);
  },[]);
  useEffect(()=>{
    document.documentElement.dataset.theme=actualTheme;document.documentElement.lang=locale==='zh'?'zh-CN':'en';
  },[actualTheme,locale]);
  useEffect(()=>{
    if(!api.desktop)return;
    let live=true;
    void api.capabilities().then(value=>{if(live)setCaps(value);}).catch(e=>{if(live)controllerRef.current.setError(api.reason(e));});
    void api.probeRuntime().then(value=>{if(live)setRuntime(value.ready?'ready':'unavailable');}).catch(()=>{if(live)setRuntime('unavailable');});
    async function openLaunch(){
      try{
        const path=await api.launchProject();
        if(path&&live){
          if(restrictions.current.chatActive||restrictions.current.recording||restrictions.current.subtitles||controllerRef.current.task){
            controllerRef.current.setError('render_busy');return;
          }
          await controllerRef.current.switchProject('open',path);
        }
      }catch(e){if(live)controllerRef.current.setError(api.reason(e));}
    }
    async function openDubbingLaunch(){
      try {
        const path=await api.launchDubbingRequest();
        if(!path||!live)return;
        if(restrictions.current.chatActive||restrictions.current.recording||restrictions.current.subtitles||controllerRef.current.task){
          controllerRef.current.setError('render_busy');return;
        }
        if(await controllerRef.current.openDubbing(path) && live) {
          setInspector('voices');
          setInitialBrief('');
        }
      } catch(e) { if(live)controllerRef.current.setError(api.reason(e)); }
    }
    let unlisten:(()=>void)|undefined;
    let unlistenDubbing:(()=>void)|undefined;
    void api.onOpenProject(()=>{void openLaunch();}).then(fn=>{if(live)unlisten=fn;else fn();}).catch(()=>{});
    void api.onOpenDubbing(()=>{void openDubbingLaunch();}).then(fn=>{if(live)unlistenDubbing=fn;else fn();}).catch(()=>{});
    void openLaunch();
    void openDubbingLaunch();
    return()=>{live=false;unlisten?.();unlistenDubbing?.();};
  },[]);
  useEffect(()=>{
    if(!snapshot||!controller.document){setAnalysis(null);return;}
    if(!controller.dirty){setAnalysis(snapshot.analysis);return;}
    let current=true;
    setAnalysis(null);
    const timer=setTimeout(()=>void api.analyze(controller.document!).then(value=>{if(current)setAnalysis(value);}).catch(()=>{if(current)setAnalysis(null);}),180);
    return()=>{current=false;clearTimeout(timer);};
  },[controller.document,snapshot?.project.version,controller.dirty]);
  useLayoutEffect(()=>{
    player.stop();setSelection(null);setNavigation(null);setSubtitles(false);
    if(api.desktop)void getCurrentWindow().setTitle(snapshot?.project.title? snapshot.project.title+' — Vox':'Vox').catch(()=>{});
  },[documentId]);
  useEffect(()=>{
    if(!api.desktop)return;
    let disposed=false;let clean:(()=>void)|undefined;
    void getCurrentWindow().onCloseRequested(event=>{
      if(closePending.current)return;
      event.preventDefault();
      const state=controllerRef.current;
      if(state.task||restrictions.current.chatActive||restrictions.current.recording||restrictions.current.subtitles){
        state.setError('close_pending_work');return;
      }
      void (async()=>{
        if(state.snapshot&&!await state.saveNow())return;
        closePending.current=true;
        await getCurrentWindow().destroy();
      })().catch(e=>{closePending.current=false;state.setError(api.reason(e));});
    }).then(fn=>{if(disposed)fn();else clean=fn;}).catch(()=>{});
    return()=>{disposed=true;clean?.();};
  },[]);
  function focusChat(){
    if(recording)return;
    setInspector('chat');setFocusNonce(old=>old+1);
  }
  function navigate(line:number){controller.setWorkspace('script');setNavigation({line,nonce:Date.now()});}
  async function openProject(path?:string){
    if(lock)return;
    try{const chosen=path??await api.chooseProject();if(chosen){
      setInitialBrief('');if(await controller.switchProject('open',chosen))focusChat();
    }}catch(e){controller.setError(api.reason(e));}
  }
  async function openDubbing(){
    if(lock)return;
    try {
      const [file]=await api.chooseFiles(['json']);
      if(file&&await controller.openDubbing(file)){setInitialBrief('');setInspector('voices');}
    } catch(e){controller.setError(api.reason(e));}
  }
  function startCreate(mode:'chat'|'script'){if(lock)return;setName('');setBrief('');setCreate(mode);}
  async function createProject(){
    if(!create||controller.task||!name.trim())return;
    try{
      const path=await api.chooseNewProject(name);if(!path)return;
      if(await controller.switchProject('create',path,name)){
        setInitialBrief(create==='chat'?brief:'');setInspector(create==='chat'?'chat':'voices');setCreate(null);
        if(create==='chat')setFocusNonce(old=>old+1);
      }
    }catch(e){controller.setError(api.reason(e));}
  }
  useEffect(()=>{
    const shortcuts=(event:KeyboardEvent)=>{
      if(!(event.metaKey||event.ctrlKey)||event.isComposing)return;
      const key=event.key.toLowerCase();
      if(key==='s'){event.preventDefault();if(!subtitles)void controller.saveNow();}
      if(key==='k'){event.preventDefault();if(!subtitles)focusChat();}
      if(key==='o'){event.preventDefault();if(!lock)void openProject();}
      if(key==='n'){event.preventDefault();if(!lock)startCreate('chat');}
    };
    window.addEventListener('keydown',shortcuts);return()=>window.removeEventListener('keydown',shortcuts);
  },[controller,subtitles,chatActive,recording,lock,selection]);
  return <LocaleContext.Provider value={locale}>
    <div className="app-shell">
      <header ref={titlebar.header} className="app-bar" style={titlebar.style} data-tauri-drag-region>
        <div className="brand-area" data-tauri-drag-region>
          {snapshot&&<IconButton label="Back to projects" disabled={lock} onClick={()=>void controller.closeProject()}><ArrowLeft size={17}/></IconButton>}
          <img src={brand} width={25} height={25} alt="" draggable={false}/><strong>Vox</strong>
          {snapshot&&<><span className="toolbar-separator"/><span className="project-title" title={controller.root?.project.title}>{controller.root?.project.title}
            {controller.active?.chapterId&&' / '+snapshot.project.title}</span></>}
        </div>
        <div className="header-actions">
          {snapshot&&<span className={'save-indicator '+(controller.dirty?'dirty':'')}>{controller.saving?<Loader2 size={12} className="spin"/>:!controller.dirty?<Check size={12}/>:null}
            {tr(controller.saving?'Saving…':controller.dirty?'Unsaved changes':'Saved')}</span>}
          <IconButton label="New project" disabled={lock} onClick={()=>startCreate('chat')}><Plus size={18}/></IconButton>
          <IconButton label="Open project" disabled={lock} onClick={()=>void openProject()}><FolderOpen size={18}/></IconButton>
          <IconButton label="Save" disabled={!snapshot||!controller.dirty||!!controller.task} onClick={()=>void controller.saveNow()}><Save size={17}/></IconButton>
          <IconButton label="Settings" onClick={()=>setSettings(true)}><Settings2 size={17}/></IconButton>
        </div>
      </header>
      {!snapshot?<Welcome controller={controller} onCreate={chat=>startCreate(chat?'chat':'script')} onOpen={()=>void openProject()} onRecent={path=>void openProject(path)} onDubbing={()=>void openDubbing()}/>:
        <div className="workbench">
          <ProjectNavigator controller={controller} onLine={navigate} onFocusChat={focusChat} switchLocked={chatActive||recording||subtitles}/>
          <main className="editor-column" key={documentId}>
            {snapshot.project.dubbing&&<DubbingPanel key={documentId} controller={controller} player={player} locked={lock} onConversation={focusChat}/>}
            <ScriptWorkspace controller={controller} analysis={analysis} player={player} prefs={prefs.editor}
              onSelect={setSelection} navigation={navigation} onNavigate={navigate}/>
            <AudioDeck controller={controller} player={player} onSubtitles={()=>setSubtitles(true)}/>
          </main>
          <aside className="studio-dock">
            <div className="inspector-tabs">
              <button aria-selected={inspector==='chat'} className={inspector==='chat'?'active':''} disabled={recording} onClick={focusChat}><MessageCircle size={16}/>{tr('Conversation')}{chatActive&&<span className="activity-dot"/>}</button>
              <button aria-selected={inspector==='voices'} className={inspector==='voices'?'active':''} disabled={recording} onClick={()=>setInspector('voices')}><Waves size={16}/>{tr('Voices')}</button>
              <button aria-selected={inspector==='materials'} className={inspector==='materials'?'active':''} onClick={()=>setInspector('materials')}><FileAudio size={16}/>{tr('Materials')}</button>
            </div>
            <div className={'dock-page '+(inspector==='chat'?'shown':'')} style={{display:inspector==='chat'?undefined:'none'}}>
              <ConversationPanel key={documentId} controller={controller} selection={selection} focusNonce={focusNonce}
                initialBrief={controller.active?.chapterId?undefined:initialBrief} onActive={setChatActive} onVoices={()=>setInspector('voices')} assistant={assistant} active={inspector==='chat'} capabilities={caps}/>
            </div>
            <div className="dock-page" style={{display:inspector==='voices'?undefined:'none'}}>
              <VoicePanel key={documentId} controller={controller} analysis={analysis} capabilities={caps} player={player}
                onMaterials={()=>setInspector('materials')} onLine={navigate}/>
            </div>
            <div className="dock-page" style={{display:inspector==='materials'?undefined:'none'}}>
              <MaterialsPanel key={documentId} controller={controller} capabilities={caps} player={player} onRecording={setRecording}/>
            </div>
          </aside>
        </div>}
      {controller.error&&<div className="error-banner" role="alert">
        <CircleAlert size={16}/><span>{errorLabel(controller.error,locale)}</span><span className="spacer"/>
        {controller.canRefresh&&<Button label="Reload project" onClick={()=>{if(!controller.dirty||window.confirm(tr('Reload and discard the local edits?')))void controller.refresh(true);}}><RotateCcw size={14}/></Button>}
        <IconButton label="Dismiss error" onClick={()=>controller.setError('')}><X size={14}/></IconButton>
      </div>}
      <footer className="app-status">
        <button className="runtime-status" title={tr('Local · Vox authorization')} onClick={()=>{setRuntime('checking');void api.probeRuntime().then(v=>setRuntime(v.ready?'ready':'unavailable')).catch(()=>setRuntime('unavailable'));}}>
          <span className={'connection-dot '+(runtime==='ready'?'ready':'')}/>{tr(runtime==='checking'?'Checking Runtime…':runtime==='ready'?'Infer Runtime ready':'Infer Runtime unavailable')}
        </button>
        <span className="spacer"/>
        {controller.notice==='exported'&&<span><ArrowDownToLine size={12}/> {tr('Exported')}</span>}
        {!!controller.notice&&controller.notice!=='exported'&&<span>{errorLabel(controller.notice,locale)}</span>}
        {controller.task?.cancellable&&<span>{tr(controller.task.stopping?'Stopping after current request…':'Generating…')}
          {!!controller.progress.total&&(' '+(controller.progress.completed??0)+'/'+controller.progress.total)}</span>}
        {chatActive&&<span>{tr('Thinking…')}</span>}{recording&&<span><Mic size={13}/>{tr('Record sample')}</span>}
        <span className="status-label">v{version}</span>
      </footer>
      {settings&&<Settings value={prefs} onChange={updatePreferences} onClose={()=>setSettings(false)} assistant={assistant} chatActive={chatActive}/>}
      {create&&<Modal title="New project" onClose={()=>setCreate(null)} busy={!!controller.task} footer={<>
        <Button label="Cancel" onClick={()=>setCreate(null)}/><Button label="Create" primary disabled={!name.trim()||!!controller.task} onClick={()=>void createProject()}/>
      </>}>
        <Field label="Project name"><input autoFocus value={name} onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&create==='script')void createProject();}}/></Field>
        {create==='chat'&&<Field label="Describe what you want to make…"><textarea value={brief} rows={4} onChange={e=>setBrief(e.target.value)}/></Field>}
      </Modal>}
      {subtitles&&snapshot&&<SubtitleDialog key={documentId+':'+controller.selectedAudio} controller={controller}
        player={player} onClose={()=>setSubtitles(false)} languages={caps?.languages??['English','Chinese']}/>}
    </div>
  </LocaleContext.Provider>;
}
export default function App(){return <Workbench/>;}
