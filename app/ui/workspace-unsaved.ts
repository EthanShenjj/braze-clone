"use client";
import { translate, normalizeLocale } from "@/lib/i18n";
import { useEffect } from "react";
import { registerUnsavedNavigation } from "@/lib/unsaved-navigation";
export function confirmDiscard() {
  return window.confirm(translate(normalizeLocale(document.documentElement.lang), "Discard your unsaved changes?"));
}

export function useUnsavedChanges(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const release = registerUnsavedNavigation(action => { if (confirmDiscard()) action(); });
    window.addEventListener("beforeunload", unload);
    return () => { window.removeEventListener("beforeunload", unload); release(); };
  }, [dirty]);
}
