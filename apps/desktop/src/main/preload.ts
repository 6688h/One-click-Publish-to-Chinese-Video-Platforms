import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { PublishProgress, PublishRequest, PublishResponse, SettingsInput, SettingsStatus, VideoSelection } from "../shared/types";

contextBridge.exposeInMainWorld("publisher", {
  selectVideo: (): Promise<VideoSelection | null> => ipcRenderer.invoke("video:select"),
  openDroppedVideo: (file: File): Promise<VideoSelection> => ipcRenderer.invoke("video:open-path", webUtils.getPathForFile(file)),
  getSettings: (): Promise<SettingsStatus> => ipcRenderer.invoke("settings:get"),
  saveSettings: (input: SettingsInput): Promise<SettingsStatus> => ipcRenderer.invoke("settings:save", input),
  publish: (input: PublishRequest): Promise<PublishResponse> => ipcRenderer.invoke("publish:start", input),
  onPublishProgress: (callback: (progress: PublishProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: PublishProgress) => callback(progress);
    ipcRenderer.on("publish:progress", listener);
    return () => ipcRenderer.removeListener("publish:progress", listener);
  },
});
