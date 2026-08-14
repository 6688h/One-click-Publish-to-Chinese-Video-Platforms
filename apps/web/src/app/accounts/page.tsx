"use client";

import { FormEvent, useEffect, useState } from "react";
import { API_URL, apiFetch, formatDate } from "../../lib/api";
import { platformLabels, type Account, type Platform } from "../../lib/types";

export default function AccountsPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const load = () => apiFetch<Account[]>("/accounts").then(setAccounts).catch((reason) => setError(reason.message));
  useEffect(() => { void load(); }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    const data = new FormData(event.currentTarget);
    try {
      await apiFetch("/accounts", { method: "POST", body: JSON.stringify(Object.fromEntries(data)) });
      setMessage("平台帳號已建立。自動平台仍需完成官方 OAuth 才會啟用真實發布。");
      event.currentTarget.reset(); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }

  function oauth(account: Account) {
    window.location.href = `${API_URL}/oauth/${account.platform}/start?accountId=${encodeURIComponent(account.id)}`;
  }

  return <div className="page">
    <div className="page-header"><div><span className="overline">Owned accounts only</span><h1>平台帳號</h1><p>只連接你本人控制或獲得明確授權的帳號。系統不保存密碼或 Cookie。</p></div></div>
    {error && <div className="notice error" style={{ marginBottom: 14 }}>{error}</div>}
    {message && <div className="notice success" style={{ marginBottom: 14 }}>{message}</div>}
    <div className="grid cols-3">
      {accounts.map((account) => <div className="card pad" key={account.id}>
        <div className="section-title" style={{ marginTop: 0 }}><h2>{platformLabels[account.platform]}</h2><span className={`badge ${account.enabled ? "success" : ""}`}>{account.enabled ? "已啟用" : "已停用"}</span></div>
        <div className="title-cell"><strong>{account.displayName}</strong><small>{account.mode === "AUTO" ? "官方 API 模式" : "官方客戶端任務包"}</small></div>
        <div className="content-meta" style={{ gridTemplateColumns: "1fr 1fr", marginTop: 16 }}><div className="meta"><span>OAuth</span><strong>{account.hasCredentials ? "已授權" : "未授權"}</strong></div><div className="meta"><span>到期</span><strong>{formatDate(account.tokenExpiresAt)}</strong></div></div>
        {account.mode === "AUTO" && <button className={`button ${account.hasCredentials ? "secondary" : ""}`} style={{ marginTop: 16 }} onClick={() => oauth(account)}>{account.hasCredentials ? "重新授權" : "連接官方帳號"}</button>}
      </div>)}
    </div>
    <form className="card form-card" onSubmit={create} style={{ marginTop: 20 }}>
      <div className="section-title" style={{ marginTop: 0 }}><h2>新增自有帳號</h2></div>
      <div className="form-grid">
        <div className="field"><label>平台</label><select name="platform" defaultValue="DOUYIN">{(Object.keys(platformLabels) as Platform[]).map((platform) => <option value={platform} key={platform}>{platformLabels[platform]}</option>)}</select></div>
        <div className="field"><label>顯示名稱</label><input name="displayName" required placeholder="例如：我的旅行帳號" /></div>
        <div className="field"><label>發布模式</label><select name="mode" defaultValue="AUTO"><option value="AUTO">官方 API（未配置時自動降級）</option><option value="MANUAL">官方客戶端任務包</option></select></div>
        <div className="field"><label>平台帳號 ID（可選）</label><input name="externalAccountId" placeholder="OAuth 後通常會自動填入" /></div>
      </div>
      <button className="button" style={{ marginTop: 18 }}>新增帳號</button>
    </form>
  </div>;
}

