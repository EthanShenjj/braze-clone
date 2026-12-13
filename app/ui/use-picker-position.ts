"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

/** Fit the popup to both the viewport and the nearest scrolling surfaces. */
export function usePickerPosition(root: RefObject<HTMLElement | null>, open: boolean, offset = 0) {
  const [position, setPosition] = useState({above:false,height:300});
  useLayoutEffect(() => {
    const anchor = root.current;
    if (!open || !anchor) return;
    function measure() {
      if (!anchor) return;
      let top = 8, bottom = window.innerHeight - 8;
      for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
        if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)) continue;
        const bounds = parent.getBoundingClientRect();
        top = Math.max(top, bounds.top + 4);
        bottom = Math.min(bottom, bounds.bottom - 4);
      }
      const rect = anchor.getBoundingClientRect();
      const up = rect.top - top - offset - 6;
      const down = bottom - rect.bottom - offset - 6;
      const above = down < 240 && up > down;
      const height = Math.max(0, Math.min(300, Math.floor(above ? up : down)));
      setPosition(old => old.above === above && old.height === height ? old : {above,height});
    }
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(anchor);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [root, open, offset]);
  return position;
}

// Keyboard navigation should scroll the list, never the surrounding editor.
export function revealOption(option?: HTMLElement | null) {
  const list = option?.closest<HTMLElement>('[role="listbox"]');
  if (!option || !list) return;
  const frame = list.getBoundingClientRect(), item = option.getBoundingClientRect();
  if (item.bottom > frame.bottom) list.scrollTop += item.bottom - frame.bottom;
  else if (item.top < frame.top) list.scrollTop -= frame.top - item.top;
}
