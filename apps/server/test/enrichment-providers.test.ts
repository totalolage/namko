import { expect, test } from "bun:test";
import { ApiError as GoogleError } from "@google/genai";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import OpenAI from "openai";
import {
  conservativeCostMicrousd,
  estimatedConceptCostMicrousd,
  estimatedCostMicrousd,
  profileAdjustPrompt,
} from "../src/enrichment/prompts";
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

const makeWebp = async (w: number, h: number, r: number) => {
  const png = await makePng(w, h, r);
  return new Bun.Image(png).webp({ quality: 86 }).bytes();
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

test("profile adjustment normalizes hero WebP to PNG and sends real reference to OpenAI and Gemini", async () => {
  const heroWebp = await makeWebp(48, 32, 180);
  const outputPng = await makePng(32, 32, 200);
  // Confirm input fixture is WebP (RIFF....WEBP), not PNG.
  expect(new TextDecoder().decode(heroWebp.slice(0, 4))).toBe("RIFF");
  expect(new TextDecoder().decode(heroWebp.slice(8, 12))).toBe("WEBP");

  let openaiGenerateCalls = 0;
  const openaiEditCalls: Array<{
    readonly prompt: string;
    readonly image: Uint8Array;
    readonly mask?: Uint8Array | undefined;
    readonly size: "1024x1024" | "1536x1024";
  }> = [];
  const geminiCalls: Array<{
    readonly prompt: string;
    readonly aspectRatio: "1:1" | "3:2";
    readonly reference?: Uint8Array | undefined;
    readonly mask?: Uint8Array | undefined;
  }> = [];

  const gemini: GeminiEnrichmentClient = {
    textModel: "gemini-3.5-flash-lite",
    imageModel: "gemini-nano-banana-3",
    analyzeJson: unused,
    generateImage: (input) => {
      geminiCalls.push(input);
      return Promise.resolve(outputPng);
    },
  };
  const makeProviders = (failOpenAIEdit: boolean) =>
    makeEnrichmentProviders({
      openai: {
        textModel: "gpt-6-luna",
        imageModel: "gpt-image-2",
        analyzeJson: unused,
        generateImage: () => {
          openaiGenerateCalls += 1;
          return Promise.resolve(outputPng);
        },
        editImage: (input) => {
          openaiEditCalls.push(input);
          if (failOpenAIEdit)
            return Promise.reject(new OpenAI.APIError(429, {}, "busy", new Headers()));
          return Promise.resolve(outputPng);
        },
      },
      gemini,
    });

  // OpenAI adjustment path
  const adjustedOpenAI = await Effect.runPromise(
    makeProviders(false).generateVariant(
      {
        kind: "recipe",
        variant: "profile",
        canonicalSubject: "beef goulash",
        visualBrief: "Steaming bowl of rich red beef goulash",
        ingredients: ["beef", "onion", "paprika"],
        instructions: "Swap the parsley garnish for fresh dill",
        profileBytes: heroWebp,
      },
      { geminiFallback: false },
    ),
  );
  expect(openaiGenerateCalls).toBe(0);
  expect(openaiEditCalls).toHaveLength(1);
  expect(openaiEditCalls[0]?.size).toBe("1024x1024");
  expect(openaiEditCalls[0]?.mask).toBeUndefined();
  expect(openaiEditCalls[0]?.prompt).toContain(
    "Adjust the food illustration shown in the reference",
  );
  expect(openaiEditCalls[0]?.prompt).toContain("Preserve all unaffected details");
  expect(openaiEditCalls[0]?.prompt).toContain("square 1:1");
  expect(openaiEditCalls[0]?.prompt).toContain("Swap the parsley garnish for fresh dill");
  expect(openaiEditCalls[0]?.prompt).toContain("beef, onion, paprika");
  const decodedOpenAIRef = await Effect.runPromise(
    decodePng(openaiEditCalls[0]?.image ?? new Uint8Array()),
  );
  expect(decodedOpenAIRef.width).toBe(48);
  expect(decodedOpenAIRef.height).toBe(32);
  expect(adjustedOpenAI.contentType).toBe("image/webp");
  expect(adjustedOpenAI.width).toBe(768);
  expect(adjustedOpenAI.height).toBe(768);
  expect(adjustedOpenAI.provider).toBe("openai");
  expect(adjustedOpenAI.usages).toEqual([
    {
      provider: "openai",
      model: "gpt-image-2",
      operation: "profile",
      costMicrousd: 70_000,
    },
  ]);

  // Gemini fallback adjustment path
  const adjustedGemini = await Effect.runPromise(
    makeProviders(true).generateVariant(
      {
        kind: "recipe",
        variant: "profile",
        canonicalSubject: "beef goulash",
        visualBrief: "Steaming bowl of rich red beef goulash",
        instructions: "Make the broth slightly deeper red",
        profileBytes: heroWebp,
      },
      { geminiFallback: true },
    ),
  );
  expect(openaiGenerateCalls).toBe(0);
  expect(geminiCalls).toHaveLength(1);
  expect(geminiCalls[0]?.aspectRatio).toBe("1:1");
  expect(geminiCalls[0]?.mask).toBeUndefined();
  expect(geminiCalls[0]?.prompt).toContain("Adjust the food illustration shown in the reference");
  expect(geminiCalls[0]?.prompt).toContain("Make the broth slightly deeper red");
  const decodedGeminiRef = await Effect.runPromise(
    decodePng(geminiCalls[0]?.reference ?? new Uint8Array()),
  );
  expect(decodedGeminiRef.width).toBe(48);
  expect(decodedGeminiRef.height).toBe(32);
  expect(adjustedGemini.contentType).toBe("image/webp");
  expect(adjustedGemini.width).toBe(768);
  expect(adjustedGemini.height).toBe(768);
  expect(adjustedGemini.provider).toBe("gemini");
  expect(adjustedGemini.usages).toEqual([
    {
      provider: "gemini",
      model: "gemini-nano-banana-3",
      operation: "profile",
      costMicrousd: 40_000,
    },
  ]);

  // Corrupt reference bytes fail before calling any provider
  const corrupt = await makeProviders(true)
    .generateVariant(
      {
        kind: "recipe",
        variant: "profile",
        canonicalSubject: "beef goulash",
        visualBrief: "bowl",
        profileBytes: new Uint8Array([1, 2, 3]),
      },
      { geminiFallback: true },
    )
    .pipe(Effect.flip, Effect.runPromise);
  expect(corrupt.reason).toBe("failed");
  expect(corrupt.spent).toBeUndefined();
  expect(geminiCalls).toHaveLength(1);
});

test("profile without reference runs normal regeneration with instructions on OpenAI and Gemini", async () => {
  const outputPng = await makePng(32, 32, 220);
  const openaiGenerateCalls: Array<{
    readonly prompt: string;
    readonly size: "1024x1024" | "1536x1024";
  }> = [];
  let openaiEditCalls = 0;
  const geminiCalls: Array<{
    readonly prompt: string;
    readonly aspectRatio: "1:1" | "3:2";
    readonly reference?: Uint8Array | undefined;
    readonly mask?: Uint8Array | undefined;
  }> = [];

  const gemini: GeminiEnrichmentClient = {
    textModel: "gemini-3.5-flash-lite",
    imageModel: "gemini-nano-banana-3",
    analyzeJson: unused,
    generateImage: (input) => {
      geminiCalls.push(input);
      return Promise.resolve(outputPng);
    },
  };
  const makeProviders = (failOpenAIGenerate: boolean) =>
    makeEnrichmentProviders({
      openai: {
        textModel: "gpt-6-luna",
        imageModel: "gpt-image-2",
        analyzeJson: unused,
        generateImage: (input) => {
          openaiGenerateCalls.push(input);
          if (failOpenAIGenerate)
            return Promise.reject(new OpenAI.APIError(429, {}, "busy", new Headers()));
          return Promise.resolve(outputPng);
        },
        editImage: () => {
          openaiEditCalls += 1;
          return Promise.resolve(outputPng);
        },
      },
      gemini,
    });

  const regenOpenAI = await Effect.runPromise(
    makeProviders(false).generateVariant(
      {
        kind: "recipe",
        variant: "profile",
        canonicalSubject: "beef goulash",
        visualBrief: "Steaming bowl of rich red beef goulash",
        instructions: "Serve in a rustic clay bowl",
      },
      { geminiFallback: false },
    ),
  );
  expect(openaiEditCalls).toBe(0);
  expect(openaiGenerateCalls).toHaveLength(1);
  expect(openaiGenerateCalls[0]?.size).toBe("1024x1024");
  expect(openaiGenerateCalls[0]?.prompt).toContain(
    "Create one square 1:1 cookbook profile illustration",
  );
  expect(openaiGenerateCalls[0]?.prompt).toContain(
    "Additional visual direction from the household:",
  );
  expect(openaiGenerateCalls[0]?.prompt).toContain("Serve in a rustic clay bowl");
  expect(regenOpenAI.usages).toEqual([
    {
      provider: "openai",
      model: "gpt-image-2",
      operation: "profile",
      costMicrousd: 55_000,
    },
  ]);

  const regenGemini = await Effect.runPromise(
    makeProviders(true).generateVariant(
      {
        kind: "recipe",
        variant: "profile",
        canonicalSubject: "beef goulash",
        visualBrief: "Steaming bowl of rich red beef goulash",
        instructions: "Serve in a rustic clay bowl",
      },
      { geminiFallback: true },
    ),
  );
  expect(openaiEditCalls).toBe(0);
  expect(geminiCalls).toHaveLength(1);
  expect(geminiCalls[0]?.aspectRatio).toBe("1:1");
  expect(geminiCalls[0]?.reference).toBeUndefined();
  expect(geminiCalls[0]?.mask).toBeUndefined();
  expect(geminiCalls[0]?.prompt).toBe(openaiGenerateCalls[0]?.prompt);
  expect(regenGemini.usages).toEqual([
    {
      provider: "gemini",
      model: "gemini-nano-banana-3",
      operation: "profile",
      costMicrousd: 35_000,
    },
  ]);
});

test("conservative budget estimates account for extra profile reference without altering defaults", () => {
  expect(estimatedCostMicrousd("openai", "profile")).toBe(55_000);
  expect(estimatedCostMicrousd("openai", "profile", { reference: true })).toBe(70_000);
  expect(estimatedCostMicrousd("profile", { reference: true })("openai")).toBe(70_000);
  expect(estimatedCostMicrousd("gemini", "profile")).toBe(35_000);
  expect(estimatedCostMicrousd("gemini", "profile", { reference: true })).toBe(40_000);
  // Derivative variants already include their reference input in the base table.
  expect(estimatedCostMicrousd("openai", "hero", { reference: true })).toBe(60_000);
  expect(estimatedCostMicrousd("openai", "icon", { reference: true })).toBe(70_000);

  expect(conservativeCostMicrousd("profile")).toBe(55_000);
  expect(conservativeCostMicrousd("profile", { reference: true })).toBe(70_000);
  expect(conservativeCostMicrousd({ reference: true })("profile")).toBe(70_000);

  expect(estimatedConceptCostMicrousd("recipe")).toBe(185_000);
  expect(estimatedConceptCostMicrousd("recipe", { profileReference: false })).toBe(185_000);
  expect(estimatedConceptCostMicrousd("recipe", { profileReference: true })).toBe(200_000);
  expect(estimatedConceptCostMicrousd({ profileReference: true })("recipe")).toBe(200_000);
  expect(estimatedConceptCostMicrousd("ingredient")).toBe(125_000);
  expect(estimatedConceptCostMicrousd("ingredient", { profileReference: true })).toBe(140_000);

  const withoutInstructions = profileAdjustPrompt({
    kind: "ingredient",
    canonicalSubject: "fresh basil",
    visualBrief: "Small bunch of bright green basil leaves",
    instructions: "   ",
  });
  expect(withoutInstructions).not.toContain("Requested adjustments from the household");
  expect(withoutInstructions).not.toContain("Key ingredients to reflect naturally");
});
