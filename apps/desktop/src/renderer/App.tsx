import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { PLATFORMS, type Platform, type PlatformCredentialsInput, type PublishProgress, type SettingsInput, type SettingsStatus, type VideoSelection } from "../shared/types";

const PLATFORM_COLORS: Record<Platform, string> = { douyin: "#111827", kuaishou: "#ff4d38", bilibili: "#00aeec" };
const PLATFORM_NAMES: Record<Platform, string> = { douyin: "抖音", kuaishou: "快手", bilibili: "B站" };

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function friendlyError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']+': Error: /, "");
}

function drawCover(canvas: HTMLCanvasElement, imageUrl: string, title: string, showTitle: boolean, color: string, align: "center" | "bottom") {
  const context = canvas.getContext("2d");
  if (!context) return;
  const image = new Image();
  image.onload = () => {
    canvas.width = 1080;
    canvas.height = 1440;
    const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    if (!showTitle || !title.trim()) return;
    const gradient = context.createLinearGradient(0, align === "bottom" ? 760 : 350, 0, 1440);
    gradient.addColorStop(0, "rgba(0,0,0,0)");
    gradient.addColorStop(1, "rgba(0,0,0,.82)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.font = "800 68px 'Microsoft YaHei', sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";
    const maxWidth = 900;
    const lines: string[] = [];
    let line = "";
    for (const character of title.trim()) {
      const candidate = line + character;
      if (context.measureText(candidate).width > maxWidth && line) {
        lines.push(line);
        line = character;
      } else line = candidate;
      if (lines.length === 2) break;
    }
    if (line && lines.length < 3) lines.push(line);
    const lineHeight = 94;
    const baseY = align === "bottom" ? 1180 - (lines.length - 1) * lineHeight / 2 : 720 - (lines.length - 1) * lineHeight / 2;
    lines.forEach((text, index) => {
      context.strokeStyle = "rgba(0,0,0,.72)";
      context.lineWidth = 18;
      context.strokeText(text, canvas.width / 2, baseY + index * lineHeight);
      context.fillStyle = color;
      context.fillText(text, canvas.width / 2, baseY + index * lineHeight);
    });
  };
  image.src = imageUrl;
}

type SettingsModalProps = {
  status: SettingsStatus;
  onClose(): void;
  onSaved(status: SettingsStatus): void;
};

function SettingsModal({ status, onClose, onSaved }: SettingsModalProps) {
  const [mode, setMode] = useState(status.mode);
  const [credentials, setCredentials] = useState<Record<Platform, PlatformCredentialsInput>>({ douyin: {}, kuaishou: {}, bilibili: {} });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const field = (platform: Platform, key: keyof PlatformCredentialsInput, label: string, secret = false) => (
    <label className="settings-field">
      <span>{label}</span>
      <input
        type={secret ? "password" : "text"}
        value={credentials[platform][key] ?? ""}
        placeholder="留空则保留已保存值"
        onChange={(event) => setCredentials((current) => ({ ...current, [platform]: { ...current[platform], [key]: event.target.value } }))}
      />
    </label>
  );
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const next = await window.publisher.saveSettings({ mode, platforms: credentials });
      onSaved(next);
      onClose();
    } catch (reason) {
      setError(friendlyError(reason));
    } finally { setSaving(false); }
  };
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="settings-modal">
        <header><div><h2>平台与运行设置</h2><p>授权信息使用 Windows 本机凭据加密保存，不进入 Git。</p></div><button className="icon-button" onClick={onClose}>×</button></header>
        <div className="mode-switch">
          <button className={mode === "sandbox" ? "active" : ""} onClick={() => setMode("sandbox")}><strong>演示模式</strong><span>走完整流程，但不上传</span></button>
          <button className={mode === "live" ? "active" : ""} onClick={() => setMode("live")}><strong>正式发布</strong><span>使用获批的官方接口</span></button>
        </div>
        <div className="settings-scroll">
          <details open>
            <summary><i style={{ background: PLATFORM_COLORS.douyin }} />抖音 <em>{status.platforms.douyin.connected ? "已配置" : "未配置"}</em></summary>
            <div className="settings-grid">
              {field("douyin", "clientKey", "Client Key")}{field("douyin", "clientSecret", "Client Secret", true)}
              {field("douyin", "accessToken", "Access Token", true)}{field("douyin", "refreshToken", "Refresh Token", true)}
              {field("douyin", "openId", "Open ID")}{field("douyin", "expiresAt", "Token 到期时间（ISO）")}
            </div>
          </details>
          <details>
            <summary><i style={{ background: PLATFORM_COLORS.kuaishou }} />快手 <em>{status.platforms.kuaishou.connected ? "已配置" : "未配置"}</em></summary>
            <div className="settings-grid">
              {field("kuaishou", "appId", "App ID")}{field("kuaishou", "appSecret", "App Secret", true)}
              {field("kuaishou", "accessToken", "Access Token", true)}{field("kuaishou", "refreshToken", "Refresh Token", true)}
              {field("kuaishou", "openId", "Open ID")}{field("kuaishou", "expiresAt", "Token 到期时间（ISO）")}
            </div>
          </details>
          <details>
            <summary><i style={{ background: PLATFORM_COLORS.bilibili }} />B站 <em>{status.platforms.bilibili.connected ? "已配置" : "未配置"}</em></summary>
            <p className="settings-note">B站接口地址以开放平台审核后分配的文档为准。</p>
            <div className="settings-grid">
              {field("bilibili", "clientKey", "Client ID")}{field("bilibili", "clientSecret", "Client Secret", true)}
              {field("bilibili", "accessToken", "Access Token", true)}{field("bilibili", "refreshToken", "Refresh Token", true)}
              {field("bilibili", "uploadUrl", "上传接口")}{field("bilibili", "publishUrl", "发布接口")}
              {field("bilibili", "tokenUrl", "Token 刷新接口")}{field("bilibili", "expiresAt", "Token 到期时间（ISO）")}
            </div>
          </details>
        </div>
        {error && <div className="inline-error">{error}</div>}
        <footer><span>{status.encryptionAvailable ? "✓ Windows 凭据加密可用" : "⚠ Windows 凭据加密不可用"}</span><button className="primary small" onClick={save} disabled={saving}>{saving ? "保存中…" : "保存设置"}</button></footer>
      </section>
    </div>
  );
}

export default function App() {
  const [settings, setSettings] = useState<SettingsStatus | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [video, setVideo] = useState<VideoSelection | null>(null);
  const [selectedFrame, setSelectedFrame] = useState("");
  const [title, setTitle] = useState("");
  const [showTitle, setShowTitle] = useState(true);
  const [titleColor, setTitleColor] = useState("#ffffff");
  const [titleAlign, setTitleAlign] = useState<"center" | "bottom">("bottom");
  const [selectedPlatforms, setSelectedPlatforms] = useState<Platform[]>([]);
  const [loadingVideo, setLoadingVideo] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [progress, setProgress] = useState<Partial<Record<Platform, PublishProgress>>>({});
  const [error, setError] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    void window.publisher.getSettings().then((value) => {
      setSettings(value);
      setSelectedPlatforms(value.mode === "sandbox" ? [...PLATFORMS] : PLATFORMS.filter((platform) => value.platforms[platform].connected));
    }).catch((reason) => setError(friendlyError(reason)));
    return window.publisher.onPublishProgress((update) => setProgress((current) => ({ ...current, [update.platform]: update })));
  }, []);

  const frame = useMemo(() => video?.frames.find((item) => item.id === selectedFrame), [video, selectedFrame]);
  useEffect(() => {
    if (canvasRef.current && frame) drawCover(canvasRef.current, frame.dataUrl, title, showTitle, titleColor, titleAlign);
  }, [frame, title, showTitle, titleColor, titleAlign]);

  const receiveVideo = async (promise: Promise<VideoSelection | null>) => {
    setLoadingVideo(true);
    setError("");
    setProgress({});
    try {
      const chosen = await promise;
      if (chosen) {
        setVideo(chosen);
        setSelectedFrame(chosen.frames[Math.floor(chosen.frames.length / 2)]?.id ?? "");
      }
    } catch (reason) { setError(friendlyError(reason)); }
    finally { setLoadingVideo(false); }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    if (file) void receiveVideo(window.publisher.openDroppedVideo(file));
  };

  const updateSettings = (value: SettingsStatus) => {
    setSettings(value);
    setSelectedPlatforms(value.mode === "sandbox" ? [...PLATFORMS] : PLATFORMS.filter((platform) => value.platforms[platform].connected));
  };

  const togglePlatform = (platform: Platform) => {
    if (settings?.mode === "live" && !settings.platforms[platform].connected) {
      setSettingsOpen(true);
      return;
    }
    setSelectedPlatforms((current) => current.includes(platform) ? current.filter((item) => item !== platform) : [...current, platform]);
  };

  const setRightsAccepted = async (accepted: boolean) => {
    if (!settings) return;
    try {
      updateSettings(await window.publisher.saveSettings({ originalDeclarationAccepted: accepted }));
    } catch (reason) { setError(friendlyError(reason)); }
  };

  const publish = async () => {
    if (!video || !canvasRef.current || !title.trim() || selectedPlatforms.length === 0 || !settings?.originalDeclarationAccepted) return;
    setPublishing(true);
    setError("");
    setProgress(Object.fromEntries(selectedPlatforms.map((platform) => [platform, { platform, stage: "waiting", message: "等待开始" }] )));
    try {
      await window.publisher.publish({
        sessionId: video.sessionId,
        title: title.trim(),
        coverDataUrl: canvasRef.current.toDataURL("image/jpeg", 0.9),
        platforms: selectedPlatforms,
      });
    } catch (reason) { setError(friendlyError(reason)); }
    finally { setPublishing(false); }
  };

  const canPublish = Boolean(video && title.trim() && selectedPlatforms.length && settings?.originalDeclarationAccepted && !publishing);
  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><div className="brand-mark">原</div><div><h1>原创一键发布</h1><p>本人拍摄 · 本人剪辑 · 本人发布</p></div></div>
        <div className="top-actions">
          {settings && <span className={`mode-badge ${settings.mode}`}>{settings.mode === "sandbox" ? "演示模式 · 不会上传" : "正式发布模式"}</span>}
          <button className="settings-button" onClick={() => setSettingsOpen(true)}>⚙ 平台设置</button>
        </div>
      </header>

      {!video ? (
        <section className={`drop-zone ${loadingVideo ? "loading" : ""}`} onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
          <div className="video-icon"><span>▶</span></div>
          <h2>{loadingVideo ? "正在分析视频并抽取关键帧…" : "选择一个原创视频"}</h2>
          <p>{loadingVideo ? "短视频通常只需要几秒钟" : "拖入视频，或点击下面的按钮选择文件"}</p>
          <button className="primary" disabled={loadingVideo} onClick={() => void receiveVideo(window.publisher.selectVideo())}>{loadingVideo ? "处理中…" : "选择视频"}</button>
          <small>支持 MP4、MOV、MKV、AVI、WebM · 原始视频不会被修改</small>
        </section>
      ) : (
        <div className="workspace">
          <section className="preview-column">
            <div className="video-panel">
              <video controls src={video.mediaUrl} />
              <div className="video-meta"><strong title={video.name}>{video.name}</strong><span>{formatTime(video.duration)} · {video.width}×{video.height} · {formatSize(video.size)}</span><button onClick={() => void receiveVideo(window.publisher.selectVideo())}>更换视频</button></div>
            </div>
            <div className="cover-preview">
              <div className="section-heading"><div><span>02</span><h3>封面预览</h3></div><small>自动生成 3:4 高清封面</small></div>
              <canvas ref={canvasRef} />
              <div className="cover-controls">
                <label><input type="checkbox" checked={showTitle} onChange={(event) => setShowTitle(event.target.checked)} /> 封面显示标题</label>
                <div className="color-picks"><button aria-label="白色标题" className={titleColor === "#ffffff" ? "active" : ""} style={{ background: "#fff" }} onClick={() => setTitleColor("#ffffff")} /><button aria-label="黄色标题" className={titleColor === "#ffe45c" ? "active" : ""} style={{ background: "#ffe45c" }} onClick={() => setTitleColor("#ffe45c")} /></div>
                <select value={titleAlign} onChange={(event) => setTitleAlign(event.target.value as "center" | "bottom")}><option value="bottom">文字靠下</option><option value="center">文字居中</option></select>
              </div>
            </div>
          </section>

          <section className="form-column">
            <div className="form-section">
              <div className="section-heading"><div><span>01</span><h3>视频标题</h3></div><small>{title.length}/200</small></div>
              <textarea maxLength={200} rows={3} value={title} placeholder="输入一次，发布到所选平台" onChange={(event) => setTitle(event.target.value)} />
            </div>
            <div className="form-section">
              <div className="section-heading"><div><span>02</span><h3>从视频选择封面</h3></div><small>已自动抽取关键帧</small></div>
              <div className="frame-strip">
                {video.frames.map((item) => <button key={item.id} className={item.id === selectedFrame ? "selected" : ""} onClick={() => setSelectedFrame(item.id)}><img src={item.dataUrl} /><span>{formatTime(item.time)}</span></button>)}
              </div>
            </div>
            <div className="form-section">
              <div className="section-heading"><div><span>03</span><h3>发布平台</h3></div><small>{selectedPlatforms.length} 个已选择</small></div>
              <div className="platform-list">
                {PLATFORMS.map((platform) => {
                  const connected = settings?.mode === "sandbox" || settings?.platforms[platform].connected;
                  const selected = selectedPlatforms.includes(platform);
                  return <button key={platform} className={`${selected ? "selected" : ""} ${connected ? "" : "disabled"}`} onClick={() => togglePlatform(platform)}><i style={{ background: PLATFORM_COLORS[platform] }}>{PLATFORM_NAMES[platform].slice(0, 1)}</i><span><strong>{PLATFORM_NAMES[platform]}</strong><small>{settings?.mode === "sandbox" ? "演示可用" : connected ? "官方接口已配置" : "点击配置"}</small></span><b>{selected ? "✓" : "+"}</b></button>;
                })}
              </div>
            </div>
            <label className="rights-confirm"><input type="checkbox" checked={settings?.originalDeclarationAccepted ?? false} onChange={(event) => void setRightsAccepted(event.target.checked)} /><span>我确认这是本人拍摄、本人剪辑且拥有完整发布权的视频；音乐、肖像和第三方素材均已获得相应授权。</span></label>
            {Object.keys(progress).length > 0 && <div className="progress-list">{selectedPlatforms.map((platform) => progress[platform] && <div key={platform} className={progress[platform]!.stage}><strong>{PLATFORM_NAMES[platform]}</strong><span>{progress[platform]!.message}</span></div>)}</div>}
            {error && <div className="inline-error">{error}</div>}
            <button className="publish-button" disabled={!canPublish} onClick={() => void publish()}>{publishing ? "正在发布，请稍候…" : settings?.mode === "sandbox" ? `模拟一键发布到 ${selectedPlatforms.length} 个平台` : `一键发布到 ${selectedPlatforms.length} 个平台`}</button>
            <p className="submit-note">正式模式下，点击后会提交到官方平台；公开时间仍取决于各平台审核。</p>
          </section>
        </div>
      )}
      {error && !video && <div className="global-error">{error}</div>}
      {settingsOpen && settings && <SettingsModal status={settings} onClose={() => setSettingsOpen(false)} onSaved={updateSettings} />}
    </main>
  );
}
