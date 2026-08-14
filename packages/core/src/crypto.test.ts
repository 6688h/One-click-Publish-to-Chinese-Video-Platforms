import { describe, expect, it } from "vitest";
import { openSecret, sealSecret } from "./crypto.js";

describe("credential encryption", () => {
  it("round-trips with authenticated encryption", () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    const encrypted = sealSecret("access-token", key);
    expect(encrypted).not.toContain("access-token");
    expect(openSecret(encrypted, key)).toBe("access-token");
  });
});
