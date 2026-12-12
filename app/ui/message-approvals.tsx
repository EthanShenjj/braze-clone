"use client";

import { useCallback, useEffect, useState } from "react";
import { approvalStatus, messageApprovalSections, type ApprovalEntity, type SectionDecisions } from "@/lib/message-approval-sections";
import { Card, Modal, Notice, requestJson, styles } from "./workspace-kit";

type Summary = {required: boolean; canApprove: boolean; fingerprint: string; revision: string | null; sections: SectionDecisions};
export function MessageApprovals({entity, id, workspaceId, dirty, revision, onGate}: {
  entity: ApprovalEntity; id: string; workspaceId: string; dirty: boolean; revision: string; onGate: (blocked: boolean) => void;
}) {
  const query = new URLSearchParams({entity, id, workspaceId});
  const url = "/api/message-approvals?" + query;
  const [summary, setSummary] = useState<Summary>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [rejection, setRejection] = useState("");
  const [comment, setComment] = useState("");
  const load = useCallback((signal?: AbortSignal) => {
    setSummary(undefined);
    setError("");
    void requestJson<Summary>(url, {signal}).then(result => {if (!signal?.aborted) setSummary(result);})
      .catch(cause => {if (!signal?.aborted) setError(cause.message);});
  }, [url]);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, revision]);
  useEffect(() => {
    onGate(!summary || summary.required && (dirty || approvalStatus(entity, summary.sections) !== "Approved"));
  }, [summary, dirty, entity, onGate]);
  async function decide(section: string, status: "Approved" | "Rejected") {
    if (!summary || busy || dirty) return;
    setBusy(true);
    setError("");
    try {
      const result = await requestJson<Summary>("/api/message-approvals", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({entity, id, workspaceId, section, status, comment: status === "Rejected" ? comment : "",
          revision: summary.revision, fingerprint: summary.fingerprint}),
      });
      setSummary(result);
      setRejection("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the decision.");
    } finally {
      setBusy(false);
    }
  }
  if (summary && !summary.required) return null;
  return <Card title="Section approvals">
    {error && <Notice error>{error} <button className="link-button" onClick={() => load()}>Refresh</button></Notice>}
    {dirty && <Notice>Save the current draft to review sections.</Notice>}
    {!summary && !error && <p role="status">Loading approval status…</p>}
    {summary && <div className={styles.tableWrap}><table>
      <thead><tr><th>Section</th><th>Status</th><th>Decision</th><th>Actions</th></tr></thead>
      <tbody>{messageApprovalSections[entity].map(section => {
        const decision = summary.sections[section];
        const disabled = dirty || busy || !summary.canApprove;
        return <tr key={section}><th scope="row">{section}</th><td>{dirty ? "Pending approval" : decision?.status ?? "Pending approval"}</td>
          <td>{!dirty && decision && <>{decision.reviewedBy} · {new Date(decision.reviewedAt).toLocaleString()}{decision.comment && <p>{decision.comment}</p>}</>}</td>
          <td><div className={styles.rowActions}><button className="secondary small" disabled={disabled} onClick={() => void decide(section, "Approved")}>Approve</button>
          <button className="secondary small" disabled={disabled} onClick={() => {setComment("");setRejection(section);}}>Reject</button></div></td></tr>;
      })}</tbody>
    </table></div>}
    {rejection && <Modal title={`Reject ${rejection}`} onClose={() => {if (!busy) setRejection("");}}>
      <label>Reason<textarea aria-label="Rejection reason" value={comment} maxLength={2000} onChange={event => setComment(event.target.value)} /></label>
      {error && <Notice error>{error}</Notice>}
      <button className="primary" disabled={busy || !comment.trim()} onClick={() => void decide(rejection, "Rejected")}>Save rejection</button>
    </Modal>}
  </Card>;
}
