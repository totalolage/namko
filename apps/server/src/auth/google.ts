import type { BetterAuthOptions } from "better-auth";
import * as Config from "effect/Config";
import * as Redacted from "effect/Redacted";

// Keep credentials redacted until the options cross into Better Auth.
export const googleConfig = Config.all({
  origin: Config.String("BETTER_AUTH_URL"),
  clientId: Config.String("GOOGLE_CLIENT_ID"),
  clientSecret: Config.Redacted("GOOGLE_CLIENT_SECRET"),
  secret: Config.Redacted("BETTER_AUTH_SECRET"),
}).pipe(
  Config.map(
    ({ origin, clientId, clientSecret, secret }) =>
      () =>
        ({
          appName: "Namko",
          baseURL: origin,
          trustedOrigins: [origin],
          advanced: { useSecureCookies: true, crossSubDomainCookies: { enabled: false } },
          basePath: "/api/auth",
          secret: Redacted.value(secret),
          socialProviders: { google: { clientId, clientSecret: Redacted.value(clientSecret) } },
        }) satisfies BetterAuthOptions,
  ),
);
