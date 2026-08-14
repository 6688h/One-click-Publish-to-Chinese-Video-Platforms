"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { apiFetch, formatDate } from "../../../lib/api";
import { platformLabels, statusLabels, type Account, type Content, type Platform } from "../../../lib/types";

type Override = { title?: string; description?: string; topics?: string; declareOriginal: boolean };

function localDateTime(minutesFromNow = 10) {
  const value = new Date(Date.now() + minutesFromNow * 60_000);
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export default function ContentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [content, setContent] = useState<Content>();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const [scheduledAt, setScheduledAt] = useState(localDateTime());
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => Promise.all([apiFetch<Content>(`/contents/${id}`), apiFetch<Account[]>("/accounts")])
    .then(([contentData, accountData]) => {
      setContent(contentData);
      setAccounts(accountData.filter((account) => account.enabled));
      if (!selected.length) setSelected(accountData.filter((account) => account.enabled).map((account) => account.id));
    }).catch((reason) => setError(reason.message));

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (content?.status === "PROCESSING") void load();
    }, 5_000);
    return () => clearInterval(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, content?.status]);

  const ready = content?.status === "AWAITING_REVIEW";
  const rightsOk = Boolean(content?.rightsConfirmedAt && !content.missingRights?.length);
  const variants = useMemo(() => Object.fromEntries((content?.variants ?? []).map((variant) => [variant.kind, variant])), [content]);

  function toggleAccount(accountId: string) {
    setSelected((current) => current.includes(accountId) ? current.filter((id) => id !== accountId) : [...current, accountId]);
  }

  function setOverride(accountId: string, patch: Partial<Override>) {
    setOverrides((current) => {
      const previous = current[accountId];
      return {
        ...current,
        [accountId]: {
          ...previous,
          ...patch,
          declareOriginal: patch.declareOriginal ?? previous?.declareOriginal ?? true,
        },
      };
    });
  }

  async function schedule(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      await apiFetch(`/contents/${id}/schedule`, {
        method: "POST",
        body: JSON.stringify({
          scheduledAt: new Date(scheduledAt).toISOString(),
          targets: selected.map((accountId) => {
            const override = overrides[accountId];
            return {
              accountId,
              metadataOverride: override ? {
                title: override.title || undefined,
                description: override.description || undefined,
                topics: override.topics ? override.topics.split(",").map((item) => item.trim()).filter(Boolean) : undefined,
                declareOriginal: override.declareOriginal,
              } : { declareOriginal: true },
            };
          }),
        }),
      });
      setMessage("內容已完成審核並排期。到達時間後，系統會逐平台獨立分發。");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(false); }
  }

  async function download(kind: string) {
    try {
      const result = await apiFetch<{ url: string }>(`/contents/${id}/variants/${kind}/download`);
      window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }

  if (!content) return <div className="page"><div className={error ? "notice error" : "notice"}>{error || "正在載入作品…"}</div></div>;

  return (
    <div className="page">
      <div className="page-header">
        <div><Link className="overline" href="/library">← 返回原創素材庫</Link><h1>{content.title}</h1><p>{content.description || "未填寫作品描述"}</p></div>
        <span className={`badge ${content.status}`}>{statusLabels[content.status] ?? content.status}</span>
      </div>

      <div className="grid cols-2">
        <section className="card pad">
          <div className="section-title" style={{ marginTop: 0 }}><h2>原始母版與追溯</h2><span className="badge success">本人原創</span></div>
          <div className="content-meta">
            <div className="meta"><span>文件</span><strong>{content.masterAsset.sourceFileName}</strong></div>
            <div className="meta"><span>剪輯版本</span><strong>{content.editVersion}</strong></div>
            <div className="meta"><span>畫面</span><strong>{content.masterAsset.width ?? "?"} × {content.masterAsset.height ?? "?"}</strong></div>
            <div className="meta"><span>拍攝設備</span><strong>{content.masterAsset.captureDevice ?? "未記錄"}</strong></div>
          </div>
          <div className="field" style={{ marginTop: 16 }}><label>母版 SHA-256</label><div className="notice mono">{content.masterAsset.sha256}</div></div>
          <div className={rightsOk ? "notice success" : "notice error"} style={{ marginTop: 14 }}>
            {rightsOk ? `原創與權利聲明已由 ${content.rightsConfirmedBy} 於 ${formatDate(content.rightsConfirmedAt)} 確認。` : `權利確認不完整：${content.missingRights?.join("、")}`}
          </div>
        </section>

        <section className="card pad">
          <div className="section-title" style={{ marginTop: 0 }}><h2>平台成品預覽</h2><span>{content.variants.length}/3</span></div>
          {content.status === "PROCESSING" && <div className="notice">FFmpeg 正在生成豎屏、B站和封面版本，本頁會自動刷新。</div>}
          <div className="grid" style={{ marginTop: 12 }}>
            {["SHORT_VERTICAL", "BILIBILI_STANDARD", "COVER"].map((kind) => (
              <div className="platform-choice" key={kind}>
                <div style={{ flex: 1 }}><strong>{kind === "SHORT_VERTICAL" ? "短視頻 1080×1920" : kind === "BILIBILI_STANDARD" ? "B站原比例版本" : "1080×1440 封面"}</strong><small>{variants[kind] ? `${Math.round(Number(variants[kind].sizeBytes) / 1024 / 1024 * 10) / 10} MB · ${variants[kind].sha256.slice(0, 12)}…` : "尚未生成"}</small></div>
                <button className="button ghost" disabled={!variants[kind]} onClick={() => void download(kind)}>下載預覽</button>
              </div>
            ))}
          </div>
        </section>
      </div>

      <form className="card form-card" style={{ marginTop: 18 }} onSubmit={schedule}>
        <div className="section-title" style={{ marginTop: 0 }}><div><h2>逐平台審核與排期</h2><p style={{ color: "var(--muted)", fontSize: 12 }}>平台標題和描述可覆蓋，但所有版本仍指向同一原創母版。</p></div><span className="badge warning">北京時間</span></div>
        <div className="field" style={{ maxWidth: 360, marginBottom: 18 }}><label>開始提交時間</label><input type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} required /></div>
        <div className="grid cols-2">
          {accounts.map((account) => {
            const checked = selected.includes(account.id);
            const value = overrides[account.id] ?? { declareOriginal: true };
            return <div className="platform-choice" key={account.id}>
              <input type="checkbox" checked={checked} onChange={() => toggleAccount(account.id)} />
              <div style={{ flex: 1 }}>
                <strong>{platformLabels[account.platform]} · {account.displayName}</strong>
                <small>{account.mode === "AUTO" ? (account.hasCredentials ? "官方 API" : "未授權，將生成任務包") : "官方客戶端人工發布"}</small>
                {checked && <div className="platform-overrides">
                  <input placeholder={`平台標題（留空使用：${content.title}）`} value={value.title ?? ""} onChange={(event) => setOverride(account.id, { title: event.target.value })} />
                  <textarea placeholder="平台描述（留空使用公共描述）" value={value.description ?? ""} onChange={(event) => setOverride(account.id, { description: event.target.value })} />
                  <input placeholder="平台話題，逗號分隔" value={value.topics ?? ""} onChange={(event) => setOverride(account.id, { topics: event.target.value })} />
                  <label className="check"><input type="checkbox" checked={value.declareOriginal} onChange={(event) => setOverride(account.id, { declareOriginal: event.target.checked })} /><span>在平台允許且聲明真實時申報原創</span></label>
                </div>}
              </div>
            </div>;
          })}
        </div>
        {error && <div className="notice error" style={{ marginTop: 16 }}>{error}</div>}
        {message && <div className="notice success" style={{ marginTop: 16 }}>{message}</div>}
        <div className="toolbar" style={{ marginTop: 20 }}>
          <button className="button" disabled={!ready || !rightsOk || !selected.length || busy}>{busy ? "正在建立任務…" : "確認審核並排期"}</button>
          {!ready && <small style={{ color: "var(--muted)" }}>平台版本生成完成後才能排期。</small>}
        </div>
      </form>
    </div>
  );
}
