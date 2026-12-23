import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './api';
import type { Playback } from './types';

export interface PlaybackState {
  id: string | null; playing: boolean; loading: boolean;
  position: number; duration: number; peaks: number[];
  loop: boolean; muted: boolean;
}
const initial: PlaybackState = {id:null,playing:false,loading:false,position:0,duration:0,peaks:[],loop:false,muted:false};
interface Playing {
  generation: number; id: string; audio: HTMLAudioElement;
  start: number; end: number|null; timer?: ReturnType<typeof setTimeout>;
}
// One actual local media owner, shared by takes, segment audition, reference
// samples and subtitle ranges. Range playback never changes the user's mute.
export function usePlayback(onError:(error:string)=>void) {
  const [state,setState]=useState<PlaybackState>(initial);
  const active=useRef<Playing|null>(null);
  const generation=useRef(0);
  const settings=useRef({loop:false,muted:false});
  const report=useRef(onError);report.current=onError;
  const dispose=useCallback((reset=true)=>{
    generation.current++;
    const previous=active.current;active.current=null;
    if(previous){
      clearTimeout(previous.timer);
      previous.audio.onended=null;previous.audio.ontimeupdate=null;previous.audio.onpause=null;
      previous.audio.onplay=null;previous.audio.onerror=null;previous.audio.onloadedmetadata=null;
      previous.audio.onseeked=null;previous.audio.pause();previous.audio.removeAttribute('src');previous.audio.load();
    }
    setState(s=>({...s,playing:false,loading:false,...(reset?{position:0,id:null,duration:0,peaks:[]}:{})}));
  },[]);
  const stop=useCallback(()=>dispose(),[dispose]);
  const play=useCallback(async(id:string, load:()=>Promise<Playback>, range?:{start:number;end:number})=>{
    if(active.current?.id===id && !range){
      if(!active.current.audio.paused){active.current.audio.pause();return;}
      try{await active.current.audio.play();}catch(e){report.current(api.reason(e));dispose();}
      return;
    }
    dispose();const token=generation.current;
    setState(s=>({...s,id,loading:true}));
    try{
      const result=await load();
      if(generation.current!==token)return;
      const audio=new Audio(api.wavUrl(result.file));
      audio.preload='auto';audio.muted=settings.current.muted;audio.loop=settings.current.loop&&!range;
      const player:Playing={generation:token,id,audio,start:range?.start??0,end:range?.end??null};
      active.current=player;
      const live=()=>active.current===player&&generation.current===token;
      const fail=(error:unknown)=>{if(live()){report.current(api.reason(error));dispose();}};
      const finish=()=>{
        if(!live())return;
        if(player.end!==null){audio.pause();audio.currentTime=player.start;}
        else {audio.pause();audio.currentTime=0;}
        setState(s=>({...s,playing:false,position:player.start}));
        clearTimeout(player.timer);
      };
      const arm=()=>{
        clearTimeout(player.timer);
        if(!live() || audio.paused || player.end===null)return;
        if(audio.currentTime>=player.end){finish();return;}
        player.timer=setTimeout(()=>{
          if(!live()||audio.paused||player.end===null)return;
          // The media clock can pause while buffering; check it again.
          if(audio.currentTime>=player.end-0.018)finish();else arm();
        }, Math.max(12,(player.end-audio.currentTime)*1000));
      };
      audio.onended=finish;
      audio.onpause=()=>{if(live())setState(s=>({...s,playing:false}));clearTimeout(player.timer);};
      audio.onplay=()=>{if(live()){setState(s=>({...s,playing:true,loading:false}));arm();}};
      audio.ontimeupdate=()=>{if(live()){
        if(player.end!==null&&audio.currentTime>=player.end){finish();return;}
        setState(s=>({...s,position:audio.currentTime}));arm();
      }};
      audio.onerror=()=>fail('audio_unavailable');
      const awaitMedia=(event:'loadedmetadata'|'seeked')=>new Promise<void>((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(new Error('audio_unavailable')),10000);
        audio.addEventListener(event,()=>{clearTimeout(timeout);resolve();},{once:true});
        audio.addEventListener('error',()=>{clearTimeout(timeout);reject(new Error('audio_unavailable'));},{once:true});
      });
      // Seek before calling play. This uses WebKit's real seek completion,
      // avoiding the optimistic position change seen in native decoders.
      if(audio.readyState<HTMLMediaElement.HAVE_METADATA)await awaitMedia('loadedmetadata');
      if(!live())return;
      if(!Number.isFinite(audio.duration)||audio.duration<=0)throw new Error('invalid_audio');
      if(player.end!==null && (player.start<0||player.end<=player.start||player.end>audio.duration+0.002))throw new Error('invalid_subtitle_range');
      if(player.start>0){
        const seek=awaitMedia('seeked');audio.currentTime=player.start;await seek;
      }
      if(!live())return;
      setState(s=>({...s,id,loading:false,position:player.start,duration:audio.duration,peaks:result.peaks??[]}));
      await audio.play();if(live())arm();
    }catch(e){
      if(generation.current===token){report.current(api.reason(e));dispose();}
    }
  },[dispose]);
  const playFile=useCallback((id:string,result:Playback)=>{void play(id,()=>Promise.resolve(result));},[play]);
  const pause=useCallback(()=>{active.current?.audio.pause();},[]);
  const seek=useCallback((seconds:number)=>{
    const player=active.current;
    if(!player||player.end!==null||!Number.isFinite(seconds)||!Number.isFinite(player.audio.duration))return;
    player.audio.currentTime=Math.max(0,Math.min(player.audio.duration,seconds));
    setState(s=>({...s,position:player.audio.currentTime}));
  },[]);
  const toggleLoop=useCallback(()=>{
    settings.current.loop=!settings.current.loop;
    if(active.current)active.current.audio.loop=settings.current.loop&&active.current.end===null;
    setState(s=>({...s,loop:settings.current.loop}));
  },[]);
  const toggleMute=useCallback(()=>{
    settings.current.muted=!settings.current.muted;
    if(active.current)active.current.audio.muted=settings.current.muted;
    setState(s=>({...s,muted:settings.current.muted}));
  },[]);
  useEffect(()=>()=>dispose(),[dispose]);
  return {state,play,playFile,pause,stop,seek,toggleLoop,toggleMute};
}
export type Player=ReturnType<typeof usePlayback>;
