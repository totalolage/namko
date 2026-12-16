import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { expo } from "../../app.json" with { type: "json" };
import { android } from "../../locales/uk.json" with { type: "json" };
import {
  brandSurface,
  headLinks,
  type ManifestInput,
  patchWebShell,
  pwaAssets,
  webManifest,
} from "./manifest";
import { precacheAssets } from "./precache";

const mobileRoot = new URL("../../", import.meta.url);
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function readPngHeader(relativePath: string) {
  const bytes = await Bun.file(new URL(relativePath, mobileRoot)).bytes();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    signature: [...bytes.subarray(0, 8)],
    chunk: new TextDecoder("ascii").decode(bytes.subarray(12, 16)),
    width: view.getUint32(16),
    height: view.getUint32(20),
    colorType: bytes[25],
    size: bytes.byteLength,
  };
}

describe("PWA manifest and web shell icons", () => {
  test("declares Czech PWA metadata with standard, maskable and SVG icons", () => {
    const manifest = webManifest({ base: "/app/", name: expo.name });
    expect(manifest.id).toBe("/app/");
    expect(manifest.start_url).toBe("/app/");
    expect(manifest.scope).toBe("/app/");
    expect(manifest.lang).toBe("cs");
    expect(manifest.display).toBe("standalone");
    expect(manifest.theme_color).toBe(brandSurface);
    expect(manifest.background_color).toBe(brandSurface);
    expect(manifest.icons).toEqual([
      { src: "/app/icon-192.png", type: "image/png", sizes: "192x192", purpose: "any" },
      { src: "/app/icon-512.png", type: "image/png", sizes: "512x512", purpose: "any" },
      {
        src: "/app/icon-maskable-192.png",
        type: "image/png",
        sizes: "192x192",
        purpose: "maskable",
      },
      {
        src: "/app/icon-maskable-512.png",
        type: "image/png",
        sizes: "512x512",
        purpose: "maskable",
      },
      { src: "/app/namko.svg", type: "image/svg+xml", sizes: "any", purpose: "any" },
    ]);
    const copiedOutputs = new Set(Arr.map(pwaAssets, ({ output }) => `/app/${output}`));
    for (const icon of manifest.icons) {
      expect(copiedOutputs.has(icon.src)).toBe(true);
    }
  });

  test("patches the Expo web shell with favicons, Apple home screen icon and manifest", () => {
    const expoHtml =
      '<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" /><link rel="icon" href="/app/favicon.ico" /></head><body></body></html>';
    const patched = patchWebShell({ base: "/app/", name: "Ňamko" })(expoHtml);
    expect(patched).toContain('<html lang="cs">');
    expect(patched).not.toContain("favicon.ico");
    expect(patched).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no, interactive-widget=resizes-content" />',
    );
    expect(patched).not.toContain("user-scalable=no");
    expect(patched).not.toContain("maximum-scale=");
    expect(patched).toContain(headLinks({ base: "/app/", name: "Ňamko" }));
    expect(patched).toContain('<meta name="theme-color" content="#fff8ea">');
    expect(patched).toContain('<meta name="apple-mobile-web-app-capable" content="yes">');
    expect(patched).toContain('<meta name="apple-mobile-web-app-title" content="Ňamko">');
    expect(patched).toContain('<link rel="icon" href="/app/namko.svg" type="image/svg+xml">');
    expect(patched).toContain(
      '<link rel="icon" href="/app/favicon.png" sizes="48x48" type="image/png">',
    );
    expect(patched).toContain(
      '<link rel="apple-touch-icon" sizes="180x180" href="/app/apple-touch-icon.png">',
    );
    expect(patched).toContain('<link rel="manifest" href="/app/cs.webmanifest">');
  });

  test("Ukrainian shell and manifest share the same app identity", () => {
    const input = {
      base: "/app/",
      name: "Нямко",
      locale: "uk",
    } satisfies ManifestInput;
    expect(expo.locales.uk).toBe("./locales/uk.json");
    expect(android.app_name).toBe(input.name);
    const shell = patchWebShell(input)(
      '<html lang="en"><head><title>Ňamko</title></head><body><noscript>Enable JS</noscript></body></html>',
    );
    expect(shell).toContain('<html lang="uk">');
    expect(shell).toContain("<title>Нямко</title>");
    expect(shell).toContain('href="/app/uk.webmanifest"');
    expect(shell).toContain("увімкніть JavaScript");
    expect(webManifest(input)).toMatchObject({ lang: "uk", name: "Нямко", id: "/app/" });
  });

  test("precaches every copied PWA icon and uses only server-served extensions", async () => {
    const outputs = Arr.map(pwaAssets, ({ output }) => output);
    const cached = precacheAssets("/app/")(outputs);
    const sizes = await Promise.all(
      Arr.map(
        pwaAssets,
        async ({ source }) => (await Bun.file(new URL(source, mobileRoot)).bytes()).byteLength,
      ),
    );
    for (const [index, { output }] of pwaAssets.entries()) {
      expect(cached).toContain(`/app/${output}`);
      expect(Str.endsWith(".png")(output) || Str.endsWith(".svg")(output)).toBe(true);
      expect(sizes[index]).toBeGreaterThan(0);
    }
  });
});

describe("Expo and launcher icon assets", () => {
  test("configures Android launcher, adaptive, monochrome and web favicon in app.json", () => {
    expect(expo.icon).toBe("./assets/icon.png");
    expect(expo.android.adaptiveIcon).toEqual({
      foregroundImage: "./assets/adaptive-icon.png",
      monochromeImage: "./assets/monochrome-icon.png",
      backgroundColor: brandSurface,
    });
    expect(expo.web.favicon).toBe("./assets/favicon.png");
  });

  test("ships valid PNG assets with expected sizes and opaque/transparent channels", async () => {
    // PNG color type 2 = RGB (opaque, no alpha); 6 = RGBA (alpha transparency).
    const expected: readonly (readonly [string, number, number])[] = [
      [expo.icon, 1024, 2],
      [expo.android.adaptiveIcon.foregroundImage, 1024, 6],
      [expo.android.adaptiveIcon.monochromeImage, 1024, 6],
      [expo.web.favicon, 48, 6],
      ["./assets/apple-touch-icon.png", 180, 2],
      ["./assets/icon-192.png", 192, 6],
      ["./assets/icon-512.png", 512, 6],
      ["./assets/icon-maskable-192.png", 192, 2],
      ["./assets/icon-maskable-512.png", 512, 2],
    ];
    const headers = await Promise.all(Arr.map(expected, ([path]) => readPngHeader(path)));
    for (const [index, [, dimension, colorType]] of expected.entries()) {
      const header = headers[index];
      expect(header?.signature).toEqual(pngSignature);
      expect(header?.chunk).toBe("IHDR");
      expect(header?.width).toBe(dimension);
      expect(header?.height).toBe(dimension);
      expect(header?.colorType).toBe(colorType);
      expect(header?.size).toBeGreaterThan(100);
    }
  });
});
