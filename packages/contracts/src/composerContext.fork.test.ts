import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  ComposerContextKind,
  ComposerContextRecord,
  UnknownContextRecord,
} from "./composerContext.ts";

const decodeRecord = Schema.decodeUnknownOption(ComposerContextRecord);

describe("ComposerContextRecord", () => {
  // Fork (Parked): an official build shares ~/.t3 and knows no `parked` kind. Its unknown-kind slot
  // excludes only its own kinds, so it reads the record there and keeps the item's whole text.
  it("shapes a parked record as the unknown-kind record an official build keeps", () => {
    const officialUnknown = Schema.decodeUnknownOption(
      Schema.Struct({ ...UnknownContextRecord.fields, kind: ComposerContextKind }),
    );
    const text = "Add a doctor check\n".repeat(20);
    const parked = {
      version: 1,
      contextId: "ctx_1",
      kind: "parked",
      label: "Add a doctor check",
      payload: { itemId: 7, threadId: "thread-1", text },
    };
    expect(Option.getOrThrow(decodeRecord(parked))).toEqual(parked);
    expect(Option.getOrThrow(officialUnknown(parked))).toEqual(parked);
    // The fields at the top level, as the first draft of the chip had them: the official build drops it.
    const { payload: _, ...bare } = parked;
    expect(Option.isNone(officialUnknown({ ...bare, itemId: 7, text }))).toBe(true);
  });
});
