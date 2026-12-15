import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { t } from "../locale";

/**
 * Obtainium tracking for the signed APK, read from this origin's public release feed.
 *
 * Obtainium's HTML source fetches the feed. Without `<a>` links it collects URLs from the
 * JSON strings, keeps the one matching `linkFilter` and reads the version from it
 * (Obtainium `lib/app_sources/html.dart`). The deep link follows
 * `obtainium://app/<url-encoded JSON>` (wiki.obtainium.imranr.dev/deep_links) and `App.fromJson`,
 * which reads `additionalSettings` as a JSON string.
 */

/** The Android package from `apps/mobile/app.json`. */
const packageId = "net.kalny.namko";

const escapeRegExp = (text: string) => Str.replaceAll(/[\\^$.*+?()[\]{}|]/g, "\\$&")(text);

/** The version Obtainium compares with the installed versionName. */
export const versionPattern = "/api/mobile/releases/([^/]+)/apk$";
export const versionGroup = "1";

const Settings = Schema.Struct({
  customLinkFilterRegex: Schema.String,
  versionExtractionRegEx: Schema.String,
  matchGroupToUse: Schema.String,
});

const ObtainiumApp = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  author: Schema.String,
  name: Schema.String,
  additionalSettings: Schema.fromJsonString(Settings),
});

const encodeApp = Schema.encodeOption(Schema.fromJsonString(ObtainiumApp));

/**
 * How Obtainium tracks the app at `feed`: a deep link that opens its import confirmation, and
 * the link filter for manual setup. The filter is anchored to the feed's origin, so no other
 * URL in the feed can match it. None only if the entry cannot be encoded as JSON.
 */
export const obtainium = (feed: string) => {
  const { host, origin } = new URL(feed);
  const linkFilter = `^${escapeRegExp(origin)}/api/mobile/releases/[^/]+/apk$`;
  const app = encodeApp({
    id: packageId,
    url: feed,
    author: host,
    name: t("Ňamko", "Нямко"),
    additionalSettings: {
      customLinkFilterRegex: linkFilter,
      versionExtractionRegEx: versionPattern,
      matchGroupToUse: versionGroup,
    },
  });
  return Option.map(app, (json) => ({
    link: `obtainium://app/${encodeURIComponent(json)}`,
    linkFilter,
  }));
};
