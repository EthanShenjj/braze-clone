"use client";

import { navigateTabs } from "./tab-strip";
import { useState } from "react";
import { Eye, Info, MessageCircle, X } from "lucide-react";
import type { Locale } from "@/lib/i18n";
import styles from "./audience-supporting-workspaces.module.css";
import FullLiveManageAudienceWorkspace from "./audience-manage-workspace";

type SupportingProps = { locale?: Locale; notify?: (message: string) => void; onOpenWorkspace?: () => void };

function EmptyRecordsIllustration() {
  return <img className={styles.recordsIllustration} src="/braze-audience/empty-records.svg" alt=""/>;
}

function PermissionIllustration() {
  return <img className={styles.permissionIllustration} src="/braze-audience/no-permissions.svg" alt=""/>;
}

export function FullImportUsersWorkspace({ onOpenWorkspace }: SupportingProps) {
  const [tour, setTour] = useState(true);
  return <section className={`${styles.page} ${styles.importPage}`}>
    <div className={styles.importPermission}><PermissionIllustration/><h2>You need &quot;View Import Users&quot; or &quot;Import Users&quot; permission to access the page.</h2><p>Contact your company&apos;s administrator to update your permission</p></div>
    {tour && <aside className={styles.importTour} aria-label="Upload data in the live workspace"><button className={styles.tourClose} aria-label="Close" onClick={() => setTour(false)}><X size={21}/></button><h2>Upload data in the live workspace</h2><p>CSV uploads are only supported in the live workspace. Switch to your live workspace to start exploring Braze with your own data.</p><button className={styles.tourDone} onClick={() => { setTour(false); onOpenWorkspace?.(); }}>Got it</button></aside>}
  </section>;
}

export function FullManageAudienceWorkspace({ notify }: SupportingProps) {
  return <FullLiveManageAudienceWorkspace notify={notify}/>;
}

export function DemoManageAudienceWorkspace({ notify }: SupportingProps) {
  const [tab, setTab] = useState<"Merge users" | "Delete users">("Merge users");
  return <section className={`${styles.page} ${styles.managePage}`}>
    <h1>Manage Audience</h1>
    <div className={styles.feedback}><MessageCircle size={18}/><span>Have feedback on this feature?</span><button onClick={() => notify?.("Contact your Braze representative to share feedback on Manage Audience.")}>Send us your thoughts</button></div>
    <div className={styles.tabs} role="tablist" onKeyDown={navigateTabs} aria-label="Manage Audience">{(["Merge users", "Delete users"] as const).map(value => <button role="tab" aria-selected={tab === value} tabIndex={tab === value ? 0 : -1} key={value} onClick={() => setTab(value)}>{value}</button>)}</div>
    {tab === "Merge users" ? <section className={styles.mergeCard}>
      <div className={styles.cardTitle}><h2>Merge users</h2><span className={styles.viewOnly}><Eye size={13}/>View only</span></div>
      <p className={styles.muted}>Merges and previews from the last 30 days are listed</p>
      <h3 className={styles.noResultsTitle}>No Results Found</h3>
      <table className={styles.mergeTable}><thead><tr><th aria-label="Details"/><th>Run date <Info size={11}/></th><th>Requester</th><th>Type</th><th>Status <Info size={11}/></th><th>Profiles<br/>previewed <Info size={11}/></th><th>Profiles<br/>merged <Info size={11}/></th></tr></thead><tbody><tr><td colSpan={7}><div className={styles.noRecords}><EmptyRecordsIllustration/><strong>No results found</strong></div></td></tr></tbody></table>
    </section> : <section className={styles.permission} role="tabpanel"><PermissionIllustration/><h2>You need &quot;View User Deletion Records&quot; permissions to access this page</h2><p>Contact your company&apos;s administrator to update your permission.</p></section>}
  </section>;
}
