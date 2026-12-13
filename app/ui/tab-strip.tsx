"use client";
import type { KeyboardEvent, ReactNode } from "react";

export function navigateTabs(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > [role="tab"]:not(:disabled)'));
  const index = tabs.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case "ArrowRight": next = index + 1; break;
    case "ArrowLeft": next = index - 1; break;
    case "Home": next = 0; break;
    case "End": next = tabs.length - 1; break;
    default: return;
  }
  event.preventDefault();
  const target = tabs[(next + tabs.length) % tabs.length];
  target.focus();
  if (target.getAttribute("aria-selected") !== "true") target.click();
}

// Keep adjacent actions such as Add variant outside the tab list.
export function TabStrip({ label, children }: { label: string; children: ReactNode }) {
  return <div className="ui-tab-strip" role="tablist" aria-label={label} onKeyDown={navigateTabs}>{children}</div>;
}
