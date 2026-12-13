"use client";

import { useUiText } from "./ui-locale";
import { useEffect, useState, type ReactNode } from "react";
import type { WorkspaceFeatureScope } from "@/lib/workspace-feature-auth";

const sessionChange = "braze-workspace-feature-session";

export function WorkspaceFeatureSignIn({ workspaceId, requiredScope, children }: {
  workspaceId: string;
  requiredScope: WorkspaceFeatureScope;
  children: ReactNode;
}) {
  const t = useUiText();
  const [scopes, setScopes] = useState<WorkspaceFeatureScope[] | null>(null);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const endpoint = "/api/workspace-feature-access";
  const scopeUrl = endpoint + "?" + new URLSearchParams({ workspaceId });

  useEffect(() => {
    const controller = new AbortController();
    setScopes(null);
    setError("");
    let requestNumber = 0;
    const refresh = () => {
      const request = ++requestNumber;
      void fetch(scopeUrl, { signal: controller.signal, cache: "no-store" })
        .then(response => response.json())
        .then(result => { if (!controller.signal.aborted && request === requestNumber) setScopes(result.scopes ?? []); })
        .catch(() => { if (!controller.signal.aborted && request === requestNumber) setScopes([]); });
    };
    refresh();
    window.addEventListener(sessionChange, refresh);
    return () => { controller.abort(); window.removeEventListener(sessionChange, refresh); };
  }, [scopeUrl]);

  if (scopes?.includes(requiredScope)) return children;
  if (scopes === null) return <p role="status">{t("Checking workspace access…")}</p>;
  return <form className="workspace-sign-in" onSubmit={async event => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      });
      const session = await response.json();
      if (!response.ok) throw new Error(session.error ?? "Sign-in failed.");
      setToken("");
      window.dispatchEvent(new Event(sessionChange));
      const access = await fetch(scopeUrl, { cache: "no-store" }).then(value => value.json());
      setScopes(access.scopes ?? []);
      if (!access.scopes?.includes(requiredScope)) throw new Error("This token does not grant access to this workspace feature.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }}>
    <label>{t("Workspace access token")} <input type="password" autoComplete="off" required value={token} onChange={event => setToken(event.target.value)}/></label>
    <button type="submit" disabled={busy}>{t(busy ? "Signing in…" : "Sign in")}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
