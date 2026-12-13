/** Where and as what the sync client runs. */
export interface ClientTarget {
  readonly origin: string;
  readonly platform: "pwa" | "android";
}

/**
 * The Expo web build is the installable PWA and talks to the page's own origin.
 * The APK uses the household origin embedded at build time.
 */
export function clientTarget(input: {
  readonly os: string;
  readonly pageOrigin: string | undefined;
  readonly embeddedOrigin: string | undefined;
}): ClientTarget | undefined {
  const { os, pageOrigin, embeddedOrigin } = input;
  if (os === "web")
    return pageOrigin === undefined ? undefined : { origin: pageOrigin, platform: "pwa" };
  if (os !== "android" || embeddedOrigin === undefined || embeddedOrigin === "") return undefined;
  return { origin: embeddedOrigin, platform: "android" };
}
