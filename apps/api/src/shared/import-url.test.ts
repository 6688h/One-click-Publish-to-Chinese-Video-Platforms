import { describe, expect, it } from "vitest";
import { assertImportUrl } from "./import-url.js";

describe("storage import URL policy", () => {
  it("accepts an HTTPS signed object URL", () => {
    expect(assertImportUrl("https://storage.example.test/video.mp4?signature=abc").protocol).toBe("https:");
  });

  it("rejects embedded credentials and non-HTTP schemes", () => {
    expect(() => assertImportUrl("https://user:secret@example.test/video.mp4")).toThrow();
    expect(() => assertImportUrl("file:///tmp/video.mp4")).toThrow();
  });
});

