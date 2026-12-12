import { extractFile } from "@electron/asar";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// Fork-only (FORK.md, "App identity"). Electron names the Keychain item from the app name at its main
// message loop: package.json's productName, else name, unless a setName runs while the main script
// loads. The app's runs later (inferred, not measured): "t3code Safe Storage". This holds the package.json
// half, the dotfiles doctor the timing half after an install. A new name leaves saved secrets unread.
export const KEYCHAIN_PACKAGE_NAME = "t3code";

export class PackagedKeychainNameError extends Schema.TaggedError<PackagedKeychainNameError>()(
  "PackagedKeychainNameError",
  { asarPath: Schema.String, problem: Schema.String },
) {
  override get message(): string {
    return `${this.asarPath}'s package.json ${this.problem}: the Keychain item "${KEYCHAIN_PACKAGE_NAME} Safe Storage" would be renamed, and what the app saved there unreadable (FORK.md, "Tundra branding").`;
  }
}

const PackagedIdentity = Schema.Struct({
  name: Schema.optional(Schema.String),
  productName: Schema.optional(Schema.String),
});
const decodePackagedIdentity = Schema.decodeEffect(Schema.fromJsonString(PackagedIdentity));

export const verifyPackagedKeychainName = Effect.fn("verifyPackagedKeychainName")(function* (
  asarPath: string,
) {
  const raw = yield* Effect.try({
    try: () => extractFile(asarPath, "package.json").toString("utf8"),
    catch: (cause) =>
      new PackagedKeychainNameError({ asarPath, problem: `could not be read (${String(cause)})` }),
  });
  const identity = yield* decodePackagedIdentity(raw).pipe(
    Effect.mapError(
      (cause) =>
        new PackagedKeychainNameError({ asarPath, problem: `is not valid (${cause.message})` }),
    ),
  );
  if (identity.productName !== undefined) {
    return yield* new PackagedKeychainNameError({
      asarPath,
      problem: `has productName "${identity.productName}"`,
    });
  }
  if (identity.name !== KEYCHAIN_PACKAGE_NAME) {
    return yield* new PackagedKeychainNameError({
      asarPath,
      problem: `has name "${identity.name ?? "(none)"}", not "${KEYCHAIN_PACKAGE_NAME}"`,
    });
  }
});
