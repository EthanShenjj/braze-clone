"use client";

import { useCallback, useEffect, useState } from "react";
import { FormField, Notice, Tabs, requestJson, styles, type WorkspaceRow } from "./workspace-kit";

type History = { agent: WorkspaceRow; versions: WorkspaceRow[]; runs: WorkspaceRow[]; canEdit: boolean };
const tabs = ["Test", "Run history", "Version history"];

export default function AgentInspection({ agent, workspaceId, onChange }: {
  agent: WorkspaceRow; workspaceId: string; onChange: () => void;
}) {
  const url = "/api/agent-console/" + encodeURIComponent(agent.id) + "?" + new URLSearchParams({ workspaceId });
  const [history, setHistory] = useState<History>();
  const [tab, setTab] = useState(tabs[0]);
  const [sample, setSample] = useState("{\n  \"example\": \"Welcome a new customer\"\n}");
  const [mode, setMode] = useState("sample");
  const [version, setVersion] = useState("");
  const [selectedRun, setSelectedRun] = useState<WorkspaceRow>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await requestJson<History>(url, { signal });
      if (!signal?.aborted) setHistory(result);
    } catch (error) {
      if (!signal?.aborted) setError(error instanceof Error ? error.message : "Could not load the agent.");
    }
  }, [url]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function submit(action: "test" | "restore") {
    if (!history) return;
    setPending(true);
    setError("");
    try {
      const result = await requestJson<WorkspaceRow>(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, expectedUpdatedAt: history.agent.updatedAt, versionId: version || undefined,
          ...(action === "test" ? { mode, sample: JSON.parse(sample) } : {}) }),
      });
      if (action === "test") setSelectedRun(result);
      else { setVersion(""); onChange(); }
      await load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not complete the action.");
    } finally { setPending(false); }
  }

  const snapshot = history?.versions.find(row => row.id === version)?.data.snapshot as Record<string, unknown> | undefined;
  return <div className={styles.form}>
    <Tabs values={tabs} value={tab} onChange={setTab}/>
    {error && <Notice error>{error}</Notice>}
    {!history && !error && <p role="status">Loading agent history…</p>}
    {history && tab !== "Run history" && <FormField label="Version">
      <select value={version} disabled={pending} onChange={event => setVersion(event.target.value)}>
        <option value="">Current draft</option>
        {history.versions.map(row => <option key={row.id} value={row.id}>
          {new Date(row.updatedAt).toLocaleString()} · {row.status}{row.id === history.agent.data.publishedAgentVersionId ? " · Published" : ""}
        </option>)}
      </select>
    </FormField>}
    {history && tab === "Test" && <>
      <FormField label="Sample JSON" help="Use synthetic inputs. Runs retain a redacted sample and output.">
        <textarea value={sample} maxLength={12000} onChange={event => setSample(event.target.value)}/>
      </FormField>
      <FormField label="Execution mode"><select value={mode} onChange={event => setMode(event.target.value)}>
        <option value="sample">Simulate with sample data</option><option value="provider">Use workspace model</option>
      </select></FormField>
      <div><button type="button" className="primary" disabled={pending || !history.canEdit} onClick={() => void submit("test")}>{pending ? "Running…" : "Run test"}</button></div>
    </>}
    {history && tab === "Run history" && (history.runs.length ?
      <ul>{history.runs.map(row => <li key={row.id}><button type="button" className="link-button" onClick={() => setSelectedRun(row)}>
        {new Date(row.updatedAt).toLocaleString()} · {String(row.data.source)} · {row.status}
      </button></li>)}</ul> : <p>No recorded runs.</p>)}
    {tab !== "Version history" && selectedRun && <section>
      <h3>{selectedRun.status} · {String(selectedRun.data.durationMs)} ms</h3>
      {selectedRun.data.error != null && <Notice error>{String(selectedRun.data.error)}</Notice>}
      <pre className={styles.code}>{JSON.stringify({
        version: selectedRun.data.versionId, input: selectedRun.data.input, output: selectedRun.data.output,
      }, null, 2)}</pre>
    </section>}
    {history && tab === "Version history" && (snapshot ? <>
      <div className={styles.grid}>
        {[["Selected version", snapshot], ["Current draft", history.agent.data]].map(([label, value]) => {
          const data = value as Record<string, unknown>;
          return <section key={String(label)}><h3>{String(label)}</h3><pre className={styles.code}>{JSON.stringify({
            instructions: data.instructions, outputFields: data.outputFields, fallbackOutput: data.fallbackOutput,
          }, null, 2)}</pre></section>;
        })}
      </div>
      <div><button className="primary" type="button" disabled={pending || !history.canEdit} onClick={() => void submit("restore")}>Restore as draft</button></div>
    </> : <p>{history.versions.length ? "Select a saved version to compare it with the current draft." : "Save changes to record the first version."}</p>)}
  </div>;
}
