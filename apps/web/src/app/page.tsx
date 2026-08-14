"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiFetch, formatDate } from "../lib/api";
import { platformLabels, statusLabels, type Account, type Content, type Task } from "../lib/types";

export default function Dashboard() {
  const [contents, setContents] = useState<Content[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [health, setHealth] = useState<{ executionMode: string }>();
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      apiFetch<Content[]>("/contents"),
      apiFetch<Task[]>("/tasks"),
      apiFetch<Account[]>("/accounts"),
      apiFetch<{ executionMode: string }>("/health"),
    ]).then(([contentData, taskData, accountData, healthData]) => {
      setContents(contentData);
      setTasks(taskData);
      setAccounts(accountData);
      setHealth(healthData);
    }).catch((reason) => setError(reason.message));
  }, []);

  const stats = useMemo(() => ({
    originals: contents.length,
    ready: contents.filter((content) => content.status === "AWAITING_REVIEW").length,
    awaitingManual: tasks.filter((task) => task.status === "AWAITING_MANUAL").length,
    published: tasks.filter((task) => task.status === "PUBLISHED").length,
  }), [contents, tasks]);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <span className="overline">Original-first workflow</span>
          <h1>讓作品去到每個平台，<br />仍然清楚它從哪裡來。</h1>
          <p>從無水印原始母版開始，完成權利確認、規格適配、審核與發布；每個平台版本都保留可驗證的原創追溯鏈。</p>
        </div>
        <Link className="button" href="/library#new">＋ 匯入原創視頻</Link>
      </div>

      {error && <div className="notice error">無法連接本地 API：{error}</div>}
      <div className="grid cols-4">
        <div className="card stat-card"><span>原創母版</span><strong>{stats.originals}</strong><small>全部可追溯素材</small></div>
        <div className="card stat-card"><span>等待審核</span><strong>{stats.ready}</strong><small>平台版本已生成</small></div>
        <div className="card stat-card"><span>人工發布</span><strong>{stats.awaitingManual}</strong><small>任務包等待處理</small></div>
        <div className="card stat-card"><span>發布完成</span><strong>{stats.published}</strong><small>{accounts.length} 個已登記帳號</small></div>
      </div>

      <div className="section-title"><h2>原創發布鏈路</h2><span className="badge">{health?.executionMode ?? "載入中"} 模式</span></div>
      <div className="card pipeline">
        {[
          ["01", "原始母版", "SHA-256 與拍攝資訊"],
          ["02", "權利確認", "本人拍攝、剪輯、持權"],
          ["03", "規格適配", "豎屏、橫屏與封面"],
          ["04", "審核排期", "逐平台預覽與覆蓋"],
          ["05", "發布追蹤", "API 或官方客戶端"],
        ].map(([number, title, detail]) => (
          <div className="pipeline-step" key={number}>
            <div className="step-number">{number}</div><strong>{title}</strong><small>{detail}</small>
          </div>
        ))}
      </div>

      <div className="section-title"><h2>最近發布任務</h2><Link href="/tasks">查看全部 →</Link></div>
      <div className="card table-wrap">
        {tasks.length === 0 ? <div className="empty"><strong>還沒有發布任務</strong>原創視頻通過審核並排期後會出現在這裡。</div> : (
          <table>
            <thead><tr><th>作品</th><th>平台</th><th>帳號</th><th>狀態</th><th>更新時間</th></tr></thead>
            <tbody>{tasks.slice(0, 7).map((task) => (
              <tr key={task.id}>
                <td className="title-cell"><strong>{task.batch?.content.title}</strong><small>{task.batch?.content.editVersion}</small></td>
                <td>{platformLabels[task.platform]}</td>
                <td>{task.account?.displayName}</td>
                <td><span className={`badge ${task.status}`}>{statusLabels[task.status] ?? task.status}</span></td>
                <td>{formatDate(task.updatedAt)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}

