import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './api';
import { allTakes, chapterSettingsMatch, sameDocument, type Document, type Manifest, type Snapshot, type PreparedAction, type Playback, type Segment } from './types';

export interface Recent { path: string; title: string }
export type Workspace = 'script' | 'read' | 'segments';
interface Active { root: Snapshot; current: Snapshot; document: Document; chapterId: string | null }
interface Task { kind: string; cancellable: boolean; stopping: boolean }
type Run = (state: Active, request: typeof api.request) => Promise<void>;

function isSnapshot(reply: unknown): reply is Snapshot {
  return !!reply && typeof reply === 'object' && 'project' in reply && 'path' in reply;
}
const EMPTY_PROGRESS = { completed: 0, total: 0 };

export function useProject() {
  const [active, setActive] = useState<Active | null>(null);
  const activeRef = useRef<Active | null>(null);
  const [task, setTask] = useState<Task | null>(null);
  const running = useRef<Task | null>(null);
  const [progress, setProgress] = useState<api.Progress>(EMPTY_PROGRESS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [recents, setRecents] = useState<Recent[]>(() => api.readLocal('recents', []));
  const [selectedAudio, setSelectedAudio] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>('script');
  const [canRefresh, setCanRefresh] = useState(false);
  const cancelPending = useRef(false);
  const generationDispatched = useRef(false);
  const savingPromise = useRef<Promise<Snapshot> | null>(null);

  const publish = useCallback((value: Active | null) => {
    activeRef.current = value;
    setActive(value);
  }, []);
  const selectAudio = useCallback((id: string | null) => {
    selectedRef.current = id;
    setSelectedAudio(id);
  }, []);
  const updateSnapshot = useCallback((snapshot: Snapshot, replaceDraft = true) => {
    const state = activeRef.current;
    if (!state || snapshot.path !== state.current.path || snapshot.project.id !== state.current.project.id) {
      throw new Error('stale_project');
    }
    const root = state.chapterId ? {
      ...state.root,
      ...(snapshot.parent_project?{project:snapshot.parent_project,chapters:snapshot.chapters}:{}),
      // The child has its own immutable store. Update the corresponding summary
      // when a child mutation comes back, until the next collection refresh.
      chapters:(snapshot.parent_project?snapshot.chapters:state.root.chapters).map(chapter=>chapter.id===state.chapterId?{
        ...chapter, candidate_ids:snapshot.project.candidates.map(take=>take.id), audio_id:snapshot.project.audio_head,
        total_segments:snapshot.segment_plan.segments.length,
        completed_segments:snapshot.segment_plan.segments.filter(segment=>!!segment.accepted_id).length,
        shared_settings_current:chapterSettingsMatch(snapshot.parent_project?.draft??state.root.project.draft,snapshot.project.draft),
      }:chapter),
    } : snapshot;
    const document = replaceDraft ? snapshot.project.draft : state.document;
    publish({ ...state, root, current: snapshot, document });
    const takes = allTakes(snapshot.project);
    if (!takes.some(take => take.id === selectedRef.current)) {
      selectAudio(snapshot.project.audio_head ?? takes[0]?.id ?? null);
    }
    return snapshot;
  }, [publish, selectAudio]);
  const setRoot = useCallback((snapshot: Snapshot) => {
    publish({root:snapshot,current:snapshot,document:snapshot.project.draft,chapterId:null});
    selectAudio(snapshot.project.audio_head ?? allTakes(snapshot.project)[0]?.id ?? null);
    setWorkspace('script');
    setRecents(previous => {
      const next = [{path:snapshot.path,title:snapshot.project.title}, ...previous.filter(item=>item.path!==snapshot.path)].slice(0,12);
      api.writeLocal('recents', next);
      return next;
    });
  }, [publish, selectAudio]);
  const updateDocument = useCallback((fn: (previous: Document) => Document) => {
    const state=activeRef.current;
    if (!state || running.current) return;
    const document=fn(state.document);
    if (!sameDocument(document,state.document)) publish({...state,document});
  }, [publish]);

  const flush = useCallback(async (): Promise<Snapshot> => {
    if (savingPromise.current) {
      await savingPromise.current;
      return flush();
    }
    const state=activeRef.current;
    if (!state) throw new Error('project_missing');
    if (sameDocument(state.document,state.current.project.draft)) return state.current;
    const capture=state.document;
    setSaving(true);
    const save=async () => {
      const reply=await api.request('save',{path:state.current.path,version:state.current.project.version,document:capture});
      const latest=activeRef.current;
      if (!latest || latest.current.path!==state.current.path || latest.current.project.id!==state.current.project.id) {
        throw new Error('stale_project');
      }
      return updateSnapshot(reply,sameDocument(latest.document,capture));
    };
    const pending=save();
    savingPromise.current=pending;
    try { return await pending; }
    catch (error) {
      setCanRefresh(true);
      throw error;
    } finally {
      if (savingPromise.current===pending) savingPromise.current=null;
      setSaving(false);
    }
  }, [updateSnapshot]);

  const dirty=!!active && !sameDocument(active.document,active.current.project.draft);
  useEffect(()=>{
    if (!dirty || task || canRefresh) return;
    const timer=setTimeout(()=>{void flush().catch(e=>setError(api.reason(e)));},600);
    return ()=>clearTimeout(timer);
  },[active?.document,dirty,task,canRefresh,flush]);
  useEffect(()=>{
    let disposed=false;
    let cleanup:(()=>void)|undefined;
    void api.onProgress(value=>{
      if (!disposed && running.current?.cancellable && generationDispatched.current) setProgress(value);
    }).then(fn=>{if(disposed)fn();else cleanup=fn;}).catch(()=>{});
    return ()=>{disposed=true;cleanup?.();};
  },[]);

  const saveNow = useCallback(async () => {
    if (running.current) return false;
    try { await flush();setError('');setCanRefresh(false);return true; }
    catch(e){setError(api.reason(e));return false;}
  }, [flush]);
  const refresh = useCallback(async(discard=false)=>{
    if (!activeRef.current || running.current || savingPromise.current) return;
    const state=activeRef.current;
    if (!discard && !sameDocument(state.document,state.current.project.draft)) return;
    try {
      const reply=await api.request('open',{path:state.current.path});
      updateSnapshot(reply);setCanRefresh(false);setError('');
    } catch(e){setError(api.reason(e));}
  },[updateSnapshot]);
  const doTask = useCallback(async (kind:string, cancellable:boolean, run:Run, options:{flush?:boolean; refreshAfterError?:boolean}={}) => {
    if (running.current || !activeRef.current) return false;
    const currentTask={kind,cancellable,stopping:false};
    running.current=currentTask;setTask(currentTask);setProgress(EMPTY_PROGRESS);
    cancelPending.current=false;generationDispatched.current=false;setError('');setNotice('');
    let prepared=false;
    try {
      if (options.flush!==false) await flush();
      prepared=true;
      if (cancelPending.current) throw new Error('speech_cancelled');
      const state=activeRef.current;
      if (!state) throw new Error('project_missing');
      await run(state,api.request);
      return true;
    } catch(e) {
      const code=api.reason(e);setError(code);
      // Rendering failures can have advanced the journal. Reload only when
      // local edits were saved and the action actually reached this stage.
      if (prepared && options.refreshAfterError && activeRef.current) {
        try {
          const latest=await api.request('status',{path:activeRef.current.current.path});
          updateSnapshot(latest);setCanRefresh(false);
        } catch { setCanRefresh(true); }
      } else if (code==='stale_project' || code==='worker_disconnected') setCanRefresh(true);
      return false;
    } finally {
      running.current=null;setTask(null);cancelPending.current=false;generationDispatched.current=false;
    }
  },[flush,updateSnapshot]);
  const switchProject = useCallback(async (action: 'create'|'open'|'open_dubbing', path:string,title?:string,requestFile?:string) => {
    if (running.current) return false;
    if (activeRef.current && !await saveNow()) return false;
    const marker={kind:action,cancellable:false,stopping:false};
    running.current=marker;setTask(marker);setError('');
    try {
      const reply=await api.request(action,{path,title,request_file:requestFile});
      setRoot(reply);setCanRefresh(false);return true;
    } catch(e){setError(api.reason(e));return false;}
    finally {running.current=null;setTask(null);}
  },[saveNow,setRoot]);
  const openDubbing = useCallback(async(requestFile:string)=>{
    if(running.current)return false;
    try {
      const [path, request_file]=await api.claimDubbingRequest(requestFile);
      return await switchProject('open_dubbing',path,undefined,request_file);
    } catch(e) {
      setError(api.reason(e));return false;
    }
  },[switchProject]);
  const closeProject=useCallback(async()=>{
    if (running.current || !await saveNow()) return false;
    publish(null);selectAudio(null);return true;
  },[publish,saveNow,selectAudio]);
  const cancel=useCallback(async()=>{
    const marker=running.current;
    if (!marker?.cancellable || marker.stopping) return;
    cancelPending.current=true;
    running.current={...marker,stopping:true};setTask(running.current);
    if (generationDispatched.current) {
      try { await api.request('cancel'); }
      catch(e){setError(api.reason(e));}
    }
  },[]);
  const mutate=useCallback(async(action:string,fields:Record<string,unknown>={})=>{
    return doTask(action,false,async(state)=>{
      if(action==='accept'&&state.chapterId){
        const parent=await api.request('chapter_list',{path:state.root.path});
        const reply=await api.request('chapter_accept',{path:parent.path,version:parent.project.version,chapter_id:state.chapterId,...fields});
        updateSnapshot(reply);return;
      }
      const snapshot=await api.request(action,{path:state.current.path,version:state.current.project.version,...fields});
      updateSnapshot(snapshot);
    });
  },[doTask,updateSnapshot]);
  const currentCall=useCallback(async <T,>(action:string, fields:Record<string,unknown>={})=>{
    const state=activeRef.current;
    if (!state) throw new Error('project_missing');
    return api.request<T>(action,{path:state.current.path,version:state.current.project.version,...fields});
  },[]);
  const render=useCallback(async(action:'render'|'render_segment'|'assemble_segments',fields:Record<string,unknown>={})=>{
    return doTask(action,action!=='assemble_segments',async(state)=>{
      let snapshot=state.current;
      if (!snapshot.analysis.ready || !snapshot.segment_plan.ready) throw new Error('script_not_ready');
      if (!snapshot.segment_plan.adopted) {
        snapshot=updateSnapshot(await api.request('adopt',{path:snapshot.path,version:snapshot.project.version}));
      }
      if (cancelPending.current) throw new Error('speech_cancelled');
      if (action==='render_segment' && !snapshot.segment_plan.segments.some(segment=>segment.key===fields.segment_key)) {
        throw new Error('stale_segment');
      }
      if (action==='assemble_segments' && !snapshot.segment_plan.can_assemble) throw new Error('segments_not_accepted');
      generationDispatched.current=action!=='assemble_segments';
      snapshot=updateSnapshot(await api.request(action,{path:snapshot.path,version:snapshot.project.version,...fields}));
      if (action!=='render_segment') selectAudio(snapshot.project.candidates.at(-1)?.id??null);
    },{refreshAfterError:true});
  },[doTask,selectAudio,updateSnapshot]);
  const chooseSegment=useCallback(async(id:string)=>{
    return doTask('accept_segment',false,async(state)=>{
      let snapshot=state.current;
      if (!snapshot.segment_plan.adopted) {
        if (!snapshot.analysis.ready) throw new Error('script_not_ready');
        snapshot=updateSnapshot(await api.request('adopt',{path:snapshot.path,version:snapshot.project.version}));
      }
      updateSnapshot(await api.request('accept_segment',{path:snapshot.path,version:snapshot.project.version,segment_id:id}));
    },{refreshAfterError:true});
  },[doTask,updateSnapshot]);
  const generateMaterial=useCallback(async(action:string,fields:Record<string,unknown>,onResult?:(snapshot:Snapshot&Record<string,unknown>)=>void)=>{
    return doTask(action,true,async(state)=>{
      generationDispatched.current=true;
      const result=await api.request<Snapshot&Record<string,unknown>>(action,{path:state.current.path,version:state.current.project.version,...fields});
      updateSnapshot(result);
      onResult?.(result);
      const batch=(result.voice_design_batch??result.sound_batch??result.subtitle_outcome) as {state?:string;error?:string}|undefined;
      if (batch && batch.state && batch.state!=='completed') setNotice(batch.error??batch.state);
    },{refreshAfterError:true});
  },[doTask,updateSnapshot]);
  const runPreview=useCallback(async(action:string,fields:Record<string,unknown>,play:(p:Playback)=>void)=>{
    return doTask(action,true,async(state)=>{
      generationDispatched.current=true;
      const result=await api.request<Playback>(action,{path:state.current.path,version:state.current.project.version,...fields});
      if (!cancelPending.current) play(result);
    });
  },[doTask]);
  const selectChapter=useCallback(async(id:string|null)=>{
    return doTask('chapter_open',false,async(state)=>{
      const root=await api.request('chapter_list',{path:state.root.path});
      const snapshot=id ? await api.request('chapter_open',{path:root.path,chapter_id:id}) : root;
      publish({root,current:snapshot,chapterId:id,document:snapshot.project.draft});
      selectAudio(snapshot.project.audio_head??allTakes(snapshot.project)[0]?.id??null);
      setWorkspace('script');
    });
  },[doTask,publish,selectAudio]);
  const collectionAction=useCallback(async(action:string,fields:Record<string,unknown>={},cancellable=false)=>{
    return doTask(action,cancellable,async(state)=>{
      const root=await api.request('chapter_list',{path:state.root.path});
      if (cancelPending.current) throw new Error('speech_cancelled');
      generationDispatched.current=cancellable;
      const response=await api.request<unknown>(action,{path:root.path,version:root.project.version,...fields});
      const nextRoot=await api.request('chapter_list',{path:root.path});
      const stillSelected=state.chapterId && nextRoot.chapters.some(c=>c.id===state.chapterId&&!c.archived) ? state.chapterId:null;
      const current=stillSelected?await api.request('chapter_open',{path:root.path,chapter_id:stillSelected}):nextRoot;
      publish({root:nextRoot,current,chapterId:stillSelected,document:current.project.draft});
      selectAudio(current.project.audio_head??allTakes(current.project)[0]?.id??null);
      const outcome=(response as Record<string,unknown>)?.chapter_batch as {status?:string;error?:string}|undefined;
      if (outcome?.status && outcome.status!=='completed') setNotice(outcome.error??outcome.status);
    },{refreshAfterError:true});
  },[doTask,publish,selectAudio]);
  const echoAction=useCallback(async(action:'begin_echo'|'review_echo',fields:Record<string,unknown>,onResult:(reply:Snapshot&{source_file?:string;handoff_file?:string})=>void|Promise<void>)=>{
    return doTask(action,false,async state=>{
      const parent=state.chapterId?await api.request('chapter_list',{path:state.root.path}):null;
      const reply=await api.request<Snapshot&{source_file?:string;handoff_file?:string}>(state.chapterId?'chapter_'+action:action,{
        path:parent?.path??state.current.path,version:parent?.project.version??state.current.project.version,chapter_id:state.chapterId??undefined,...fields,
      });
      updateSnapshot(reply);await onResult(reply);
    },{refreshAfterError:true});
  },[doTask,updateSnapshot]);
  const exportTake=useCallback(async(id:string,format:'wav'|'srt'|'vtt')=>{
    const state=activeRef.current;
    if (!state || running.current) return false;
    const destination=await api.chooseExport(state.current.project.title,format);
    if (!destination) return false;
    return doTask('export',false,async(state)=>{
      await api.request(format==='wav'?'export':'export_subtitles',{path:state.current.path,audio_id:id,destination,format});
      setNotice('exported');
    });
  },[doTask]);
  const executeAction=useCallback(async(action:PreparedAction)=>{
    if (action.kind==='export') return exportTake(action.audio_id,action.format);
    if (action.kind==='render_segment') return render('render_segment',{segment_key:action.segment_key});
    return render(action.kind==='assemble'?'assemble_segments':'render');
  },[exportTake,render]);
  const restore=useCallback((revision:string)=>mutate('restore_source',{source_id:revision}),[mutate]);
  const syncAfterProposal=useCallback(async()=>{
    const state=activeRef.current;
    if (!state) throw new Error('project_missing');
    const snapshot=await api.request('status',{path:state.current.path});
    updateSnapshot(snapshot);return snapshot;
  },[updateSnapshot]);

  return {
    active, snapshot:active?.current??null, root:active?.root??null, document:active?.document??null,
    task, progress, saving, dirty, error, setError, notice, setNotice, canRefresh, refresh,
    recents, selectedAudio, selectAudio, workspace,setWorkspace, updateDocument, flush, saveNow, doTask,
    switchProject,openDubbing,closeProject,cancel,mutate,currentCall,render,chooseSegment,generateMaterial,runPreview,
    selectChapter,collectionAction,echoAction,exportTake,executeAction,restore,syncAfterProposal,
    currentTake:active&&allTakes(active.current.project).find(take=>take.id===selectedAudio) || null,
    // Used for subtitle mutations whose response includes both a new snapshot
    // and the exact newly created candidate identity.
    applyResult: (response:unknown) => {if(isSnapshot(response))updateSnapshot(response);},
  };
}
export type ProjectController = ReturnType<typeof useProject>;
export function currentSource(project:Manifest) {return project.sources.find(source=>source.id===project.source_head);}
export function canAcceptTake(project:Manifest,takeId:string,document:Document) {
  const source=currentSource(project);
  return !!source && sameDocument(source.document,document) &&
    project.candidates.some(take=>take.id===takeId&&take.source_revision===source.id);
}
export const canSelectSegment=(segment:Segment,id:string)=>segment.candidates.some(candidate=>candidate.id===id);
