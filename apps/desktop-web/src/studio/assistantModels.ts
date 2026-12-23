import { useEffect, useRef, useState } from 'react';
import * as api from './api';
import type { AssistantProvider, Model, ModelCatalog } from './types';

export const PROVIDERS = ['codex', 'agy'] as const;
export const providerName:Record<AssistantProvider,string>={codex:'Codex',agy:'Gemini · Antigravity'};
export interface ModelChoice { model:string; effort:string }
interface ProviderPreference extends ModelChoice { executable:string|null }
interface Preferences { provider:AssistantProvider; codex:ProviderPreference; agy:ProviderPreference }
interface Connection { catalog:ModelCatalog|null; busy:boolean; error:string }
export const effortOrder=['none','minimal','low','medium','high','xhigh','max','ultra'];

const empty=():Connection=>({catalog:null,busy:false,error:''});
function initial():Preferences {
  const previousCodex={model:api.readLocal('assistant.model','gpt-6.2-sol'),effort:api.readLocal('assistant.effort','max'),executable:null};
  const previousAgy={model:'gemini-4-neon-high',effort:'high',executable:null};
  const saved=api.readLocal<Partial<Preferences>>('assistant.preferences',{});
  return {provider:saved.provider==='agy'?'agy':'codex',codex:{...previousCodex,...saved.codex},agy:{...previousAgy,...saved.agy}};
}

// Antigravity reports selectable model variants as actual IDs. Group only
// variants present in that directory and retain their exact IDs, as in Storybook.
export interface ModelGroup { id:string; label:string; variants:ModelChoice[]; defaultEffort:string }
export function modelGroups(provider:AssistantProvider, rows:Model[]):ModelGroup[] {
  if(provider==='codex')return rows.map(row=>({id:row.model,label:(row.displayName||row.model).replace(/^(GPT-\d+(?:\.\d+)*)-(Sol|Astra|Carbon)$/,'$1 $2'),defaultEffort:row.defaultReasoningEffort,
    variants:row.supportedReasoningEfforts.map(e=>({model:row.model,effort:e.reasoningEffort})).sort((a,b)=>effortOrder.indexOf(a.effort)-effortOrder.indexOf(b.effort))}));
  const groups=new Map<string,ModelGroup>();
  for(const row of rows){
    const effort=row.defaultReasoningEffort;
    const family=effort&&row.model.endsWith('-'+effort)?row.model.slice(0,-effort.length-1):row.model;
    const id=(effort?'family:':'model:')+family;
    const label=effort?row.displayName.replace(new RegExp('\\s*\\('+effort+'\\)$','i'),''):row.displayName;
    if(!groups.has(id))groups.set(id,{id,label,variants:[],defaultEffort:effort});
    groups.get(id)!.variants.push({model:row.model,effort});
  }
  return [...groups.values()].map(group=>({...group,variants:group.variants.slice().sort((a,b)=>effortOrder.indexOf(a.effort)-effortOrder.indexOf(b.effort)),
    defaultEffort:group.variants.some(v=>v.effort==='high')?'high':group.defaultEffort}));
}

export function useAssistantSettings() {
  const [preferences,setPreferences]=useState<Preferences>(initial);
  const prefsRef=useRef(preferences);
  const [connections,setConnections]=useState<Record<AssistantProvider,Connection>>({codex:empty(),agy:empty()});
  const generation=useRef({codex:0,agy:0});
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current.codex++;generation.current.agy++;};},[]);
  const publish=(next:Preferences)=>{prefsRef.current=next;setPreferences(next);api.writeLocal('assistant.preferences',next);};
  async function connect(provider:AssistantProvider){
    const serial=++generation.current[provider];
    setConnections(old=>({...old,[provider]:{...old[provider],busy:true,error:''}}));
    let result:Connection;
    try{const catalog=await api.models(provider,prefsRef.current[provider].executable);result={catalog,busy:false,error:''};}
    catch(e){result={catalog:null,busy:false,error:api.reason(e)};}
    if(mounted.current&&serial===generation.current[provider])setConnections(old=>({...old,[provider]:result}));
  }
  function changePath(provider:AssistantProvider,executable:string|null){
    const previous=prefsRef.current;
    if(previous[provider].executable===executable)return;
    publish({...previous,[provider]:{...previous[provider],executable}});
    setConnections(old=>({...old,[provider]:empty()}));
    void connect(provider);
  }
  function selectProvider(provider:AssistantProvider){
    const previous=prefsRef.current;
    if(previous.provider!==provider)publish({...previous,provider});
    if(!connections[provider].catalog&&!connections[provider].busy)void connect(provider);
  }
  function selectModel(provider:AssistantProvider,choice:ModelChoice){
    const previous=prefsRef.current;
    publish({...previous,[provider]:{...previous[provider],...choice}});
  }
  function chooseModel(provider:AssistantProvider,group:ModelGroup){
    const previous=prefsRef.current;
    const choice=group.variants.find(v=>v.effort===previous[provider].effort)??group.variants.find(v=>v.effort===group.defaultEffort)??group.variants[0];
    if(choice)publish({...previous,provider,[provider]:{...previous[provider],...choice}});
  }
  function connectAll(force=false){
    for(const provider of PROVIDERS){if(!connections[provider].busy&&(force||!connections[provider].catalog))void connect(provider);}
  }
  useEffect(()=>{if(api.desktop)void connect(prefsRef.current.provider);},[]);
  const provider=preferences.provider;
  const choice=preferences[provider];
  const connection=connections[provider];
  const groups=modelGroups(provider,connection.catalog?.models??[]);
  const selectedGroup=groups.find(group=>group.variants.some(v=>v.model===choice.model&&v.effort===choice.effort));
  const currentModel=connection.catalog?.models.find(m=>m.model===choice.model);
  return {preferences,connections,provider,choice,connection,groups,selectedGroup,currentModel,
    ready:!!selectedGroup&&!connection.busy,connect,connectAll,selectProvider,selectModel,chooseModel,changePath};
}
export type AssistantSettings = ReturnType<typeof useAssistantSettings>;
