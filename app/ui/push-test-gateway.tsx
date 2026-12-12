"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, Empty, Notice, requestJson, styles } from "./workspace-kit";

type Attempt = { id: string; owner_id: string; user_id: string; app_name: string | null; platform: string; status: string };
type Snapshot = { enabled: boolean; deliveries: Attempt[] };

export default function PushTestGateway({ workspaceId }: { workspaceId: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await requestJson<Snapshot>(`/api/push/test-gateway?${new URLSearchParams({ workspaceId })}`, { signal });
      if (!signal?.aborted) { setSnapshot(data); setError(""); }
    } catch (error) { if (!signal?.aborted) setError(error instanceof Error ? error.message : "Unable to load test deliveries."); }
  }, [workspaceId]);
  useEffect(() => { const controller = new AbortController(); void reload(controller.signal); return () => controller.abort(); }, [reload]);
  const receipt = async (attemptId: string, type: string) => {
    setBusy(true);
    try {
      await requestJson("/api/push/test-gateway", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, attemptId, type, eventId: crypto.randomUUID() }) });
      await reload();
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to record the receipt."); }
    finally { setBusy(false); }
  };
  return <Card title="Local Push test gateway" actions={<button type="button" className="secondary" onClick={() => void reload()}>Refresh</button>}>
    {error && <Notice error>{error}</Notice>}
    {snapshot?.enabled === false && <Empty>Set PUSH_TEST_GATEWAY_ENABLED=true in the development server to use test devices.</Empty>}
    {snapshot?.enabled && (snapshot.deliveries.length ? <div className={styles.tableWrap}><table>
      <thead><tr><th>User</th><th>Application</th><th>Message</th><th>Status</th><th>Simulate receipt</th></tr></thead>
      <tbody>{snapshot.deliveries.map(row => <tr key={row.id}><td>{row.user_id}</td><td>{row.app_name ?? "Archived app"} ({row.platform})</td>
        <td>{row.owner_id}</td><td>{row.status}</td><td>{(row.status === "accepted" ? ["delivered","failed"] : row.status === "delivered" ? ["opened"] : []).map(type =>
          <button type="button" key={type} className="secondary small" disabled={busy} onClick={() => void receipt(row.id,type)}>{type}</button>)}</td></tr>)}</tbody>
    </table></div> : <Empty>Register a test device through the SDK and send a Push message to see it here.</Empty>)}
  </Card>;
}
