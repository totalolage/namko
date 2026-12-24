import { expect, test } from "bun:test";
import { ApiError as GoogleError } from "@google/genai";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import OpenAI from "openai";
import {
  type GeminiEnrichmentClient,
  makeEnrichmentProviders,
  type OpenAIEnrichmentClient,
} from "../src/enrichment/providers";
import { decodePng, encodePng } from "../src/enrichment/tiling";

const makePng = (w: number, h: number, r: number) => {
  const pixels = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    pixels[i * 4] = r;
    pixels[i * 4 + 1] = 240;
    pixels[i * 4 + 2] = 220;
    pixels[i * 4 + 3] = 255;
  }
  return Effect.runPromise(encodePng({ width: w, height: h, pixels }));
};

const unused = () => Promise.reject(new Error("unused"));

const encodeAnalysis = Schema.encodeOption(Schema.fromJsonString(Schema.Unknown));
const sampleAnalysis = Option.getOrElse(
  encodeAnalysis({
    detectedLocale: "cs",
    translations: { cs: "Smetana na vaření", uk: "Вершки для приготування" },
    concept: { action: "reuse", conceptId: "c-cream" },
  }),
  () => "{}",
);

test("analyze parses structured JSON and falls back to Gemini only when permitted", async () => {
  let geminiCalls = 0;
  const openai: OpenAIEnrichmentClient = {
    textModel: "gpt-6-luna",
    imageModel: "gpt-image-2",
    analyzeJson: () => Promise.reject(new OpenAI.APIError(429, {}, "busy", new Headers())),
    generateImage: unused,
    editImage: unused,
  };
  const gemini: GeminiEnrichmentClient = {
    textModel: "gemini-3.5-flash-lite",
    imageModel: "gemini-nano-banana-3",
    analyzeJson: () => {
      geminiCalls += 1;
      return Promise.resolve(`\`\`\`json\n${sampleAnalysis}\n\`\`\``);
    },
    generateImage: unused,
  };
  const providers = makeEnrichmentProviders({ openai, gemini });
  const input = {
    kind: "ingredient" as const,
    name: "Smetana na vaření",
    ingredients: [],
    locales: ["cs", "uk"],
    existingConcepts: [
      { id: "c-cream", slug: "cream", canonicalSubject: "cream", visualBrief: "Small cream jug" },
    ],
  };

  // Fallback disabled -> surfaces OpenAI busy without touching Gemini
  const denied = await providers
    .analyze(input, { geminiFallback: false })
    .pipe(Effect.flip, Effect.runPromise);
  expect(denied.reason).toBe("busy");
  expect(geminiCalls).toBe(0);

  // Fallback enabled -> succeeds via Gemini and records Gemini usage
  const ok = await Effect.runPromise(providers.analyze(input, { geminiFallback: true }));
  expect(geminiCalls).toBe(1);
  expect(ok.result.detectedLocale).toBe("cs");
  expect(ok.result.translations["uk"]).toBe("Вершки для приготування");
  expect(ok.result.concept).toEqual({ action: "reuse", conceptId: "c-cream" });
  expect(ok.usage.provider).toBe("gemini");
  expect(ok.usage.operation).toBe("analyze");
});

test("generateVariant runs profile -> edit fan-out and 2-pass masked seamless texture", async () => {
  const samplePng = await makePng(32, 32, 200);
  const editCalls: Array<{
    readonly hasMask: boolean;
    readonly size: string;
    readonly imageLen: number;
    readonly mask?: Uint8Array | undefined;
  }> = [];

  const openai: OpenAIEnrichmentClient = {
    textModel: "gpt-6-luna",
    imageModel: "gpt-image-2",
    analyzeJson: unused,
    generateImage: () => Promise.resolve(samplePng),
    editImage: (input) => {
      editCalls.push({
        hasMask: input.mask !== undefined,
        size: input.size,
        imageLen: input.image.length,
        mask: input.mask,
      });
      return Promise.resolve(samplePng);
    },
  };
  const providers = makeEnrichmentProviders({ openai });

  const profile = await Effect.runPromise(
    providers.generateVariant(
      {
        kind: "recipe",
        variant: "profile",
        canonicalSubject: "beef goulash",
        visualBrief: "Steaming bowl of rich red beef goulash",
      },
      { geminiFallback: false },
    ),
  );
  expect(profile.contentType).toBe("image/webp");
  expect(profile.width).toBe(768);
  expect(profile.height).toBe(768);
  expect(profile.usages).toHaveLength(1);
  expect(profile.usages[0]?.operation).toBe("profile");

  const hero = await Effect.runPromise(
    providers.generateVariant(
      {
        kind: "recipe",
        variant: "hero",
        canonicalSubject: "beef goulash",
        visualBrief: "Steaming bowl of rich red beef goulash",
        profileBytes: samplePng,
      },
      { geminiFallback: false },
    ),
  );
  expect(hero.width).toBe(1200);
  expect(hero.height).toBe(800);
  expect(editCalls[0]?.size).toBe("1536x1024");
  expect(editCalls[0]?.hasMask).toBe(false);

  const icon = await Effect.runPromise(
    providers.generateVariant(
      {
        kind: "recipe",
        variant: "icon",
        canonicalSubject: "beef goulash",
        visualBrief: "Steaming bowl of rich red beef goulash",
        profileBytes: samplePng,
      },
      { geminiFallback: false },
    ),
  );
  expect(icon.width).toBe(256);
  expect(icon.height).toBe(256);

  const texture = await Effect.runPromise(
    providers.generateVariant(
      {
        kind: "recipe",
        variant: "texture",
        canonicalSubject: "beef goulash",
        visualBrief: "Steaming bowl of rich red beef goulash",
        profileBytes: samplePng,
      },
      { geminiFallback: false },
    ),
  );
  expect(texture.width).toBe(512);
  expect(texture.height).toBe(512);
  expect(Arr.map(texture.usages, (u) => u.operation)).toEqual(["texture_base", "texture_seam"]);
  // Pass 2 must have received a valid RGBA center-cross mask PNG matching the base texture size.
  const pass2 = editCalls.at(-1);
  expect(pass2?.hasMask).toBe(true);
  const decodedMask = await Effect.runPromise(decodePng(pass2?.mask ?? new Uint8Array()));
  expect(decodedMask.width).toBe(32);
  expect(decodedMask.height).toBe(32);
});

test("Gemini quota errors are sanitized cleanly", async () => {
  const openai: OpenAIEnrichmentClient = {
    textModel: "gpt-6-luna",
    imageModel: "gpt-image-2",
    analyzeJson: () => Promise.reject(new OpenAI.APIError(503, {}, "down", new Headers())),
    generateImage: unused,
    editImage: unused,
  };
  const gemini: GeminiEnrichmentClient = {
    textModel: "gemini-3.5-flash-lite",
    imageModel: "gemini-nano-banana-3",
    analyzeJson: () =>
      Promise.reject(new GoogleError({ status: 429, message: "quota-FreeTier exceeded" })),
    generateImage: unused,
  };
  const providers = makeEnrichmentProviders({ openai, gemini });
  const err = await providers
    .analyze(
      {
        kind: "ingredient",
        name: "Mléko",
        ingredients: [],
        locales: ["cs", "uk"],
        existingConcepts: [],
      },
      { geminiFallback: true },
    )
    .pipe(Effect.flip, Effect.runPromise);
  expect(err.reason).toBe("quota");
});

test("analyze rejects missing or mis-keyed locales and texture pass-2 failure preserves pass-1 spend", async () => {
  const samplePng = await makePng(32, 32, 210);
  let editAttempt = 0;
  const miskeyed = Option.getOrElse(
    encodeAnalysis({
      detectedLocale: "cs",
      translations: { cs: "Guláš", ua: "Гуляш" },
      concept: {
        action: "create",
        slug: "goulash",
        canonicalSubject: "goulash",
        visualBrief: "bowl",
      },
    }),
    () => "{}",
  );
  const openai: OpenAIEnrichmentClient = {
    textModel: "gpt-6-luna",
    imageModel: "gpt-image-2",
    analyzeJson: () => Promise.resolve(miskeyed),
    generateImage: unused,
    editImage: () => {
      editAttempt += 1;
      if (editAttempt === 1) return Promise.resolve(samplePng);
      return Promise.reject(new OpenAI.APIError(503, {}, "down", new Headers()));
    },
  };
  const providers = makeEnrichmentProviders({ openai });

  // R4a: requesting ["cs", "uk"] rejects response keyed with "ua" instead of "uk".
  const badLocale = await providers
    .analyze(
      {
        kind: "recipe",
        name: "Guláš",
        ingredients: [],
        locales: ["cs", "uk"],
        existingConcepts: [],
      },
      { geminiFallback: false },
    )
    .pipe(Effect.flip, Effect.runPromise);
  expect(badLocale.reason).toBe("failed");

  // Pass 1 succeeds and Pass 2 fails -> error attaches pass-1 usage so ledger accounts for it.
  const partial = await providers
    .generateVariant(
      {
        kind: "recipe",
        variant: "texture",
        canonicalSubject: "beef goulash",
        visualBrief: "bowl",
        profileBytes: samplePng,
      },
      { geminiFallback: false },
    )
    .pipe(Effect.flip, Effect.runPromise);
  expect(partial.reason).toBe("failed");
  expect(partial.spent).toHaveLength(1);
  expect(partial.spent?.[0]?.operation).toBe("texture_base");
});
