import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { RegenerateRequest } from "../../../../../packages/core/src/enrichment";
import { setLocale } from "../../locale";
import {
  buildRecipeImageRequest,
  canSelectRecipeImageMode,
  clearRecipeImageError,
  initialRecipeImageMode,
  recipeImageAvailabilityNote,
  recipeImageErrorMessage,
  recipeImageInstructionsMaxLength,
  recipeImageModeOption,
  recipeImageQueuedMessage,
  resolveDisplayedRecipeImage,
  submitRecipeImageRequest,
} from "./recipe-image-actions";

const decodeRequest = Schema.decodeUnknownOption(RegenerateRequest);
const heroSha = Str.repeat(64)("a");
const profileSha = Str.repeat(64)("b");

afterEach(() => setLocale("cs"));

describe("resolveDisplayedRecipeImage", () => {
  test("pins the displayed enrichment digest only when the enrichment blob is ready", () => {
    expect(
      resolveDisplayedRecipeImage({
        sha256: heroSha,
        enriched: { kind: "ready", uri: "data:image/webp;base64,AA==" },
        legacy: { kind: "empty" },
      }),
    ).toEqual({
      source: { kind: "ready", uri: "data:image/webp;base64,AA==" },
      kind: "enrichment",
      referenceSha256: heroSha,
    });

    expect(
      resolveDisplayedRecipeImage({
        sha256: profileSha,
        enriched: { kind: "ready", uri: "data:image/webp;base64,BB==" },
        legacy: { kind: "ready", uri: "data:image/jpeg;base64,CC==" },
      }),
    ).toEqual({
      source: { kind: "ready", uri: "data:image/webp;base64,BB==" },
      kind: "enrichment",
      referenceSha256: profileSha,
    });
  });

  test("falls back to legacy photo without a reference digest when enrichment is not displayed", () => {
    expect(
      resolveDisplayedRecipeImage({
        sha256: undefined,
        enriched: { kind: "empty" },
        legacy: { kind: "ready", uri: "data:image/jpeg;base64,CC==" },
      }),
    ).toEqual({
      source: { kind: "ready", uri: "data:image/jpeg;base64,CC==" },
      kind: "legacy",
      referenceSha256: undefined,
    });

    expect(
      resolveDisplayedRecipeImage({
        sha256: heroSha,
        enriched: { kind: "unavailable" },
        legacy: { kind: "ready", uri: "data:image/jpeg;base64,CC==" },
      }),
    ).toEqual({
      source: { kind: "ready", uri: "data:image/jpeg;base64,CC==" },
      kind: "legacy",
      referenceSha256: undefined,
    });

    expect(
      resolveDisplayedRecipeImage({
        sha256: undefined,
        enriched: { kind: "empty" },
        legacy: { kind: "loading" },
      }),
    ).toEqual({
      source: { kind: "loading" },
      kind: "legacy",
      referenceSha256: undefined,
    });
  });

  test("returns empty surface without reference digest when neither image is ready", () => {
    expect(
      resolveDisplayedRecipeImage({
        sha256: undefined,
        enriched: { kind: "empty" },
        legacy: { kind: "empty" },
      }),
    ).toEqual({
      source: { kind: "empty" },
      kind: "empty",
      referenceSha256: undefined,
    });

    expect(
      resolveDisplayedRecipeImage({
        sha256: heroSha,
        enriched: { kind: "loading" },
        legacy: { kind: "empty" },
      }),
    ).toEqual({
      source: { kind: "loading" },
      kind: "empty",
      referenceSha256: undefined,
    });
  });
});

describe("buildRecipeImageRequest", () => {
  test("initial mode and state helpers enforce mode availability and clear errors on edit", () => {
    expect(initialRecipeImageMode(heroSha)).toBe("adjust");
    expect(initialRecipeImageMode(undefined)).toBe("regenerate");
    expect(
      canSelectRecipeImageMode({ state: { kind: "idle" }, next: "adjust", canAdjust: true }),
    ).toBe(true);
    expect(
      canSelectRecipeImageMode({ state: { kind: "idle" }, next: "adjust", canAdjust: false }),
    ).toBe(false);
    expect(
      canSelectRecipeImageMode({
        state: { kind: "pending", mode: "regenerate" },
        next: "regenerate",
        canAdjust: true,
      }),
    ).toBe(false);
    expect(clearRecipeImageError({ kind: "failed", mode: "adjust", reason: "offline" })).toEqual({
      kind: "idle",
    });
    expect(clearRecipeImageError({ kind: "invalid", error: "too long" })).toEqual({ kind: "idle" });
    expect(clearRecipeImageError({ kind: "pending", mode: "adjust" })).toEqual({
      kind: "pending",
      mode: "adjust",
    });
  });

  test("includes referenceSha256 and trimmed instructions for adjust without detach", () => {
    const built = buildRecipeImageRequest({
      membership: "mem-1",
      recipeId: "recipe-1",
      mode: "adjust",
      referenceSha256: heroSha,
      instructions: "  víc petržele  ",
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value).toEqual({
      membership: "mem-1",
      entityKind: "recipe",
      entityId: "recipe-1",
      instructions: "víc petržele",
      referenceSha256: heroSha,
    });
    expect("detach" in built.value).toBe(false);
    expect(decodeRequest(built.value)).toEqual(Option.some(built.value));
  });

  test("omits blank instructions for adjust while keeping referenceSha256", () => {
    const built = buildRecipeImageRequest({
      membership: "mem-1",
      recipeId: "recipe-1",
      mode: "adjust",
      referenceSha256: profileSha,
      instructions: "   \n\t  ",
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value).toEqual({
      membership: "mem-1",
      entityKind: "recipe",
      entityId: "recipe-1",
      referenceSha256: profileSha,
    });
    expect("instructions" in built.value).toBe(false);
    expect("detach" in built.value).toBe(false);
    expect(decodeRequest(built.value)).toEqual(Option.some(built.value));
  });

  test("omits referenceSha256 for regenerate even when a digest exists", () => {
    const withText = buildRecipeImageRequest({
      membership: "mem-1",
      recipeId: "recipe-1",
      mode: "regenerate",
      referenceSha256: heroSha,
      instructions: " na prkénku ",
    });
    expect(withText.ok).toBe(true);
    if (!withText.ok) return;
    expect(withText.value).toEqual({
      membership: "mem-1",
      entityKind: "recipe",
      entityId: "recipe-1",
      instructions: "na prkénku",
    });
    expect("referenceSha256" in withText.value).toBe(false);
    expect("detach" in withText.value).toBe(false);
    expect(decodeRequest(withText.value)).toEqual(Option.some(withText.value));

    const blank = buildRecipeImageRequest({
      membership: "mem-1",
      recipeId: "recipe-1",
      mode: "regenerate",
      referenceSha256: undefined,
      instructions: "",
    });
    expect(blank.ok).toBe(true);
    if (!blank.ok) return;
    expect(blank.value).toEqual({
      membership: "mem-1",
      entityKind: "recipe",
      entityId: "recipe-1",
    });
    expect("instructions" in blank.value).toBe(false);
    expect("referenceSha256" in blank.value).toBe(false);
    expect(decodeRequest(blank.value)).toEqual(Option.some(blank.value));
  });

  test("rejects adjust without a reference digest and instructions over 500 trimmed characters", () => {
    const missingRef = buildRecipeImageRequest({
      membership: "mem-1",
      recipeId: "recipe-1",
      mode: "adjust",
      referenceSha256: undefined,
      instructions: "",
    });
    expect(missingRef.ok).toBe(false);

    const exact = buildRecipeImageRequest({
      membership: "mem-1",
      recipeId: "recipe-1",
      mode: "regenerate",
      referenceSha256: undefined,
      instructions: `  ${Str.repeat(recipeImageInstructionsMaxLength)("x")}  `,
    });
    expect(exact).toEqual({
      ok: true,
      value: {
        membership: "mem-1",
        entityKind: "recipe",
        entityId: "recipe-1",
        instructions: Str.repeat(recipeImageInstructionsMaxLength)("x"),
      },
    });

    const tooLong = buildRecipeImageRequest({
      membership: "mem-1",
      recipeId: "recipe-1",
      mode: "regenerate",
      referenceSha256: undefined,
      instructions: Str.repeat(recipeImageInstructionsMaxLength + 1)("x"),
    });
    expect(tooLong.ok).toBe(false);
  });
});

describe("submitRecipeImageRequest", () => {
  const body = {
    membership: "mem-1",
    entityKind: "recipe",
    entityId: "recipe-1",
    referenceSha256: heroSha,
  } as const;

  const mockHttp = (
    handler: (
      request: Parameters<Parameters<typeof HttpClient.make>[0]>[0],
    ) => Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>,
  ) => Layer.succeed(HttpClient.HttpClient, HttpClient.make(handler));

  const jsonResponse = (
    request: Parameters<Parameters<typeof HttpClient.make>[0]>[0],
    status: number,
    payload: { readonly queued: boolean } | { readonly error: string },
  ) => HttpClientResponse.fromWeb(request, Response.json(payload, { status }));

  test("returns queued when the server accepts the regenerate request with 202", async () => {
    const seen: Array<{ readonly url: string; readonly method: string }> = [];
    const result = await Effect.runPromise(
      submitRecipeImageRequest({
        origin: "https://example.invalid",
        body,
      }).pipe(
        Effect.provide(
          mockHttp((request) => {
            seen.push({ url: request.url, method: request.method });
            return Effect.succeed(jsonResponse(request, 202, { queued: true }));
          }),
        ),
      ),
    );
    expect(result).toBe("queued");
    expect(seen).toEqual([
      { url: "https://example.invalid/api/enrichment/regenerate", method: "POST" },
    ]);
  });

  test("fails with offline when origin or membership is missing and failed when queued is false", async () => {
    const okLayer = mockHttp((request) =>
      Effect.succeed(jsonResponse(request, 202, { queued: false })),
    );
    const missingOrigin = await Effect.runPromise(
      submitRecipeImageRequest({
        origin: "",
        body,
      }).pipe(Effect.provide(okLayer), Effect.flip),
    );
    expect(missingOrigin).toBe("offline");

    const notQueued = await Effect.runPromise(
      submitRecipeImageRequest({
        origin: "https://example.invalid",
        body,
      }).pipe(Effect.provide(okLayer), Effect.flip),
    );
    expect(notQueued).toBe("failed");
  });

  test("propagates typed enrichment HTTP error reasons from status codes and network failures", async () => {
    const cases = [
      { status: 400, expected: "invalid" },
      { status: 401, expected: "login" },
      { status: 403, expected: "stale" },
      { status: 404, expected: "notFound" },
      { status: 500, expected: "failed" },
    ] as const;

    const statusResults = await Effect.runPromise(
      Effect.forEach(
        cases,
        ({ status }) =>
          submitRecipeImageRequest({
            origin: "https://example.invalid",
            body,
          }).pipe(
            Effect.provide(
              mockHttp((request) =>
                Effect.succeed(jsonResponse(request, status, { error: "err" })),
              ),
            ),
            Effect.flip,
          ),
        { concurrency: 1 },
      ),
    );
    expect([...statusResults]).toEqual(Arr.map(cases, (entry) => entry.expected));

    const offlineResult = await Effect.runPromise(
      submitRecipeImageRequest({
        origin: "https://example.invalid",
        body,
      }).pipe(
        Effect.provide(
          mockHttp((request) =>
            Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({ request }),
              }),
            ),
          ),
        ),
        Effect.flip,
      ),
    );
    expect(offlineResult).toBe("offline");
  });
});

describe("recipe image copy", () => {
  test("provides distinct Czech and Ukrainian labels, availability notes, queued and error messages", () => {
    expect(recipeImageModeOption("adjust").label).toBe("Upravit obrázek");
    expect(recipeImageModeOption("regenerate").label).toBe("Přegenerovat obrázek");
    expect(recipeImageAvailabilityNote("enrichment")).toBeUndefined();
    expect(recipeImageAvailabilityNote("legacy")).toContain("přegenerovat");
    expect(recipeImageAvailabilityNote("empty")).toContain("přegenerovat");
    expect(recipeImageQueuedMessage("adjust").title).toContain("frontě");
    expect(recipeImageQueuedMessage("regenerate").title).toContain("frontě");

    for (const reason of ["offline", "invalid", "login", "stale", "notFound", "failed"] as const) {
      const adjustMsg = recipeImageErrorMessage({ reason, mode: "adjust" });
      const regenMsg = recipeImageErrorMessage({ reason, mode: "regenerate" });
      expect(adjustMsg.title.length).toBeGreaterThan(0);
      expect(adjustMsg.body.length).toBeGreaterThan(0);
      expect(regenMsg.title.length).toBeGreaterThan(0);
      expect(regenMsg.body.length).toBeGreaterThan(0);
    }

    setLocale("uk");
    expect(recipeImageModeOption("adjust").label).toBe("Підправити зображення");
    expect(recipeImageModeOption("regenerate").label).toBe("Перегенерувати зображення");
    expect(recipeImageAvailabilityNote("legacy")).toContain("перегенерувати");
    expect(recipeImageQueuedMessage("adjust").title).toContain("чергу");
    expect(recipeImageErrorMessage({ reason: "offline", mode: "adjust" }).title).toBe(
      "Немає з'єднання",
    );
  });
});
