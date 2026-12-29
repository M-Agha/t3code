// Fork-only: FORK.md, "Tundra branding".
import * as Schema from "effect/Schema";

const rest = [Schema.Record(Schema.String, Schema.Unknown)] as const;
const decodeMac = Schema.decodeUnknownSync(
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
export const withoutIconCatalog = (upstreamMac: unknown) => {
  const { extraResources, extendInfo, ...mac } = decodeMac(upstreamMac);
  const { CFBundleIconName: _, ...info } = extendInfo;
  return {
    ...mac,
    extraResources: extraResources.filter(({ to }) => to !== "Assets.car"),
    extendInfo: info,
  };
};
