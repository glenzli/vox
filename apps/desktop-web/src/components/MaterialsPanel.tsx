import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, AudioLines, Check, ExternalLink, Headphones, Mic, Play, Plus, Square, Trash2, Upload, Users, WandSparkles } from 'lucide-react';
import { Button, Field, IconButton, Modal } from './Controls';
import type { ProjectController } from '../studio/useProject';
import type { Player } from '../studio/usePlayback';
import type { Capabilities, Playback } from '../studio/types';
import { clock, duration } from '../studio/types';
import { languageLabel, useT } from '../studio/i18n';
import * as api from '../studio/api';

type Tab='voices'|'design'|'sounds';
function materialName(path:string){return path.split(/[\\/]/).at(-1)?.replace(/\.wav$/i,'')??'';}

export function MaterialsPanel({controller,player,capabilities,onRecording}:{
  controller:ProjectController;player:Player;capabilities:Capabilities|null;onRecording:(active:boolean)=>void;
}){
  const t=useT();const project=controller.snapshot!.project;const busy=!!controller.task;
  const [tab,setTab]=useState<Tab>('voices');
  const [referenceOpen,setReferenceOpen]=useState(false);
  const [file,setFile]=useState('');
  const [name,setName]=useState('');
  const [transcript,setTranscript]=useState('');
  const [consent,setConsent]=useState(false);
  const [recorded,setRecorded]=useState(false);
  const [recording,setRecording]=useState(false);
  const capture=useRef<{stream:MediaStream;recorder:MediaRecorder;chunks:Blob[];timer:ReturnType<typeof setTimeout>}|null>(null);
  const [description,setDescription]=useState('');
  const [sample,setSample]=useState('');
  const [language,setLanguage]=useState('English');
  const [variations,setVariations]=useState(1);
  const [soundName,setSoundName]=useState('');
  const [prompt,setPrompt]=useState('');
  const [category,setCategory]=useState<'sfx'|'ambience'|'short_music'>('sfx');
  const [seconds,setSeconds]=useState(4);
  const [seed,setSeed]=useState(42);
  const [builtin,setBuiltin]=useState(capabilities?.builtin_sounds[0]??'soft_chime');
  const [designName,setDesignName]=useState('');
  const [designId,setDesignId]=useState<string|null>(null);
  const [captureDuration,setCaptureDuration]=useState(0);
  const [recordPreview,setRecordPreview]=useState<Playback|null>(null);
  const [captureError,setCaptureError]=useState('');
  const recordFence=useRef(0);
  function clearCapture(){
    recordFence.current++;
    const current=capture.current;capture.current=null;
    if(current){clearTimeout(current.timer);current.recorder.onstop=null;if(current.recorder.state!=='inactive')current.recorder.stop();current.stream.getTracks().forEach(track=>track.stop());}
    setRecording(false);onRecording(false);
  }
  useEffect(()=>()=>clearCapture(),[]);
  async function startRecording(){
    if(recording||busy)return;
    const fence=++recordFence.current;setRecording(true);onRecording(true);setCaptureError('');
    let stream:MediaStream|undefined;
    try{
      // No microphone permission is requested during startup, only here.
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(recordFence.current!==fence){stream.getTracks().forEach(track=>track.stop());return;}
      const recorder=new MediaRecorder(stream);
      const chunks:Blob[]=[];
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      recorder.onerror=()=>{setCaptureError('audio_unavailable');clearCapture();};
      recorder.onstop=async()=>{
        const current=capture.current;capture.current=null;
        if(current)clearTimeout(current.timer);
        stream?.getTracks().forEach(track=>track.stop());
        if(recordFence.current!==fence)return;
        try{
          const context=new AudioContext();
          try{
            const buffer=await context.decodeAudioData(await new Blob(chunks,{type:recorder.mimeType}).arrayBuffer());
            if(buffer.duration<0.5||buffer.duration>120)throw new Error('reference_duration');
            // Produce bounded PCM16 mono locally; the core import validates the
            // WAV and owns its consent receipt. Nothing leaves this device.
            const channel=buffer.getChannelData(0);
            const wav=new Uint8Array(44+channel.length*2);const view=new DataView(wav.buffer);
            const symbol=(offset:number,value:string)=>[...value].forEach((char,i)=>wav[offset+i]=char.charCodeAt(0));
            symbol(0,'RIFF');view.setUint32(4,wav.length-8,true);symbol(8,'WAVE');symbol(12,'fmt ');
            view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,buffer.sampleRate,true);
            view.setUint32(28,buffer.sampleRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);symbol(36,'data');view.setUint32(40,channel.length*2,true);
            for(let i=0;i<channel.length;i++){const sample=Math.max(-1,Math.min(1,channel[i]));view.setInt16(44+i*2,Math.round(sample<0?sample*32768:sample*32767),true);}
            if(recordFence.current!==fence)return;
            const result=await api.stageRecording(wav);
            if(recordFence.current===fence){if(recorded&&file)void api.releaseRecording(file).catch(()=>{});setRecordPreview(result);setFile(result.file);setRecorded(true);setCaptureDuration(buffer.duration);setName(old=>old||'Reference');}
            else void api.releaseRecording(result.file).catch(()=>{});
          }finally{await context.close();}
        }catch(e){setCaptureError(api.reason(e));}
        finally{if(recordFence.current===fence){setRecording(false);onRecording(false);}}
      };
      capture.current={stream,recorder,chunks,timer:setTimeout(()=>{if(recorder.state!=='inactive')recorder.stop();},110_000)};
      recorder.start(1000);
    }catch(e){stream?.getTracks().forEach(track=>track.stop());setCaptureError(api.reason(e));clearCapture();}
  }
  function resetReference(){
    if(recorded&&file){player.stop();void api.releaseRecording(file).catch(()=>{});}
    clearCapture();setFile('');setTranscript('');setConsent(false);setRecorded(false);setName('');setCaptureDuration(0);setCaptureError('');setRecordPreview(null);
  }
  async function chooseReference(){
    const [path]=await api.chooseFiles(['wav']);if(path){if(recorded&&file){player.stop();void api.releaseRecording(file).catch(()=>{});}setRecordPreview(null);setFile(path);setName(materialName(path));setRecorded(false);}
  }
  const audition=(kind:string,id:string)=>void player.play('material-'+id,()=>controller.currentCall<Playback>('material_file',{kind,id}));
  const editInEcho=(kind:string,id:string)=>void controller.doTask('material_echo',false,async state=>{
    const result=await api.request<{file:string}>('material_echo',{path:state.current.path,kind,id});await api.launchEcho(result.file);
  });
  async function exportMaterial(kind:string,id:string,label:string){
    const destination=await api.chooseExport(label,'wav');
    if(destination)await controller.doTask('export_material',false,async state=>{
      await api.request('export_material',{path:state.current.path,kind,id,destination});controller.setNotice('exported');
    });
  }
  const bindDefault=(id:string)=>void controller.mutate('bind_reference',{id,role:''});
  return <div className="materials">
    <div className="material-tabs">
      <button className={tab==='voices'?'active':''} onClick={()=>setTab('voices')} disabled={recording}><Users size={15}/>{t('Reference voices')}</button>
      <button className={tab==='design'?'active':''} onClick={()=>setTab('design')} disabled={recording}><WandSparkles size={15}/>{t('Voice design')}</button>
      <button className={tab==='sounds'?'active':''} onClick={()=>setTab('sounds')} disabled={recording}><Headphones size={15}/>{t('Sound library')}</button>
    </div>
    <div className="inspector-scroll">
      {tab==='voices'&&<>
        <Button label="Import reference" primary onClick={()=>{resetReference();setReferenceOpen(true);}} disabled={busy}><Plus size={15}/></Button>
        <div className="materials-list">
          {!(project.voice_library??[]).length&&<p className="empty">{t('No materials yet')}</p>}
          {project.voice_library?.map(item=><article className="material-card" key={item.id}>
            <div className="material-heading"><Mic size={16}/><strong>{item.name}</strong></div>
            <small>{item.origin==='designed'?t('Synthetic reference'):t('Voice reference')} · {clock(duration(item.contract),true)}</small>
            <div className="material-actions">
              <IconButton label="Play" onClick={()=>audition('voice',item.id)} disabled={busy}><Play size={15}/></IconButton>
              <IconButton label="Export WAV" onClick={()=>void exportMaterial('voice',item.id,item.name).catch(e=>controller.setError(api.reason(e)))} disabled={busy}><ArrowDownToLine size={15}/></IconButton>
              <IconButton label="Edit in Echo" onClick={()=>editInEcho('voice',item.id)} disabled={busy}><ExternalLink size={15}/></IconButton>
              <span className="spacer"/>
              <Button label="Default voice" onClick={()=>bindDefault(item.id)} disabled={busy||controller.document?.reference_voice?.source_revision_id===item.id}><Check size={14}/></Button>
            </div>
          </article>)}
        </div>
      </>}
      {tab==='design'&&<>
        <Field label="Describe a voice"><textarea value={description} rows={3} disabled={busy} onChange={e=>setDescription(e.target.value)}/></Field>
        <Field label="Sample text"><textarea value={sample} rows={3} disabled={busy} onChange={e=>setSample(e.target.value)}/></Field>
        <div className="field-grid"><Field label="Speech language"><select disabled={busy} value={language} onChange={e=>setLanguage(e.target.value)}>
          {capabilities?.languages.filter(v=>v!=='auto').map(v=><option key={v} value={v}>{t(languageLabel(v))}</option>)}
        </select></Field><Field label="Variations"><select disabled={busy} value={variations} onChange={e=>setVariations(Number(e.target.value))}>{[1,2,3,4].map(v=><option key={v}>{v}</option>)}</select></Field></div>
        <Button label="Generate samples" primary disabled={busy||!description.trim()||!sample.trim()} onClick={()=>void controller.generateMaterial('generate_voice_design_batch',{spec:{description,text:sample,language},variations})}><WandSparkles size={14}/></Button>
        <div className="materials-list">{project.voice_design_candidates?.filter(item=>!item.accepted_reference).map((item,index)=><article className="material-card" key={item.id}>
          <div className="material-heading"><AudioLines size={17}/><strong>{t('Candidate')} {index+1}</strong><small>{clock(duration(item.contract))}</small></div>
          <p>{item.generation.spec.description}</p>
          <div className="material-actions">
            <IconButton label="Play" disabled={busy} onClick={()=>audition('voice_design',item.id)}><Play size={15}/></IconButton>
            <IconButton label="Export WAV" disabled={busy} onClick={()=>void exportMaterial('voice_design',item.id,'Voice-'+(index+1))}><ArrowDownToLine size={15}/></IconButton>
            <IconButton label="Edit in Echo" onClick={()=>editInEcho('voice_design',item.id)} disabled={busy}><ExternalLink size={15}/></IconButton>
            <span className="spacer"/>
            <Button label="Save as reference" disabled={busy} onClick={()=>{setDesignId(item.id);setDesignName('');}}/>
            <IconButton label="Discard candidate" disabled={busy} onClick={()=>void controller.mutate('discard_voice_design',{id:item.id})}><Trash2 size={14}/></IconButton>
          </div>
        </article>)}</div>
      </>}
      {tab==='sounds'&&<>
        <Field label="Sound library"><select value={category} onChange={e=>setCategory(e.target.value as typeof category)} disabled={busy}>
          <option value="sfx">{t('Sound effects')}</option><option value="ambience">{t('Ambience')}</option><option value="short_music">{t('Short music')}</option>
        </select></Field>
        <Field label="Sound name"><input value={soundName} onChange={e=>setSoundName(e.target.value)} disabled={busy}/></Field>
        <Field label="Describe a sound"><textarea value={prompt} onChange={e=>setPrompt(e.target.value)} rows={3} disabled={busy}/></Field>
        <div className="field-grid"><Field label="Duration (seconds)"><input type="number" min={1} max={30} value={seconds} onChange={e=>setSeconds(Number(e.target.value))} disabled={busy}/></Field>
          <Field label="Seed"><input type="number" min={0} max={4294967295} value={seed} onChange={e=>setSeed(Number(e.target.value))} disabled={busy}/></Field></div>
        <Field label="Variations"><select value={variations} disabled={busy} onChange={e=>setVariations(Number(e.target.value))}>{[1,2,3,4].map(v=><option key={v}>{v}</option>)}</select></Field>
        <Button label="Generate sounds" primary disabled={busy||!soundName.trim()||!prompt.trim()||seconds<1||seconds>30} onClick={()=>void controller.generateMaterial('generate_sound_batch',{name:soundName,spec:{prompt,seconds,seed,music:category==='short_music'},category,variations})}><WandSparkles size={14}/></Button>
        <section className="inspector-section">
          <div className="inline"><select value={builtin} disabled={busy} onChange={e=>setBuiltin(e.target.value)}>{capabilities?.builtin_sounds.map(v=><option key={v}>{v}</option>)}</select>
            <IconButton label="Add builtin sound" disabled={busy} onClick={()=>void controller.mutate('add_builtin',{key:builtin})}><Plus size={15}/></IconButton></div>
          <Button label="Import sound" disabled={busy} onClick={()=>void (async()=>{const [file]=await api.chooseFiles(['wav']);if(file)await controller.mutate('import_sound',{file,name:materialName(file)});})().catch(e=>controller.setError(api.reason(e)))}><Upload size={14}/></Button>
        </section>
        <div className="materials-list">{project.sound_library?.map(item=><article key={item.id} className="material-card">
          <div className="material-heading"><Headphones size={16}/><strong>{item.name}</strong></div>
          <small>{t(item.content?'Accepted':'Candidate')} · {clock(duration(item.contract))}</small>
          <div className="material-actions">
            <IconButton label="Play" disabled={busy} onClick={()=>audition('sound',item.id)}><Play size={15}/></IconButton>
            <IconButton label="Export WAV" disabled={busy} onClick={()=>void exportMaterial('sound',item.id,item.name)}><ArrowDownToLine size={15}/></IconButton>
            <IconButton label="Edit in Echo" onClick={()=>editInEcho('sound',item.id)} disabled={busy}><ExternalLink size={15}/></IconButton>
            <span className="spacer"/>
            {!item.content&&<><Button label="Accept sound" disabled={busy} onClick={()=>void controller.mutate('accept_sound',{id:item.id})}><Check size={14}/></Button>
              <IconButton label="Discard candidate" disabled={busy} onClick={()=>void controller.mutate('discard_sound',{id:item.id})}><Trash2 size={14}/></IconButton></>}
          </div>
        </article>)}</div>
      </>}
      {controller.task?.cancellable&&<Button label={controller.task.stopping?'Stopping after current request…':'Stop generation'} disabled={controller.task.stopping} onClick={()=>void controller.cancel()}><Square size={14}/></Button>}
    </div>
    {referenceOpen&&<Modal title="Import reference" onClose={()=>{resetReference();setReferenceOpen(false);}} busy={busy} footer={<>
      <Button label="Cancel" onClick={()=>{resetReference();setReferenceOpen(false);}} disabled={busy}/>
      <Button label="Save reference" primary disabled={busy||recording||!file||!name.trim()||!transcript.trim()||!consent} onClick={()=>void controller.mutate('import_reference',{file,name,transcript,recorded,consent}).then(ok=>{if(ok){resetReference();setReferenceOpen(false);}})}/>
    </>}>
      <div className="inline">
        <Button label="Choose WAV" disabled={recording||busy} onClick={()=>void chooseReference().catch(e=>controller.setError(api.reason(e)))}><Upload size={15}/></Button>
        <Button label={recording?'Stop recording':'Record sample'} disabled={busy} onClick={()=>recording?capture.current?.recorder.stop():void startRecording()}>{recording?<Square size={14}/>:<Mic size={15}/>}</Button>
      </div>
      {file&&<small className="file-path">{materialName(file)} {recorded?clock(captureDuration):''}</small>}
      {recordPreview&&<Button label="Preview reference recording" onClick={()=>player.playFile('reference-recording',recordPreview)} disabled={busy||recording}><Play size={15}/></Button>}
      {captureError&&<p className="error-text">{captureError}</p>}
      <Field label="Reference name"><input value={name} onChange={e=>setName(e.target.value)}/></Field>
      <Field label="Exact reference transcript"><textarea rows={4} value={transcript} onChange={e=>setTranscript(e.target.value)}/></Field>
      <label className="checkbox"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>{t('I am authorized to use this voice for local synthesis.')}</label>
    </Modal>}
    {designId&&<Modal title="Save as reference" onClose={()=>setDesignId(null)} busy={busy} footer={<Button label="Save" primary disabled={busy||!designName.trim()} onClick={()=>void controller.mutate('accept_voice_design',{id:designId,name:designName}).then(ok=>{if(ok){setDesignId(null);setTab('voices');}})}/>}>
      <Field label="Reference name"><input value={designName} onChange={e=>setDesignName(e.target.value)}/></Field>
    </Modal>}
  </div>;
}
