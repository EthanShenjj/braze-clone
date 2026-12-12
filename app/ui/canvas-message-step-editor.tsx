"use client";

import { useState } from "react";
import type { CanvasNode } from "@/lib/canvas-model";
import { canvasMessageChannels, canvasMessageConfigs, canvasMessageStepConfig, type CanvasMessageConfig } from "@/lib/canvas-message-channels";
import CanvasChannelEditor from "./canvas-channel-editor";
import CanvasSmsEditor from "./canvas-sms-editor";
import CanvasWhatsAppEditor from "./canvas-whatsapp-editor";
import {useUnsavedChanges} from "./workspace-unsaved";
import styles from "./canvas-channel-editor.module.css";

type Props = Pick<Parameters<typeof CanvasChannelEditor>[0], "node" | "canvasId" | "locale" | "workspaceId" | "connected" | "quietEnabled" | "onDone"> &
  Pick<Parameters<typeof CanvasSmsEditor>[0], "groups" | "testAvailable">;

export default function CanvasMessageStepEditor({ node, groups, testAvailable, onDone, ...common }: Props) {
  const [configs, setConfigs] = useState<CanvasMessageConfig[]>(() => canvasMessageConfigs(node.config));
  const [active, setActive] = useState(() => node.config?.channel ?? "");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [name, setName] = useState(node.label);
  useUnsavedChanges(name!==node.label||JSON.stringify(configs)!==JSON.stringify(canvasMessageConfigs(node.config)));
  const selected = configs.find(config => config.channel === active);
  const missing = canvasMessageChannels.filter(([channel]) => !configs.some(config => config.channel === channel));
  const withEdits = (config: CanvasMessageConfig) => {
    if (!config.channel) return configs;
    return selected ? configs.map(item => item.channel === active ? config : item) : [...configs, config];
  };
  const select = (channel: string, config: CanvasMessageConfig, label = name) => {
    const saved = withEdits(config);
    setConfigs(saved.some(item => item.channel === channel) ? saved : [...saved, {
      channel,
      ...(channel === "sms" ? { subscriptionGroupId: groups.find(group => group.channel === "SMS")?.id } : {}),
    }]);
    setName(label);
    setActive(channel);
  };
  const finish = (config: CanvasMessageConfig, label = name) => onDone(canvasMessageStepConfig(withEdits(config),node.config),label);
  const controls = (config: CanvasMessageConfig, label = name) => configs.length > 0 ? (
    <div className={styles.channelControls}>
      <h4>Channels</h4>
      <div className={styles.channelList} role="group" aria-label="Message channels">
        {configs.map(item => <button key={item.channel} type="button" aria-pressed={item.channel === active}
          onClick={() => item.channel && item.channel !== active && select(item.channel, config, label)}>
          {canvasMessageChannels.find(([value]) => value === item.channel)?.[1] ?? item.channel}
        </button>)}
        {missing.length > 0 && !node.config?.linkedCampaignId && <button type="button" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add channel</button>}
        {configs.length > 1 && <button type="button" onClick={() => setRemoving(true)}>Remove selected channel</button>}
        {node.config?.linkedCampaignId && <p>Unlink the Campaign in step details to add channels.</p>}
        {adding && <fieldset className={styles.channelChoices}><legend>Choose a channel</legend>
          {missing.map(([id, title]) => <button type="button" key={id} onClick={() => {
            select(id, config, label);
            setAdding(false);
          }}>{title}</button>)}
        </fieldset>}
        {removing && <div role="group" aria-label="Confirm channel removal" className={styles.channelChoices}>
          <span>Remove this channel and its message configuration?</span>
          <button type="button" onClick={() => setRemoving(false)}>Cancel</button>
          <button type="button" onClick={() => {
            const remaining = configs.filter(item => item.channel !== active);
            setConfigs(remaining);
            setName(label);
            setActive(remaining[0].channel!);
            setRemoving(false);
          }}>Remove channel</button>
        </div>}
      </div>
    </div>
  ) : null;
  const editorNode = {...node,label:name,config:selected ?? node.config};
  if (active === "whatsapp") return <CanvasWhatsAppEditor key={active} {...common} node={editorNode} testAvailable={testAvailable} channelControls={controls} onDone={finish}/>;
  if (!active || active === "sms") return <CanvasSmsEditor key={active} {...common} node={editorNode} groups={groups} testAvailable={testAvailable} channelControls={controls} onDone={finish} onOtherChannel={(channel,config) => select(channel,config??{})}/>;
  return <CanvasChannelEditor key={active} {...common} node={editorNode} channelControls={controls} onDone={finish} onChannel={select}/>;
}
