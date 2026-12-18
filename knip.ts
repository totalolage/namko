import { transformEtsx } from "@namko/effect-ui-jsx";
import type { KnipConfig } from "knip";

export default {
  includeEntryExports: false,
  compilers: {
    etsx: (source, fileName) => {
      const result = transformEtsx(source, { fileName });
      const diagnostic = result.diagnostics?.[0];
      if (diagnostic !== undefined) throw new Error(`${fileName}: ${diagnostic.messageText}`);
      return result.text;
    },
  },
  workspaces: {
    ".": {
      entry: [
        "formal/selftest/negative/*.replay-fixture.ts",
        "scripts/*.{ts,mjs}",
        "e2e/harness-server.ts",
        "**/*.test.ts",
      ],
      project: [
        "formal/**/*.ts",
        "scripts/*.{ts,mjs}",
        "lint/**/*.ts",
        "packages/**/*.ts",
        "e2e/**/*.ts",
      ],
    },
    "apps/mobile": {
      entry: ["app/**/*.tsx", "src/pwa/sw.ts", "src/**/*.test.ts"],
      project: ["app/**/*.tsx", "src/**/*.{ts,tsx}", "global.css", "scripts/*.mjs"],
    },
    "apps/web": {
      entry: ["src/main.etsx", "src/styles.css", "test/**/*.test.ts"],
      project: ["**/*.{ts,etsx,css}"],
    },
    "packages/effect-ui-jsx": {
      entry: ["test/**/*.test.mjs"],
      project: ["**/*.{ts,mjs}"],
    },
    "apps/server": {
      entry: ["src/migrate.ts", "test/**/*.test.ts"],
      project: ["src/**/*.ts", "test/**/*.ts"],
    },
    "packages/db": {
      entry: ["test/**/*.test.ts"],
      project: ["**/*.ts"],
    },
  },
} satisfies KnipConfig;
