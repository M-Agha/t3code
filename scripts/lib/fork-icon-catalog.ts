// Fork-only: FORK.md, "Tundra branding".
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class IconCatalogRenamedError extends Schema.TaggedError<IconCatalogRenamedError>()(
  "IconCatalogRenamedError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return `Upstream's Mac config no longer names its icon catalog in extraResources and extendInfo.CFBundleIconName, so Tundra would ship T3 Code's icon (FORK.md, "Tundra branding").`;
  }
}

const rest = [Schema.Record(Schema.String, Schema.Unknown)] as const;
const decodeMac = Schema.decodeUnknownEffect(
  Schema.StructWithRest(
    Schema.Struct({
      extraResources: Schema.Array(
        Schema.StructWithRest(Schema.Struct({ to: Schema.String }), rest),
      ),
      extendInfo: Schema.StructWithRest(Schema.Struct({ CFBundleIconName: Schema.String }), rest),
    }),
    rest,
  ),
);

/**
 * Upstream's Mac config without its icon catalog, which holds T3 Code's icon: macOS 26 would draw that
 * in place of the Tundra .icns. Only the catalog goes, so another resource upstream adds stays. A build
 * stops here if upstream comes to name the catalog another way.
 */
export const withoutIconCatalog = Effect.fn("withoutIconCatalog")(function* (upstreamMac: unknown) {
  const { extraResources, extendInfo, ...mac } = yield* decodeMac(upstreamMac).pipe(
    Effect.mapError((cause) => new IconCatalogRenamedError({ cause })),
  );
  const { CFBundleIconName: _, ...info } = extendInfo;
  return {
    ...mac,
    extraResources: extraResources.filter(({ to }) => to !== "Assets.car"),
    extendInfo: info,
  };
});
