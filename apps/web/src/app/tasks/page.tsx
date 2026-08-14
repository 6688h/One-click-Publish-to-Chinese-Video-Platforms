"use client";

import { FormEvent, useEffect, useState } from "react";
import { apiFetch, formatDate } from "../../lib/api";
import { platformLabels, statusLabels, type Task } from "../../lib/types";

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [urlByTask, setUrlByTask] = useState<Record<string, string>>({});
  const load = () => apiFetch<Task[]>("/tasks").then(setTasks).catch((reason) => setError(reason.message));
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 10_000); return () => clearInterval(timer); }, []);

  async function downloadPackage(id: string) {
    try { const result = await apiFetch<{ url: string }>(`/tasks/${id}/package`); window.open(result.url, "_blank", "noopener,noreferrer"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }

  async function complete(event: FormEvent, id: string) {
    event.preventDefault(); setError("");
    try {
      await apiFetch(`/tasks/${id}/manual-complete`, { method: "POST", body: JSON.stringify({ publishedUrl: urlByTask[id] }) });
      setMessage("已記錄人工發布結果，作品連結已納入追溯鏈。");
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }

  async function completeReview(event: FormEvent, id: string) {
    event.preventDefault(); setError("");
    try {
      await apiFetch(`/tasks/${id}/review-complete`, { method: "POST", body: JSON.stringify({ publishedUrl: urlByTask[id] }) });
      setMessage("已核對平台公開結果並記錄作品連結。");
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }

  async function retry(id: string) {
    try { await apiFetch(`/tasks/${id}/retry`, { method: "POST", body: "{}" }); setMessage("失敗任務已重新排入隊列。"); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }

  return <div className="page">
    <div className="page-header"><div><span className="overline">Distribution board</span><h1>發布任務</h1><p>每個平台獨立執行、重試與記錄；人工平台使用官方客戶端完成最後發布。</p></div></div>
    {error && <div className="notice error" style={{ marginBottom: 14 }}>{error}</div>}
    {message && <div className="notice success" style={{ marginBottom: 14 }}>{message}</div>}
    <div className="card table-wrap">
      {tasks.length === 0 ? <div className="empty"><strong>還沒有任務</strong>在作品詳情完成審核與排期後，任務會出現在這裡。</div> : <table>
        <thead><tr><th>作品與平台</th><th>排期</th><th>狀態</th><th>嘗試</th><th>結果 / 操作</th></tr></thead>
        <tbody>{tasks.map((task) => <tr key={task.id}>
          <td className="title-cell"><strong>{task.batch?.content.title}</strong><small>{platformLabels[task.platform]} · {task.account?.displayName}</small></td>
          <td>{formatDate(task.batch?.scheduledAt)}</td>
          <td><span className={`badge ${task.status}`}>{statusLabels[task.status] ?? task.status}</span>{task.errorMessage && <small style={{ display: "block", color: "var(--red)", marginTop: 5 }}>{task.errorMessage}</small>}</td>
          <td>{task.attempts}</td>
          <td>
            {task.status === "AWAITING_MANUAL" && <div className="toolbar">
              <button className="button secondary" onClick={() => void downloadPackage(task.id)}>下載任務包</button>
              <form className="toolbar" onSubmit={(event) => void complete(event, task.id)}><input style={{ padding: 9, border: "1px solid var(--line)", borderRadius: 8 }} type="url" required placeholder="發布後的作品連結" value={urlByTask[task.id] ?? ""} onChange={(event) => setUrlByTask((current) => ({ ...current, [task.id]: event.target.value }))} /><button className="button">完成</button></form>
            </div>}
            {task.status === "FAILED" && <button className="button danger" onClick={() => void retry(task.id)}>重試</button>}
            {task.publishedUrl && <a className="button secondary" href={task.publishedUrl} target="_blank" rel="noreferrer">打開作品 ↗</a>}
            {task.status === "PLATFORM_REVIEW" && <div>
              <span className="mono">{task.platformPostId || "等待平台返回 ID"}</span>
              <form className="toolbar" style={{ marginTop: 7 }} onSubmit={(event) => void completeReview(event, task.id)}><input style={{ padding: 9, border: "1px solid var(--line)", borderRadius: 8 }} type="url" required placeholder="審核通過後的作品連結" value={urlByTask[task.id] ?? ""} onChange={(event) => setUrlByTask((current) => ({ ...current, [task.id]: event.target.value }))} /><button className="button secondary">確認已公開</button></form>
            </div>}
          </td>
        </tr>)}</tbody>
      </table>}
    </div>
  </div>;
}
