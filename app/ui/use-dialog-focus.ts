"use client";

import { useLayoutEffect, useRef } from "react";

const layers: HTMLElement[] = [];
const selectors = "a[href],button,input,textarea,select,[tabindex],[contenteditable=true]";

function controls(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>(selectors)).filter(el =>
    el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert]") &&
    el.getClientRects().length && getComputedStyle(el).visibility !== "hidden"
  );
}

/** The innermost dialog owns keyboard navigation until it unmounts. */
export function useDialogFocus(open: boolean, dismiss: () => void) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(dismiss);
  useLayoutEffect(() => { close.current = dismiss; });
  useLayoutEffect(() => {
    const root = ref.current;
    if (!open || !root) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    layers.push(root);
    const top = () => layers.at(-1) === root;
    const focusFirst = () => {
      const items = controls(root);
      (items.find(el => el.matches("input:not([type=hidden]),textarea,select")) ?? items[0] ?? root).focus({preventScroll:true});
    };
    if (!root.contains(previous)) focusFirst();
    const focus = (event: FocusEvent) => {
      if (!top() || !(event.target instanceof HTMLElement) || root.contains(event.target)) return;
      // A nested portal or native dialog may take focus during its mount.
      if (event.target.closest("dialog[open],[role=dialog],[role=listbox],[role=menu]")) return;
      focusFirst();
    }
    const keyboard = (event: KeyboardEvent) => {
      if (!top() || event.defaultPrevented || event.isComposing) return;
      if (event.target instanceof HTMLElement && event.target.closest('[role="dialog"],dialog[open]') !== root) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if (event.key === "Tab") {
        const items = controls(root);
        const first = items[0], last = items.at(-1);
        if (!items.length || document.activeElement === root ||
            document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          ((event.shiftKey ? last : first) ?? root).focus();
        }
      }
    }
    document.addEventListener("focusin", focus);
    document.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("focusin", focus);
      document.removeEventListener("keydown", keyboard);
      const restore = top();
      layers.splice(layers.indexOf(root), 1);
      if (restore && previous?.isConnected && !root.contains(previous)) previous.focus({preventScroll:true});
    };
  }, [open]);
  return ref;
}
