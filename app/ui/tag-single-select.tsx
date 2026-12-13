"use client";
import { usePickerText, useUiText } from "./ui-locale";
import { revealOption, usePickerPosition } from "./use-picker-position";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import styles from "./tags.module.css";

type Choice={id:string;label:string};
export default function TagSingleSelect({label,value,options,change,placeholder="Select...",searchable=false,invalid=false,disabled=false,blur,action,allowCustom=false,emptyLabel="No options found"}:{label:string;value:string;options:Choice[];change:(value:string)=>void;placeholder?:string;searchable?:boolean;invalid?:boolean;disabled?:boolean;blur?:()=>void;action?:{label:string;select:()=>void};allowCustom?:boolean;emptyLabel?:string}) {
  const t=useUiText();
  const text=usePickerText(label);
  const id=useId(),root=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null);
  const [open,setOpen]=useState(false),[query,setQuery]=useState(""),[active,setActive]=useState(0);
  const {above,height}=usePickerPosition(root,open);
  const selected=options.find(option=>option.id===value),visible=searchable&&query?options.filter(option=>option.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())):options;
  const custom=query.trim();
  const entries = [
    ...visible.map(option=>({...option, run:()=>change(option.id)})),
    ...(allowCustom&&custom&&custom.length<=200&&!options.some(option=>option.id===custom)?
      [{id:custom,label:t("Use “{value}”").replace("{value}",()=>custom),run:()=>change(custom)}]:[]),
    ...(action?[{id:null,label:t(action.label),run:action.select}]:[]),
  ];
  const close=()=>{setOpen(false);setQuery("");};
  const show=(last=false)=>{
    if(disabled)return;
    setQuery("");
    const index=options.findIndex(option=>option.id===value);setActive(index>=0?index:last?Math.max(0,options.length-1):0);setOpen(true);
  };
  const choose=(index:number)=>{
    const entry=entries[index];
    if(!entry)return;
    close();
    input.current?.focus();
    entry.run();
  };
  useEffect(()=>{if(!open)return;const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node)){setOpen(false);setQuery("");blur?.();}};document.addEventListener("pointerdown",outside);return()=>document.removeEventListener("pointerdown",outside);},[open,blur]);
  useEffect(()=>{if(open)revealOption(root.current?.querySelector<HTMLElement>('[data-tag-active="true"]'));},[open,active,query]);
  const activeIndex=Math.min(active,Math.max(0,entries.length-1));
  return <div ref={root} className={`${styles.picker} ${styles.inlinePicker}`} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null)){close();blur?.();}}}>
    <div className={styles.tagInput} style={invalid?{borderColor:"#b3263a"}:undefined}>
      <input disabled={disabled} ref={input} role="combobox" aria-label={t(label)} aria-expanded={open} aria-controls={id} aria-autocomplete={searchable?"list":"none"} aria-activedescendant={open&&entries.length?`${id}-${activeIndex}`:undefined} aria-invalid={invalid} readOnly={!searchable} value={open&&searchable?query:selected?.label??""} placeholder={open&&selected?selected.label:t(placeholder)} onClick={()=>{if(!open)show();}} onChange={event=>{if(!searchable)return;if(!open)show();setQuery(event.target.value);setActive(0);}} onKeyDown={event=>{
        if(event.key==="Escape"&&open){event.preventDefault();event.stopPropagation();close();}
        else if(event.key==="Tab"&&open)close();
        else if(event.key==="ArrowDown"||event.key==="ArrowUp"){event.preventDefault();if(!open)show(event.key==="ArrowUp");else setActive(index=>entries.length?(index+(event.key==="ArrowDown"?1:-1)+entries.length)%entries.length:0);}
        else if(event.key==="Home"&&open){event.preventDefault();setActive(0);}
        else if(event.key==="End"&&open){event.preventDefault();setActive(Math.max(0,entries.length-1));}
        else if(event.key==="Enter"){event.preventDefault();if(!open)show();else choose(activeIndex);}
      }}/>
      <button disabled={disabled} type="button" tabIndex={-1} aria-label={text.toggle} onMouseDown={event=>event.preventDefault()} onClick={()=>{if(open)close();else{input.current?.focus();show();}}}><ChevronDown size={16}/></button>
    </div>
    <span role="status" className={styles.pickerStatus}>{open?text.status(entries.length):""}</span>
    {open&&<div id={id} role="listbox" aria-label={text.list} className={`${styles.optionsPopover} ${above?styles.optionsAbove:""}`} style={{maxHeight:height}}>{entries.map((option,index)=><button tabIndex={-1} key={option.id??"picker-action"} id={`${id}-${index}`} type="button" role="option" aria-selected={value===option.id} data-tag-active={activeIndex===index} onMouseDown={event=>event.preventDefault()} onPointerMove={()=>setActive(index)} onClick={()=>choose(index)}>{option.label}</button>)}{!entries.length&&<p>{t(emptyLabel)}</p>}</div>}
  </div>;
}
