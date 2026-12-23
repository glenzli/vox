import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useT, type Message } from '../studio/i18n';

export function IconButton({label,children,onClick,disabled,active=false,className=''}:{
  label:Message;children:ReactNode;onClick:()=>void;disabled?:boolean;active?:boolean;className?:string;
}){
  const t=useT();
  return <button type="button" className={'icon-button '+className+(active?' active':'')} title={t(label)}
    aria-label={t(label)} disabled={disabled} onClick={onClick}>{children}</button>;
}
export function Button({label,children,onClick,disabled,primary=false,className=''}:{
  label:Message;children?:ReactNode;onClick:()=>void;disabled?:boolean;primary?:boolean;className?:string;
}){
  const t=useT();
  return <button type="button" className={'button '+(primary?'primary ':'')+className}
    disabled={disabled} onClick={onClick}>{children}{t(label)}</button>;
}
export function Modal({title,children,footer,onClose,busy=false,wide=false}:{
  title:Message;children:ReactNode;footer?:ReactNode;onClose:()=>void;busy?:boolean;wide?:boolean;
}){
  const t=useT();
  const dialog=useRef<HTMLElement>(null);
  useEffect(()=>{
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
    const root=dialog.current;
    if(root&&!root.contains(document.activeElement)){
      (root.querySelector<HTMLElement>('input:not([disabled]),textarea:not([disabled]),select:not([disabled]),button:not([disabled])')??root).focus();
    }
    return()=>{if(previous?.isConnected)previous.focus();};
  },[]);
  return <div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)onClose();}}>
    <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t(title)} className={'modal'+(wide?' wide':'')}
      onKeyDown={event=>{
        if(event.key==='Escape'&&!busy){event.stopPropagation();onClose();}
        if(event.key==='Tab'){
          const targets=[...event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex="0"]')].filter(node=>node.getClientRects().length>0);
          const first=targets[0],last=targets[targets.length-1];
          if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
          if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
        }
      }}>
      <header className="modal-header"><h2>{t(title)}</h2><IconButton label="Close" onClick={onClose} disabled={busy}><X size={18}/></IconButton></header>
      <div className="modal-content">{children}</div>
      {footer&&<footer className="modal-footer">{footer}</footer>}
    </section>
  </div>;
}
export function Field({label,children}: {label:Message;children:ReactNode}){
  const t=useT();return <label className="field"><span>{t(label)}</span>{children}</label>;
}
