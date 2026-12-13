"use client";
import { usePickerText, useUiText } from "./ui-locale";
import { revealOption, usePickerPosition } from "./use-picker-position";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import pickerStyles from "./tags.module.css";
import styles from "./canvas-wizard.module.css";

type Option = { id: string; name: string; group?: string };
const ungrouped = "Other";

export function CanvasSegmentPicker({ label, selected, segments, onChange, placeholder = "Search segments…", itemLabel = "segment", disabled = false }: {
  label: string;
  selected: string[];
  segments: Option[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  itemLabel?: string;
  disabled?: boolean;
}) {
  const t=useUiText();
  const text=usePickerText(label);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const {above,height} = usePickerPosition(root,open && !disabled);
  const groups = useMemo(() => {
    const matches = segments.filter(item =>
      (item.name + " " + (item.group ?? "")).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    if (!segments.some(item => item.group)) return [{ title: "", options: matches }];
    const grouped = new Map<string, Option[]>();
    for (const item of matches) {
      const group = item.group ?? ungrouped;
      if (!grouped.has(group)) grouped.set(group, []);
      grouped.get(group)!.push(item);
    }
    return Array.from(grouped, ([title, options]) => ({ title, options }));
  }, [segments, query]);
  const options = groups.flatMap(group => group.options);
  const current = Math.min(active, Math.max(0, options.length - 1));
  const missing = selected.filter(value => !segments.some(segment => segment.id === value));

  function close() {
    setOpen(false);
    setQuery("");
  }

  function toggle(value: string) {
    if (disabled) return;
    onChange(selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value]);
    setQuery("");
    setActive(0);
    input.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => {
    if (open) revealOption(root.current?.querySelector<HTMLElement>('[data-picker-active="true"]'));
  }, [open, current]);

  let offset = 0;
  return <div className={styles.segmentPicker} ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();
  }}>
    <label htmlFor={id}>{t(label)}</label>
    <div className={styles.segmentSearch}>
      {selected.map(value => {
        const item = segments.find(option => option.id === value);
        return <button type="button" disabled={disabled} className={styles.segmentChip} key={value}
          aria-label={`Remove ${itemLabel} ${item?.name ?? value}`} onClick={() => toggle(value)}>
          {item?.name ?? `Unavailable ${itemLabel} (${value})`} <X size={13}/>
        </button>;
      })}
      <input ref={input} id={id} disabled={disabled} role="combobox" aria-expanded={open && !disabled}
        aria-controls={`${id}-results`} aria-autocomplete="list"
        aria-activedescendant={open && options[current] ? `${id}-option-${current}` : undefined}
        placeholder={t(placeholder)} value={query}
        onClick={() => setOpen(true)} onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0); }}
        onKeyDown={event => {
          if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close(); }
          else if (event.key === "Tab" && open) close();
          else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            setActive(open ? Math.max(0, Math.min(options.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)))
              : event.key === "ArrowUp" ? Math.max(0, options.length - 1) : 0);
          } else if (open && (event.key === "Home" || event.key === "End")) {
            event.preventDefault();
            setActive(event.key === "Home" ? 0 : Math.max(0, options.length - 1));
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (open && options[current]) toggle(options[current].id);
            else setOpen(true);
          }
        }}
      />
      <button type="button" tabIndex={-1} disabled={disabled} className={styles.segmentToggle} aria-label={text.toggle}
        aria-expanded={open && !disabled} onMouseDown={event => event.preventDefault()}
        onClick={() => { if (open) close(); else { input.current?.focus(); setOpen(true); } }}>
        <ChevronDown size={16}/>
      </button>
    </div>
    <span className={pickerStyles.pickerStatus} role="status">{open && !disabled ? text.status(options.length, selected.length) : ""}</span>
    {open && !disabled && <div className={styles.segmentResults} style={{maxHeight:height,top:above?"auto":"calc(100% + 5px)",bottom:above?"calc(100% + 5px)":"auto"}} role="listbox" aria-label={text.list} id={`${id}-results`} aria-multiselectable>
      {groups.map(group => {
        const items = group.options.map(item => {
          const index = offset++;
          const checked = selected.includes(item.id);
          return <button type="button" tabIndex={-1} id={`${id}-option-${index}`} role="option" aria-selected={checked}
            aria-label={group.title ? `${item.name} (${group.title})` : undefined}
            data-picker-active={index === current} key={item.id} onMouseEnter={() => setActive(index)}
            onMouseDown={event => event.preventDefault()} onClick={() => toggle(item.id)}>
            <span className={styles.pickerCheckbox} aria-hidden data-checked={checked}>{checked && <Check size={12}/>}</span>{item.name}
          </button>;
        });
        return group.title ? <div className={styles.pickerOptionGroup} role="group" aria-label={group.title} key={group.title}>
          <span>{group.title}</span>{items}
        </div> : items;
      })}
      {!options.length && <p>No matching {itemLabel}s.</p>}
    </div>}
    {missing.length > 0 && <p className={styles.selectionError} role="alert">
      {missing.length} selected {itemLabel}(s) are no longer available. Remove them or choose an available {itemLabel}.
    </p>}
  </div>;
}
