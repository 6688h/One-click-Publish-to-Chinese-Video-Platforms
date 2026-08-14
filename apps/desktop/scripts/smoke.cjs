const { app, BrowserWindow, ipcMain } = require("electron");
const { writeFile } = require("node:fs/promises");
const path = require("node:path");

app.commandLine.appendSwitch("disable-gpu");

app.whenReady().then(async () => {
  const settings = {
    mode: "sandbox",
    originalDeclarationAccepted: false,
    encryptionAvailable: true,
    platforms: {
      douyin: { displayName: "抖音", connected: false, missing: [] },
      kuaishou: { displayName: "快手", connected: false, missing: [] },
      bilibili: { displayName: "B站", connected: false, missing: [] },
    },
  };
  ipcMain.handle("settings:get", () => settings);
  ipcMain.handle("settings:save", (_event, patch) => ({ ...settings, originalDeclarationAccepted: patch.originalDeclarationAccepted ?? false }));
  const frame = (index) => {
    const colors = ["#ee7b55", "#e6a84b", "#62a98f", "#4f8fb8", "#806aaa", "#bc6880"];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="${colors[index]}"/><circle cx="360" cy="490" r="170" fill="rgba(255,255,255,.2)"/><text x="360" y="520" text-anchor="middle" font-size="120" fill="white">${index + 1}</text></svg>`;
    return { id: `frame-${index + 1}`, time: index * 6 + 2, dataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` };
  };
  ipcMain.handle("video:select", () => ({
    sessionId: "smoke-session",
    name: "我的原创旅行短片.mp4",
    duration: 38,
    width: 1080,
    height: 1920,
    size: 35 * 1024 * 1024,
    mediaUrl: "media://video/smoke-session",
    frames: Array.from({ length: 6 }, (_, index) => frame(index)),
  }));
  const window = new BrowserWindow({
    width: 1220,
    height: 840,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "..", "dist-electron", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  await window.loadFile(path.join(__dirname, "..", "dist-renderer", "index.html"));
  await new Promise((resolve) => setTimeout(resolve, 250));
  await window.webContents.executeJavaScript("document.querySelector('.drop-zone .primary').click()");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const image = await window.webContents.capturePage();
  await writeFile(path.join(__dirname, "..", "smoke.png"), image.toPNG());
  app.quit();
});
