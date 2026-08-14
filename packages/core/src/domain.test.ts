import { describe, expect, it } from "vitest";
import {
  assertContentTransition,
  assertRightsComplete,
  buildCaption,
  missingRights,
  type RightsDeclaration,
} from "./domain.js";

const completeRights: RightsDeclaration = {
  shotByOwner: true,
  editedByOwner: true,
  publishingRightsOwned: true,
  musicCleared: true,
  portraitCleared: true,
  locationCleared: true,
  thirdPartyMaterialsCleared: true,
};

describe("original rights gate", () => {
  it("accepts a complete owner declaration", () => {
    expect(() => assertRightsComplete(completeRights)).not.toThrow();
    expect(missingRights(completeRights)).toEqual([]);
  });

  it("rejects missing third-party clearance", () => {
    const declaration = { ...completeRights, musicCleared: false };
    expect(() => assertRightsComplete(declaration)).toThrow("音樂使用權已確認");
  });
});

describe("workflow", () => {
  it("prevents publishing a draft directly", () => {
    expect(() => assertContentTransition("DRAFT", "PUBLISHED")).toThrow();
  });

  it("builds a platform-safe caption", () => {
    expect(
      buildCaption(
        { title: "我的原創", description: "拍攝記錄", topics: ["旅行", "#日常"], declareOriginal: true },
        "DOUYIN",
      ),
    ).toBe("我的原創\n拍攝記錄\n#旅行 #日常");
  });
});

