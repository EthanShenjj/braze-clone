"use client";

import { MessageField, SubscriptionGroupField, type MessageEditorProps } from "./message-controls";

export default function KakaoCampaignEditor(props: MessageEditorProps) {
  const { draft, update, openTest } = props;
  const values = (draft.config?.channelValues ?? {}) as Record<string, unknown>;
  const setValue = (key: string, value: string) =>
    update({ config: { ...draft.config, channelValues: { ...values, [key]: value } } });
  const variables = values.kakaoTemplateVariables;
  return <section className="channel-panel"><h3>KakaoTalk message</h3><p>Use a template configured in the delivery gateway.</p>
    <SubscriptionGroupField {...props} channel="KakaoTalk"/>
    <MessageField label="Template ID"><input value={String(values.kakaoTemplateId ?? "")}
      onChange={event => setValue("kakaoTemplateId", event.target.value)}/></MessageField>
    <MessageField label="Template variables (JSON)"><textarea value={typeof variables === "string" ? variables : JSON.stringify(variables ?? {}, null, 2)}
      onChange={event => setValue("kakaoTemplateVariables", event.target.value)}/></MessageField>
    {openTest && <button type="button" className="secondary" onClick={() => openTest()}>Test message</button>}
  </section>;
}
