// Fork (FORK.md, "Tundra on the phone", Enter).
import { browserClientOs } from "./connection/clientMetadata";

/**
 * An Android keyboard app may name a `code` for its Enter as a computer's does, so there Enter
 * alone never sends, a Bluetooth keyboard's included; Ctrl+Enter does.
 */
export const isAndroidPlainEnter = (event: { key: string; metaKey: boolean; ctrlKey: boolean }) =>
  event.key === "Enter" &&
  !event.metaKey &&
  !event.ctrlKey &&
  browserClientOs(navigator) === "Android";
