"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { apiFetch, formatDate } from "../../lib/api";
import { statusLabels, type Content } from "../../lib/types";

const rights = [
  ["shotByOwner", "視頻由我本人拍攝"],
  ["editedByOwner", "視頻由我本人剪輯"],
  ["publishingRightsOwned", "我擁有完整發布權"],
  ["musicCleared", "背景音樂使用權已確認"],
  ["portraitCleared", "出鏡人物肖像權已確認"],
  ["locationCleared", "拍攝場地權利已確認"],
  ["thirdPartyMaterialsCleared", "字體及第三方素材權利已確認"],
] as const;

export default function LibraryPage() {
  const [contents, setContents] = useState<Content[]>([]);
  const [sourceMode, setSourceMode] = useState<"file" | "url">("file");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = () => apiFetch<Content[]>("/contents").then(setContents).catch((reason) => setError(reason.message));
  useEffect(() => { void load(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setMessage("");
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      let content: Content;
      if (sourceMode === "file") {
        content = await apiFetch<Content>("/contents/upload", { method: "POST", body: data });
      } else {
        content = await apiFetch<Content>("/contents/import", {
          method: "POST",
          body: JSON.stringify({
            sourceUrl: data.get("sourceUrl"),
            sourceFileName: data.get("sourceFileName"),
            title: data.get("title"),
            description: data.get("description"),
            topics: String(data.get("topics") ?? "").split(",").map((item) => item.trim()).filter(Boolean),
            editVersion: data.get("editVersion"),
            capturedAt: data.get("capturedAt") || undefined,
            captureDevice: data.get("captureDevice") || undefined,
            exportedAt: data.get("exportedAt") || undefined,
            evidenceReference: data.get("evidenceReference") || undefined,
          }),
        });
      }
      const declaration = Object.fromEntries(rights.map(([key]) => [key, data.get(key) === "on"]));
      await apiFetch(`/contents/${content.id}/rights`, { method: "POST", body: JSON.stringify(declaration) });
      await apiFetch(`/contents/${content.id}/process`, { method: "POST", body: "{}" });
      setMessage("原創母版已入庫，平台版本正在背景生成。可以稍後進入作品詳情審核。 ");
      form.reset();
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <div><span className="overline">Original library</span><h1>原創素材庫</h1><p>所有發布版本均從無平台水印的母版生成，並保留文件摘要、拍攝與剪輯證據。</p></div>
      </div>

      <form id="new" className="card form-card" onSubmit={submit}>
        <div className="section-title" style={{ marginTop: 0 }}><h2>匯入新的原創母版</h2><div className="toolbar"><button type="button" className={`button ${sourceMode === "file" ? "" : "ghost"}`} onClick={() => setSourceMode("file")}>本機文件</button><button type="button" className={`button ${sourceMode === "url" ? "" : "ghost"}`} onClick={() => setSourceMode("url")}>存儲連結</button></div></div>
        <div className="form-grid">
          {sourceMode === "file" ? (
            <div className="field full dropzone"><label>選擇無水印原始母版</label><input name="file" type="file" accept="video/*" required /><small>最大 4GB；推薦 MP4。上傳後會計算 SHA-256，原始母版不會被覆寫。</small></div>
          ) : (
            <><div className="field full"><label>HTTPS 簽名下載地址</label><input name="sourceUrl" type="url" placeholder="https://storage.example.com/original.mp4?..." required /><small>系統不會保存 URL 中的簽名憑據。</small></div><div className="field"><label>原始文件名</label><input name="sourceFileName" placeholder="my-original.mp4" required /></div></>
          )}
          <div className="field"><label>作品標題</label><input name="title" maxLength={120} required placeholder="例如：清晨的海邊散步" /></div>
          <div className="field"><label>剪輯版本</label><input name="editVersion" required placeholder="例如：v1-final" /></div>
          <div className="field full"><label>作品描述</label><textarea name="description" placeholder="描述拍攝背景與作品內容，不會由 AI 改寫。" /></div>
          <div className="field"><label>話題</label><input name="topics" placeholder="旅行, 日常, 原創攝影" /><small>使用逗號分隔。</small></div>
          <div className="field"><label>拍攝設備</label><input name="captureDevice" placeholder="例如：Sony A7 IV / iPhone" /></div>
          <div className="field"><label>拍攝日期</label><input name="capturedAt" type="datetime-local" /></div>
          <div className="field"><label>導出日期</label><input name="exportedAt" type="datetime-local" /></div>
          <div className="field full"><label>原始素材或剪輯工程位置（可選）</label><input name="evidenceReference" placeholder="例如：D:\Footage\2026-08-14 或剪輯工程編號" /><small>只記錄引用位置，不會自動上傳整個工程。</small></div>
          <div className="field full rights-box">
            <h3>原創與權利聲明</h3>
            <p>以下項目全部確認後才能生成平台版本。即使是本人拍攝，背景音樂、他人肖像、場地和字體仍可能需要授權。</p>
            <div className="check-grid">{rights.map(([key, label]) => <label className="check" key={key}><input type="checkbox" name={key} required /><span>{label}</span></label>)}</div>
          </div>
        </div>
        {error && <div className="notice error" style={{ marginTop: 16 }}>{error}</div>}
        {message && <div className="notice success" style={{ marginTop: 16 }}>{message}</div>}
        <div className="toolbar" style={{ marginTop: 20 }}><button className="button" disabled={busy}>{busy ? "正在入庫與校驗…" : "確認原創並生成平台版本"}</button><span className="badge warning">不接受搬運或去水印視頻</span></div>
      </form>

      <div className="section-title"><h2>已入庫作品</h2><span>{contents.length} 條</span></div>
      <div className="card table-wrap">
        {contents.length === 0 ? <div className="empty"><strong>素材庫目前是空的</strong>從上方匯入你本人拍攝剪輯的第一條視頻。</div> : (
          <table><thead><tr><th>作品</th><th>母版資訊</th><th>剪輯版本</th><th>狀態</th><th>入庫時間</th><th /></tr></thead>
            <tbody>{contents.map((content) => <tr key={content.id}>
              <td className="title-cell"><strong>{content.title}</strong><small>{content.masterAsset.sourceFileName}</small></td>
              <td><span className="mono">{content.masterAsset.sha256.slice(0, 12)}…</span><br /><small>{content.masterAsset.width ?? "?"}×{content.masterAsset.height ?? "?"}</small></td>
              <td>{content.editVersion}</td>
              <td><span className={`badge ${content.status}`}>{statusLabels[content.status] ?? content.status}</span></td>
              <td>{formatDate(content.createdAt)}</td>
              <td><Link className="button secondary" href={`/library/${content.id}`}>查看與排期</Link></td>
            </tr>)}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}
