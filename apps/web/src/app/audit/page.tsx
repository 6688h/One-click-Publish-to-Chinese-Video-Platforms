"use client";

import { useEffect, useState } from "react";
import { apiFetch, formatDate } from "../../lib/api";

type Audit = { id: string; entityType: string; entityId: string; action: string; actor: string; actorRole: string; details?: unknown; createdAt: string };

export default function AuditPage() {
  const [events, setEvents] = useState<Audit[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { apiFetch<Audit[]>("/audit").then(setEvents).catch((reason) => setError(reason.message)); }, []);
  return <div className="page">
    <div className="page-header"><div><span className="overline">Traceability</span><h1>審計記錄</h1><p>母版入庫、原創權利確認、審核排期、發布與人工回填均不可默默發生。</p></div></div>
    {error && <div className="notice error">{error}</div>}
    <div className="card table-wrap">{events.length === 0 ? <div className="empty"><strong>尚無記錄</strong>開始匯入原創素材後會建立第一筆追溯事件。</div> : <table>
      <thead><tr><th>時間</th><th>事件</th><th>對象</th><th>操作者</th><th>摘要</th></tr></thead>
      <tbody>{events.map((event) => <tr key={event.id}><td>{formatDate(event.createdAt)}</td><td><span className="badge">{event.action}</span></td><td className="mono">{event.entityType}:{event.entityId.slice(0, 8)}</td><td>{event.actor}<br /><small>{event.actorRole}</small></td><td className="mono">{event.details ? JSON.stringify(event.details).slice(0, 140) : "—"}</td></tr>)}</tbody>
    </table>}</div>
  </div>;
}
