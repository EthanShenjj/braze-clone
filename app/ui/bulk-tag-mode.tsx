import type { BulkTagMode } from "@/lib/tag-model";

export default function BulkTagModeSelect({ value, count, change }: { value: BulkTagMode; count: number; change: (mode: BulkTagMode)=>void }) {
  return <label>Action for {count} selected <select aria-label="Bulk tag action" value={value} onChange={event=>change(event.target.value as BulkTagMode)}>
    <option value="add">Add selected tags</option>
    <option value="remove">Remove selected tags</option>
    <option value="replace">Replace all tags</option>
  </select></label>;
}
