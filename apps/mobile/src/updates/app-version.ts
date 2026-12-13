import { readVersionCode } from "./native-release";

interface VersionFloors {
  readonly minSupportedVersionCode: number;
  readonly minSupportedJsApiVersion: number;
}

export interface UpgradeRequired extends VersionFloors {
  readonly _tag: "UpgradeRequired";
  readonly reason: "native" | "js";
}

// A stale response cannot relax a requirement already observed by this running build.
export const requiredUpdate = ({
  build,
  jsApiVersion,
  floors,
  previous,
}: {
  readonly build: string | null;
  readonly jsApiVersion: number;
  readonly floors: VersionFloors;
  readonly previous?: UpgradeRequired | undefined;
}): UpgradeRequired | undefined => {
  const installed = readVersionCode(build);
  const minSupportedVersionCode = Math.max(
    previous?.minSupportedVersionCode ?? 0,
    floors.minSupportedVersionCode,
  );
  const minSupportedJsApiVersion = Math.max(
    previous?.minSupportedJsApiVersion ?? 0,
    floors.minSupportedJsApiVersion,
  );
  const native =
    previous?.reason === "native" ||
    (installed !== undefined && installed < minSupportedVersionCode);
  if (!native && jsApiVersion >= minSupportedJsApiVersion) return undefined;
  return {
    _tag: "UpgradeRequired",
    minSupportedVersionCode,
    minSupportedJsApiVersion,
    reason: native ? "native" : "js",
  };
};
