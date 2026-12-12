"use client";

import { useState } from "react";
import type { CanvasNode } from "@/lib/canvas-model";
import { canvasMessageConfigs } from "@/lib/canvas-message-channels";
import { Modal, styles } from "./workspace-kit";

export function CanvasStepPriority({nodes, close, apply}: {
  nodes: CanvasNode[]; close: () => void; apply: (orderedIds: string[]) => void;
}) {
  const [rows, setRows] = useState(() => nodes.flatMap(node => {
    const message = canvasMessageConfigs(node.config).find(channel => channel.channel === "iam");
    if (!message) return [];
    const delivery = message.delivery as {iamOrder?: number} | undefined;
    return [{id: node.id, label: node.label, order: delivery?.iamOrder ?? 0}];
  }).sort((a, b) => a.order - b.order));
  function move(id: string, to: number) {
    setRows(current => {
      const from = current.findIndex(row => row.id === id);
      if (from < 0 || to < 0 || to >= current.length || from === to) return current;
      const next = [...current];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  }
  return <Modal title="In-app message order" onClose={close}>
    <p>Earlier messages have priority within the same priority level.</p>
    <ol>{rows.map((row, index) => <li key={row.id} draggable
      onDragStart={event => event.dataTransfer.setData("text/plain", row.id)}
      onDragOver={event => event.preventDefault()}
      onDrop={event => {event.preventDefault(); move(event.dataTransfer.getData("text/plain"), index);}}>
      <div className={styles.toolbar}><span>{row.label}</span>
        <button className="secondary small" aria-label={`Move ${row.label} up`} disabled={index === 0} onClick={() => move(row.id, index - 1)}>↑</button>
        <button className="secondary small" aria-label={`Move ${row.label} down`} disabled={index === rows.length - 1} onClick={() => move(row.id, index + 1)}>↓</button>
      </div>
    </li>)}</ol>
    <button className="primary" onClick={() => apply(rows.map(row => row.id))}>Apply sort</button>
  </Modal>;
}
