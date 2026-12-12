import type { DatabaseSync } from "node:sqlite";

export function warehouseMembershipSQL(db: DatabaseSync, workspaceId: string, id: string, values: (string | number)[]) {
  if (!id.startsWith("whm_")) return undefined;
  const source = warehouseMembershipOptions(db, workspaceId).find(row => row.id === id);
  if (!source) throw new Error("Choose an available warehouse membership from this workspace.");
  values.push(workspaceId, id);
  return `EXISTS(SELECT 1 FROM workspace_data_members member
    WHERE member.workspace_id=? AND member.config_id=? AND member.user_id=u.id)`;
}

export function warehouseMembershipOptions(db: DatabaseSync, workspaceId: string) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_data_configs'").get()) return [];
  return db.prepare(`SELECT id,name FROM workspace_data_configs
    WHERE workspace_id=? AND membership_ready=1 AND
      (kind='extension' OR kind='connected' AND json_extract(config_json,'$.mode')='membership') ORDER BY name,id`)
    .all(workspaceId) as { id: string; name: string }[];
}
