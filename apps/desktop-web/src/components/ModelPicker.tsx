import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, CircleGauge, RefreshCw, RotateCcw } from 'lucide-react';
import * as api from '../studio/api';
import { modelGroups, providerName, PROVIDERS, type AssistantSettings } from '../studio/assistantModels';
import type { AssistantProvider, Exchange, QuotaSnapshot, QuotaWindow } from '../studio/types';
import { useLocale, useT } from '../studio/i18n';
import { effortMessage } from './AssistantSettings';

interface QuotaState {key:string; snapshot?:QuotaSnapshot; busy:boolean; failed:boolean; checkedAt:number}
function useQuota(settings:AssistantSettings,active:boolean,open:boolean,last?:Exchange){
  const [entries,setEntries]=useState<Partial<Record<AssistantProvider,QuotaState>>>({});
  const cache=useRef(entries);const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const keyFor=(provider:AssistantProvider)=>JSON.stringify([settings.preferences[provider].executable,settings.connections[provider].catalog?.executable,settings.connections[provider].catalog?.version]);
  const provider=settings.provider;const key=keyFor(provider);
  function refresh(service:AssistantProvider,force=false){
    if(!settings.connections[service].catalog)return;
    const identity=keyFor(service);const old=cache.current[service];const same=old?.key===identity?old:undefined;
    if(same?.busy||!force&&same&&Date.now()-same.checkedAt<60000)return;
    const update=(entry:QuotaState)=>{cache.current={...cache.current,[service]:entry};if(mounted.current)setEntries(cache.current);};
    update({key:identity,snapshot:same?.snapshot,busy:true,failed:false,checkedAt:Date.now()});
    void api.quota(service,settings.preferences[service].executable).then(snapshot=>{
      if(cache.current[service]?.key===identity)update({key:identity,snapshot,busy:false,failed:false,checkedAt:Date.now()});
    }).catch(()=>{if(cache.current[service]?.key===identity)update({key:identity,snapshot:same?.snapshot,busy:false,failed:true,checkedAt:Date.now()});});
  }
  useEffect(()=>{if(active)refresh(provider);},[active,provider,key,open]);
  useEffect(()=>{if(last&&last.status!=='running')refresh(last.provider??'codex',true);},[last?.id]);
  const value=entries[provider];
  return {entry:value?.key===key?value:undefined,refresh:()=>refresh(provider,true)};
}

function QuotaDetails({entry,onRefresh,provider}:{entry?:QuotaState;onRefresh:()=>void;provider:AssistantProvider}){
  const t=useT();const locale=useLocale()==='zh'?'zh-CN':'en';
  const groups=new Map<string,QuotaWindow[]>();
  for(const window of entry?.snapshot?.windows??[]){if(!groups.has(window.group))groups.set(window.group,[]);groups.get(window.group)!.push(window);}
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:2});
  function date(seconds:number|null){return seconds!==null?new Date(seconds*1000).toLocaleString(locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';}
  const windowLabel=(window:QuotaWindow)=>{
    const known=window.label.toLowerCase();
    const label=known==='primary'?t('Primary allowance'):known==='secondary'?t('Secondary allowance'):known==='weekly limit remaining'?t('Weekly allowance'):known==='five hour limit remaining'?t('Five-hour allowance'):window.label;
    const minutes=window.windowMinutes;
    if(!minutes||known.includes('remaining'))return label;
    return label+' · '+(minutes%1440===0?minutes/1440+' '+t('Days'):minutes%60===0?minutes/60+' '+t('Hours'):minutes+' '+t('Minutes'));
  };
  return <>
    <header className="quota-header"><strong>{providerName[provider]} · {t('Usage allowance')}</strong>
      <button type="button" className="icon-button" title={t('Refresh allowance')} aria-label={t('Refresh allowance')} disabled={entry?.busy} onClick={onRefresh}><RefreshCw size={15} className={entry?.busy?'spin':''}/></button></header>
    {!groups.size&&<p className="quota-note">{t(entry?.busy?'Loading allowance…':'Allowance unavailable')}</p>}
    {[...groups].map(([name,windows])=><section className="quota-group" key={name}><h4>{name}</h4>
      {windows.map((window,i)=><div key={window.label+i} className="quota-window">
        <div><span>{windowLabel(window)}</span><strong>{window.remainingPercent!==null?number.format(window.remainingPercent)+'%':window.remainingCount!==null?number.format(window.remainingCount)+(window.limitCount!==null?' / '+number.format(window.limitCount):''):'—'}</strong></div>
        {window.remainingPercent!==null&&<div className="quota-meter"><span style={{width:window.remainingPercent+'%'}}/></div>}
        {window.resetAt!==null&&<small>{t('Resets')} {date(window.resetAt)}</small>}
      </div>)}
    </section>)}
    {entry?.snapshot&&<small className="quota-note">{t('Updated')} {date(entry.snapshot.observedAt)}{entry.failed?' · '+t('Refresh failed'):''}</small>}
  </>;
}

// Adapted interaction pattern from Storybook's StudioModelPicker: two-level
// grouped model selection, discrete effort control, and separate quota panel.
export function ModelPicker({settings,active,disabled,last}:{settings:AssistantSettings;active:boolean;disabled:boolean;last?:Exchange}){
  const t=useT();const id=useId();
  const [popup,setPopup]=useState<'model'|'quota'|null>(null);
  const [showModels,setShowModels]=useState(false);
  const root=useRef<HTMLDivElement>(null);const panel=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);const quotaTrigger=useRef<HTMLButtonElement>(null);
  const summary=useRef<HTMLButtonElement>(null);const selected=useRef<HTMLButtonElement>(null);const back=useRef<HTMLButtonElement>(null);
  const {provider,choice,selectedGroup}=settings;
  const modelName=selectedGroup?.label??choice.model;
  const effort=choice.effort;const effortLabel=effort?t(effortMessage(effort)):t('Default');
  const variants=selectedGroup?.variants??[];
  const level=variants.findIndex(v=>v.model===choice.model&&v.effort===effort);
  const quota=useQuota(settings,active,popup==='quota',last);
  const balances=quota.entry?.failed?[]:(quota.entry?.snapshot?.windows??[]).flatMap(w=>w.remainingPercent===null?[]:[w.remainingPercent]);
  const lowest=balances.length?Math.min(...balances):undefined;
  const loading=PROVIDERS.some(provider=>settings.connections[provider].busy);
  useLayoutEffect(()=>{
    const fixed=panel.current;const dock=root.current?.closest<HTMLElement>('.studio-dock');
    const anchor=root.current?.closest<HTMLElement>('.composer-actions');
    if(!popup||!fixed||!dock||!anchor)return;
    const measure=()=>fixed.style.setProperty('--model-space',Math.max(70,anchor.getBoundingClientRect().top-dock.getBoundingClientRect().top-12)+'px');
    measure();const observer=new ResizeObserver(measure);observer.observe(dock);observer.observe(anchor);return()=>observer.disconnect();
  },[popup,showModels]);
  useLayoutEffect(()=>{
    if(popup==='quota')panel.current?.focus({preventScroll:true});
    if(popup==='model'){
      if(showModels){
        (selected.current??back.current)?.focus({preventScroll:true});
        selected.current?.scrollIntoView({block:'nearest'});
      }else summary.current?.focus({preventScroll:true});
    }
  },[popup,showModels]);
  useEffect(()=>{if(!active||disabled)setPopup(null);},[active,disabled]);
  useEffect(()=>{
    if(!popup)return;
    const dismiss=(event:Event)=>{if(event.target instanceof Node&&!root.current?.contains(event.target))setPopup(null);};
    document.addEventListener('pointerdown',dismiss);document.addEventListener('focusin',dismiss);
    return()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('focusin',dismiss);};
  },[popup]);
  const open=(kind:'model'|'quota')=>{
    if(popup===kind){setPopup(null);return;}
    if(kind==='model'){settings.connectAll();setShowModels(false);}
    setPopup(kind);
  };
  function setEffort(index:number){if(variants[index])settings.selectModel(provider,variants[index]);}
  const title=modelName+' · '+effortLabel;
  return <div ref={root} className="model-picker-anchor" onKeyDown={event=>{
    if(popup&&event.key==='Escape'){event.preventDefault();event.stopPropagation();setPopup(null);(popup==='quota'?quotaTrigger:trigger).current?.focus();}
  }}>
    <button type="button" className="quota-trigger" ref={quotaTrigger} aria-label={t('Usage allowance')+' · '+providerName[provider]} aria-expanded={popup==='quota'} aria-controls={popup==='quota'?id+'-quota':undefined} title={t('Usage allowance')+(lowest!==undefined?' · '+Math.round(lowest)+'%':'')} onClick={()=>open('quota')}>
      {lowest===undefined?<CircleGauge size={16}/>:<svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" className="quota-ring-track"/><circle cx="10" cy="10" r="7" pathLength="100" strokeDasharray={`${lowest} 100`} transform="rotate(-90 10 10)" className="quota-ring-fill"/></svg>}
    </button>
    <button type="button" className="model-trigger" ref={trigger} disabled={disabled} aria-expanded={popup==='model'} aria-controls={popup==='model'?id:undefined} aria-label={t('Model')+' · '+title} title={providerName[provider]+' · '+title} onClick={()=>open('model')}>
      <strong>{modelName}</strong>{effort&&<span>{effortLabel}</span>}<ChevronDown size={12}/>
    </button>
    {popup==='quota'&&<div ref={panel} id={id+'-quota'} tabIndex={-1} role="dialog" aria-label={t('Usage allowance')} className="model-popup quota-popup"><QuotaDetails entry={quota.entry} provider={provider} onRefresh={quota.refresh}/></div>}
    {popup==='model'&&<div ref={panel} id={id} className="model-popup" role="group" aria-label={t('Model options')}>
      {showModels?<>
        <header className="model-summary model-list-header"><button ref={back} type="button" className="icon-button" aria-label={t('Back')} onClick={()=>setShowModels(false)}><ChevronLeft size={17}/></button>
          <strong>{t('Choose a model')}</strong><button type="button" className="icon-button" title={t('Refresh models')} aria-label={t('Refresh models')} disabled={loading} onClick={()=>settings.connectAll(true)}><RefreshCw size={15} className={loading?'spin':''}/></button></header>
        <div className="model-list">
          {PROVIDERS.map(service=>{const groups=modelGroups(service,settings.connections[service].catalog?.models??[]);return <section key={service} className="model-group">
            <h4>{providerName[service]}</h4>
            {groups.map(group=>{const current=service===provider&&group.id===selectedGroup?.id;return <button ref={current?selected:undefined} type="button" key={group.id} aria-pressed={current}
              title={[...new Set(group.variants.map(v=>v.model))].join(' · ')} onClick={()=>{settings.chooseModel(service,group);setShowModels(false);}}><span>{group.label}</span>{current&&<Check size={15}/>}</button>;})}
            {!groups.length&&<p>{t(settings.connections[service].busy?'Connecting AI service…':'Unavailable')}</p>}
          </section>;})}
        </div>
      </>:<>
        <header className="model-summary"><button type="button" className="icon-button" title={t('Refresh models')} aria-label={t('Refresh models')} disabled={loading} onClick={()=>settings.connectAll(true)}><RefreshCw size={15} className={loading?'spin':''}/></button>
          <div className="model-summary-center"><strong>{effortLabel}</strong><button ref={summary} type="button" className="model-drilldown" onClick={()=>setShowModels(true)} aria-label={t('Choose a model')}><span>{modelName}</span><ChevronRight size={14}/></button></div>
          <button type="button" className="icon-button" title={t('Reset reasoning')} aria-label={t('Reset reasoning')} disabled={!selectedGroup||effort===selectedGroup.defaultEffort} onClick={()=>setEffort(variants.findIndex(v=>v.effort===selectedGroup?.defaultEffort))}><RotateCcw size={15}/></button>
        </header>
        {variants.length>1&&level>=0&&<div className="effort-track" style={{'--effort-progress':`${level/(variants.length-1)*100}%`} as CSSProperties}>
          <div className="effort-marks" aria-hidden="true">{variants.map((v,i)=><span key={v.effort} data-passed={i<=level}/>)}</div>
          <input type="range" min={0} max={variants.length-1} step={1} value={level} aria-label={t('Reasoning')} aria-valuetext={effortLabel} onChange={e=>setEffort(e.currentTarget.valueAsNumber)}/>
        </div>}
        <div className="effort-labels">{variants.length>1&&<><span>{t(effortMessage(variants[0].effort))}</span><span>{t(effortMessage(variants.at(-1)!.effort))}</span></>}</div>
      </>}
    </div>}
  </div>;
}
