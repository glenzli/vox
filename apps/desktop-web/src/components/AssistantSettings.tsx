import { useEffect, useState } from 'react';
import { FolderOpen, RotateCcw } from 'lucide-react';
import * as api from '../studio/api';
import { modelGroups, providerName, PROVIDERS, type AssistantSettings as Settings } from '../studio/assistantModels';
import type { AssistantProvider } from '../studio/types';
import { useLocale, useT, errorLabel, type Message } from '../studio/i18n';
import { Button, Field, IconButton } from './Controls';

const effortLabels:Record<string,Message>={none:'None',minimal:'Minimal',low:'Low',medium:'Medium',high:'High',xhigh:'Extra high',max:'Max',ultra:'Ultra'};
export function effortMessage(effort:string) {return effortLabels[effort]??'Default';}

export function AssistantModelFields({settings,provider,disabled=false}:{settings:Settings;provider:AssistantProvider;disabled?:boolean}){
  const t=useT();
  const connection=settings.connections[provider];
  const choice=settings.preferences[provider];
  const groups=modelGroups(provider,connection.catalog?.models??[]);
  const group=groups.find(group=>group.variants.some(variant=>variant.model===choice.model&&variant.effort===choice.effort));
  return <>
    <Field label="Model"><select value={group?.id??''} disabled={disabled||connection.busy||!groups.length} onChange={event=>{
      const picked=groups.find(group=>group.id===event.target.value);
      const variant=picked?.variants.find(v=>v.effort===choice.effort)??picked?.variants.find(v=>v.effort===picked.defaultEffort)??picked?.variants[0];
      if(variant)settings.selectModel(provider,variant);
    }}>
      {!group&&<option value="">{choice.model||t('Choose a model')}</option>}
      {groups.map(model=><option key={model.id} value={model.id}>{model.label}</option>)}
    </select></Field>
    {!!group?.variants.some(v=>v.effort)&&<Field label="Reasoning"><select value={choice.effort} disabled={disabled||connection.busy} onChange={event=>{
      const variant=group.variants.find(v=>v.effort===event.target.value);if(variant)settings.selectModel(provider,variant);
    }}>{group.variants.map(v=><option key={v.effort} value={v.effort}>{t(effortMessage(v.effort))}</option>)}</select></Field>}
  </>;
}

function ProviderSettings({settings,provider,disabled}:{settings:Settings;provider:AssistantProvider;disabled:boolean}){
  const t=useT();const locale=useLocale();const configured=settings.preferences[provider].executable;
  const [path,setPath]=useState(configured??'');
  const [error,setError]=useState('');
  const connection=settings.connections[provider];
  useEffect(()=>setPath(configured??''),[configured]);
  useEffect(()=>{if(!connection.catalog&&!connection.busy&&!connection.error)void settings.connect(provider);},[]);
  function applyPath(next:string){
    const value=next.trim();setError('');
    if(value&&!value.startsWith('/')){setError('assistant_path_invalid');return;}
    settings.changePath(provider,value||null);
  }
  return <section className="provider-settings">
    <header><span className={'connection-dot '+(connection.catalog?'ready':'')}/><strong>{providerName[provider]}</strong>
      <span className="spacer"/><small className="muted">{connection.busy?t('Checking CLI…'):connection.catalog?connection.catalog.version:t('Unavailable')}</small>
      <IconButton label="Reconnect" disabled={disabled||connection.busy} onClick={()=>void settings.connect(provider)}><RotateCcw size={14}/></IconButton>
    </header>
    <div className="cli-field"><label className="field"><span>{t('CLI executable')}</span><input aria-label={providerName[provider]+' '+t('CLI executable')}
      value={path} disabled={disabled} placeholder={connection.catalog?.executable??t('Detect automatically')} onChange={e=>setPath(e.target.value)}
      onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();applyPath(path);}}}/></label>
      <IconButton label="Choose executable" disabled={disabled} onClick={()=>void api.chooseCli(providerName[provider]).then(file=>{if(file){setPath(file);applyPath(file);}}).catch(e=>setError(api.reason(e)))}><FolderOpen size={16}/></IconButton>
      {path!==(configured??'')&&<Button label="Save" disabled={disabled} onClick={()=>applyPath(path)}/>}
      {!!configured&&<Button label="Automatic discovery" disabled={disabled} onClick={()=>applyPath('')}/>}
    </div>
    {connection.catalog&&<div className="field-grid"><AssistantModelFields settings={settings} provider={provider} disabled={disabled}/></div>}
    {(error||connection.error)&&<small className="error-text">{errorLabel(error||connection.error,locale)}</small>}
  </section>;
}

export function AssistantConfiguration({settings,disabled}:{settings:Settings;disabled:boolean}){
  const t=useT();
  return <section className="assistant-configuration">
    <h3>{t('AI providers')}</h3>
    <Field label="Default provider"><select value={settings.provider} disabled={disabled} onChange={e=>settings.selectProvider(e.target.value as AssistantProvider)}>
      {PROVIDERS.map(provider=><option key={provider} value={provider}>{providerName[provider]}</option>)}
    </select></Field>
    {PROVIDERS.map(provider=><ProviderSettings key={provider} settings={settings} provider={provider} disabled={disabled}/>)}
    <small className="muted">{t('Uses your installed, signed-in CLIs. Sign in or manage accounts in the respective CLI.')}</small>
  </section>;
}
