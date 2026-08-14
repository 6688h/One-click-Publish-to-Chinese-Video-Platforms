import type { PublishProgress, PublishRequest, PublishResponse, SettingsInput, SettingsStatus, VideoSelection } from "../shared/types";

declare global {
  interface Window {
    publisher: {
      selectVideo(): Promise<VideoSelection | null>;
      openDroppedVideo(file: File): Promise<VideoSelection>;
      getSettings(): Promise<SettingsStatus>;
      saveSettings(input: SettingsInput): Promise<SettingsStatus>;
      publish(input: PublishRequest): Promise<PublishResponse>;
      onPublishProgress(callback: (progress: PublishProgress) => void): () => void;
    };
  }
}

export {};
