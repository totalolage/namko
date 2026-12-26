import {
  type GenerateContentParameters,
  ApiError as GoogleError,
  GoogleGenAI,
} from "@google/genai";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import OpenAI, { APIError as OpenAIError, toFile } from "openai";
import type { AssetVariantName, EntityKind } from "../../../../packages/core/src/enrichment";
import { maxPhotoBytes } from "../photos/service";
import {
  analysisPrompt,
  type ExistingConceptSummary,
  estimatedCostMicrousd,
  heroPrompt,
  iconPrompt,
  type ProviderName,
  profileAdjustPrompt,
  profilePrompt,
  textureBasePrompt,
  textureSeamPrompt,
  type UsageOperation,
  variantOutputSpec,
} from "./prompts";
import { centerCrossMask, pngDimensions, toroidalHalfShift } from "./tiling";

const ProviderUsageSchema = Schema.Struct({
  provider: Schema.Literals(["openai", "gemini"]),
  model: Schema.String,
  operation: Schema.Literals([
    "analyze",
    "profile",
    "hero",
    "icon",
    "texture_base",
    "texture_seam",
  ]),
  costMicrousd: Schema.Int,
});

export class EnrichmentProviderError extends Schema.TaggedError<
  EnrichmentProviderError,
  { readonly brand: unique symbol }
>()("EnrichmentProviderError", {
  reason: Schema.Literals(["disabled", "quota", "busy", "failed"]),
  detail: Schema.String,
  spent: ProviderUsageSchema.pipe(Schema.Array, Schema.optional),
}) {}

class ProviderRefused extends Schema.TaggedError<
  ProviderRefused,
  { readonly brand: unique symbol }
>()("ProviderRefused", {
  error: EnrichmentProviderError,
}) {}

const providerError = (
  reason: EnrichmentProviderError["reason"],
  detail: string,
  spent?: readonly ProviderUsage[],
) =>
  spent === undefined
    ? EnrichmentProviderError.make({ reason, detail })
    : EnrichmentProviderError.make({ reason, detail, spent });

const providerTimeoutMs = 90_000;

const ConceptDecision = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("reuse"),
    conceptId: Schema.NonEmptyString.check(Schema.isTrimmed()),
  }),
  Schema.Struct({
    action: Schema.Literal("create"),
    slug: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(128)),
    canonicalSubject: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(200)),
    visualBrief: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(400)),
  }),
]);

const AnalysisResult = Schema.Struct({
  detectedLocale: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(32)),
  translations: Schema.Record(Schema.String, Schema.NonEmptyString),
  concept: ConceptDecision,
});
type AnalysisResult = typeof AnalysisResult.Type;

export interface ProviderUsage {
  readonly provider: ProviderName;
  readonly model: string;
  readonly operation: UsageOperation;
  readonly costMicrousd: number;
}

export interface AnalyzeInput {
  readonly kind: EntityKind;
  readonly name: string;
  readonly ingredients: readonly string[];
  readonly locales: readonly string[];
  readonly existingConcepts: readonly ExistingConceptSummary[];
}

export interface GenerateVariantInput {
  readonly kind: EntityKind;
  readonly variant: AssetVariantName;
  readonly canonicalSubject: string;
  readonly visualBrief: string;
  readonly ingredients?: readonly string[] | undefined;
  readonly instructions?: string | undefined;
  readonly profileBytes?: Uint8Array | undefined;
}

interface GeneratedVariant {
  readonly bytes: Uint8Array;
  readonly contentType: "image/webp";
  readonly width: number;
  readonly height: number;
  readonly provider: ProviderName;
  readonly usages: readonly ProviderUsage[];
}

export interface OpenAIEnrichmentClient {
  readonly textModel: string;
  readonly imageModel: string;
  readonly analyzeJson: (prompt: string, signal: AbortSignal) => Promise<string>;
  readonly generateImage: (
    input: { readonly prompt: string; readonly size: "1024x1024" | "1536x1024" },
    signal: AbortSignal,
  ) => Promise<Uint8Array>;
  readonly editImage: (
    input: {
      readonly prompt: string;
      readonly image: Uint8Array;
      readonly mask?: Uint8Array | undefined;
      readonly size: "1024x1024" | "1536x1024";
    },
    signal: AbortSignal,
  ) => Promise<Uint8Array>;
}

export interface GeminiEnrichmentClient {
  readonly textModel: string;
  readonly imageModel: string;
  readonly analyzeJson: (prompt: string, signal: AbortSignal) => Promise<string>;
  readonly generateImage: (
    input: {
      readonly prompt: string;
      readonly aspectRatio: "1:1" | "3:2";
      readonly reference?: Uint8Array | undefined;
      readonly mask?: Uint8Array | undefined;
    },
    signal: AbortSignal,
  ) => Promise<Uint8Array>;
}

interface ProviderClients {
  readonly openai: OpenAIEnrichmentClient;
  readonly gemini?: GeminiEnrichmentClient | undefined;
}

const decodeAnalysisJson = Schema.decodeUnknownEffect(Schema.fromJsonString(AnalysisResult));

const openAIImageOutput = Schema.Struct({
  data: Schema.Tuple([Schema.Struct({ b64_json: Schema.Uint8ArrayFromBase64 })]),
});

const geminiPart = Schema.Struct({
  thought: Schema.optional(Schema.Boolean),
  text: Schema.optional(Schema.String),
  inlineData: Schema.optional(
    Schema.Struct({
      mimeType: Schema.Literals(["image/png", "image/jpeg", "image/webp"]),
      data: Schema.Uint8ArrayFromBase64,
    }),
  ),
});

const geminiOutput = Schema.Struct({
  candidates: Schema.Tuple([
    Schema.Struct({
      finishReason: Schema.Literal("STOP"),
      content: Schema.Struct({ parts: Schema.Array(geminiPart) }),
    }),
  ]),
});

function classifyOpenAI(error: Error): EnrichmentProviderError | ProviderRefused {
  if (!(error instanceof OpenAIError)) return providerError("failed", "OpenAI request failed");
  if (
    error.type === "insufficient_quota" ||
    error.code === "credit_balance_exhausted" ||
    error.code === "insufficient_quota" ||
    error.status === 402
  )
    return ProviderRefused.make({ error: providerError("quota", "OpenAI quota exhausted") });
  if (error.status === 429)
    return ProviderRefused.make({ error: providerError("busy", "OpenAI rate limited") });
  if (error.status === 500 || error.status === 502 || error.status === 503)
    return ProviderRefused.make({ error: providerError("failed", "OpenAI unavailable") });
  return providerError("failed", "OpenAI rejected request");
}

function classifyGemini(error: Error): EnrichmentProviderError {
  if (!(error instanceof GoogleError)) return providerError("failed", "Gemini request failed");
  if (error.status === 402) return providerError("quota", "Gemini quota exhausted");
  if (error.status === 429) {
    return Str.includes("-FreeTier")(error.message)
      ? providerError("quota", "Gemini free tier quota exhausted")
      : providerError("busy", "Gemini rate limited");
  }
  return providerError("failed", "Gemini rejected request");
}

const withDeadline = <A, E>(call: (signal: AbortSignal) => Effect.Effect<A, E>) =>
  Effect.suspend(() => {
    const controller = new AbortController();
    return call(controller.signal).pipe(
      Effect.timeoutOrElse({
        duration: providerTimeoutMs,
        orElse: () => Effect.fail(providerError("failed", "Provider timed out")),
      }),
      Effect.ensuring(Effect.sync(() => controller.abort())),
    );
  });

const jsonFence = /^```(?:json)?\s*([\s\S]*?)\s*```$/u;

const stripFence = (text: string): string => {
  const trimmed = Str.trim(text);
  const fenced = jsonFence.exec(trimmed);
  return fenced?.[1] ?? trimmed;
};

const toWebp = Effect.fn("Enrichment.toWebp")(function* (
  bytes: Uint8Array,
  width: number,
  height: number,
) {
  if (bytes.length === 0 || bytes.length > maxPhotoBytes)
    return yield* providerError("failed", "Invalid image byte length");
  return yield* Effect.tryPromise({
    try: () =>
      new Bun.Image(bytes, { maxPixels: 8_500_000 })
        .resize(width, height, { fit: "inside" })
        .webp({ quality: 86 })
        .bytes(),
    catch: () => providerError("failed", "Failed to encode WebP asset"),
  });
});

const toPng = Effect.fn("Enrichment.toPng")(function* (bytes: Uint8Array) {
  if (bytes.length === 0 || bytes.length > maxPhotoBytes)
    return yield* providerError("failed", "Invalid image byte length");
  return yield* Effect.tryPromise({
    try: () => new Bun.Image(bytes, { maxPixels: 8_500_000 }).png().bytes(),
    catch: () => providerError("failed", "Failed to normalize image to PNG"),
  });
});

function withFallback<A>(
  primary: Effect.Effect<A, EnrichmentProviderError | ProviderRefused>,
  fallback: Effect.Effect<A, EnrichmentProviderError> | undefined,
  allowFallback: boolean,
): Effect.Effect<A, EnrichmentProviderError> {
  return primary.pipe(
    Effect.catch((error) => {
      if (error._tag !== "ProviderRefused") return Effect.fail(error);
      if (allowFallback && fallback !== undefined) return fallback;
      return Effect.fail(error.error);
    }),
  );
}

const usageOf = (
  provider: ProviderName,
  model: string,
  operation: UsageOperation,
  reference?: boolean,
): ProviderUsage => ({
  provider,
  model,
  operation,
  costMicrousd: estimatedCostMicrousd(provider, operation, { reference }),
});

function hasRequestedLocales(result: AnalysisResult, locales: readonly string[]): boolean {
  return Arr.every(locales, (locale) => {
    const value = result.translations[locale];
    return value !== undefined && Str.trim(value) !== "";
  });
}

function analyzeSingle<E extends EnrichmentProviderError | ProviderRefused>(input: {
  readonly provider: ProviderName;
  readonly model: string;
  readonly locales: readonly string[];
  readonly run: (signal: AbortSignal) => Promise<string>;
  readonly classify: (error: Error) => E;
}) {
  return withDeadline((signal) =>
    Effect.tryPromise({
      try: () => input.run(signal),
      catch: (error) =>
        error instanceof Error ? input.classify(error) : providerError("failed", "Provider failed"),
    }),
  ).pipe(
    Effect.flatMap((raw) =>
      decodeAnalysisJson(stripFence(raw)).pipe(
        Effect.mapError(() => providerError("failed", "Invalid analysis JSON")),
      ),
    ),
    Effect.filterOrFail(
      (result) => hasRequestedLocales(result, input.locales),
      () => providerError("failed", "Analysis omitted requested locale"),
    ),
    Effect.map((result) => ({
      result,
      usage: usageOf(input.provider, input.model, "analyze"),
    })),
  );
}

function callAnalyze(clients: ProviderClients, input: AnalyzeInput, geminiFallback: boolean) {
  const prompt = analysisPrompt(input);
  const runOpenAI = analyzeSingle({
    provider: "openai",
    model: clients.openai.textModel,
    locales: input.locales,
    run: (signal) => clients.openai.analyzeJson(prompt, signal),
    classify: classifyOpenAI,
  });
  const gemini = clients.gemini;
  const runGemini =
    gemini === undefined
      ? undefined
      : analyzeSingle({
          provider: "gemini",
          model: gemini.textModel,
          locales: input.locales,
          run: (signal) => gemini.analyzeJson(prompt, signal),
          classify: classifyGemini,
        });
  return withFallback(runOpenAI, runGemini, geminiFallback);
}

interface DrawCall {
  readonly prompt: string;
  readonly operation: UsageOperation;
  readonly size: "1024x1024" | "1536x1024";
  readonly aspectRatio: "1:1" | "3:2";
  readonly reference?: Uint8Array | undefined;
  readonly mask?: Uint8Array | undefined;
}

interface DrawResult {
  readonly bytes: Uint8Array;
  readonly provider: ProviderName;
  readonly usage: ProviderUsage;
}

const makeDrawResult = (
  bytes: Uint8Array,
  provider: ProviderName,
  usage: ProviderUsage,
): DrawResult => ({ bytes, provider, usage });

function drawOpenAI(openai: OpenAIEnrichmentClient, call: DrawCall) {
  const hasReference = call.reference !== undefined;
  return withDeadline((signal) =>
    Effect.tryPromise({
      try: () =>
        call.reference === undefined
          ? openai.generateImage({ prompt: call.prompt, size: call.size }, signal)
          : openai.editImage(
              {
                prompt: call.prompt,
                image: call.reference,
                mask: call.mask,
                size: call.size,
              },
              signal,
            ),
      catch: (error) =>
        error instanceof Error ? classifyOpenAI(error) : providerError("failed", "OpenAI failed"),
    }),
  ).pipe(
    Effect.map((bytes) =>
      makeDrawResult(
        bytes,
        "openai",
        usageOf("openai", openai.imageModel, call.operation, hasReference),
      ),
    ),
  );
}

function drawGemini(gemini: GeminiEnrichmentClient, call: DrawCall) {
  const hasReference = call.reference !== undefined;
  return withDeadline((signal) =>
    Effect.tryPromise({
      try: () =>
        gemini.generateImage(
          {
            prompt: call.prompt,
            aspectRatio: call.aspectRatio,
            reference: call.reference,
            mask: call.mask,
          },
          signal,
        ),
      catch: (error) =>
        error instanceof Error ? classifyGemini(error) : providerError("failed", "Gemini failed"),
    }),
  ).pipe(
    Effect.map((bytes) =>
      makeDrawResult(
        bytes,
        "gemini",
        usageOf("gemini", gemini.imageModel, call.operation, hasReference),
      ),
    ),
  );
}

function callDraw(clients: ProviderClients, call: DrawCall, geminiFallback: boolean) {
  const runOpenAI = drawOpenAI(clients.openai, call);
  const runGemini = clients.gemini === undefined ? undefined : drawGemini(clients.gemini, call);
  return withFallback(runOpenAI, runGemini, geminiFallback);
}

function variantPrompt(input: GenerateVariantInput): string {
  if (input.variant === "profile") {
    return input.profileBytes === undefined ? profilePrompt(input) : profileAdjustPrompt(input);
  }
  if (input.variant === "hero") return heroPrompt(input);
  if (input.variant === "icon") return iconPrompt(input);
  return textureBasePrompt(input);
}

const runTextureTwoPass = Effect.fn("Enrichment.runTextureTwoPass")(function* (
  clients: ProviderClients,
  input: GenerateVariantInput,
  geminiFallback: boolean,
) {
  const spec = variantOutputSpec("texture");
  const pass1 = yield* callDraw(
    clients,
    {
      prompt: textureBasePrompt(input),
      operation: "texture_base",
      size: spec.openaiSize,
      aspectRatio: spec.geminiAspectRatio,
      reference: input.profileBytes,
    },
    geminiFallback,
  );
  const withPass1Spent = (error: EnrichmentProviderError) =>
    providerError(error.reason, error.detail, [pass1.usage, ...(error.spent ?? [])]);
  const basePng = yield* toPng(pass1.bytes).pipe(Effect.mapError(withPass1Spent));
  const { width, height } = yield* pngDimensions(basePng).pipe(
    Effect.mapError((e) => providerError("failed", e.reason, [pass1.usage])),
  );
  const shifted = yield* toroidalHalfShift(basePng).pipe(
    Effect.mapError((e) => providerError("failed", e.reason, [pass1.usage])),
  );
  const mask = yield* centerCrossMask(width, height).pipe(
    Effect.mapError((e) => providerError("failed", e.reason, [pass1.usage])),
  );
  const pass2 = yield* callDraw(
    clients,
    {
      prompt: textureSeamPrompt(),
      operation: "texture_seam",
      size: spec.openaiSize,
      aspectRatio: spec.geminiAspectRatio,
      reference: shifted,
      mask,
    },
    geminiFallback,
  ).pipe(Effect.mapError(withPass1Spent));
  const webp = yield* toWebp(pass2.bytes, spec.width, spec.height).pipe(
    Effect.mapError((error) =>
      providerError(error.reason, error.detail, [pass1.usage, pass2.usage]),
    ),
  );
  return {
    bytes: webp,
    contentType: spec.contentType,
    width: spec.width,
    height: spec.height,
    provider: pass2.provider,
    usages: [pass1.usage, pass2.usage],
  } satisfies GeneratedVariant;
});

function variantOperation(variant: Exclude<AssetVariantName, "texture">): UsageOperation {
  if (variant === "profile") return "profile";
  return variant === "hero" ? "hero" : "icon";
}

const runSingleVariant = Effect.fn("Enrichment.runSingleVariant")(function* (
  clients: ProviderClients,
  input: GenerateVariantInput & { readonly variant: Exclude<AssetVariantName, "texture"> },
  geminiFallback: boolean,
) {
  const spec = variantOutputSpec(input.variant);
  const drawn = yield* callDraw(
    clients,
    {
      prompt: variantPrompt(input),
      operation: variantOperation(input.variant),
      size: spec.openaiSize,
      aspectRatio: spec.geminiAspectRatio,
      reference: input.profileBytes,
    },
    geminiFallback,
  );
  const webp = yield* toWebp(drawn.bytes, spec.width, spec.height).pipe(
    Effect.mapError((error) => providerError(error.reason, error.detail, [drawn.usage])),
  );
  return {
    bytes: webp,
    contentType: spec.contentType,
    width: spec.width,
    height: spec.height,
    provider: drawn.provider,
    usages: [drawn.usage],
  } satisfies GeneratedVariant;
});

const runGenerateVariant = Effect.fn("EnrichmentProviders.generateVariant")(function* (
  clients: ProviderClients,
  input: GenerateVariantInput,
  geminiFallback: boolean,
) {
  if (input.variant === "profile") {
    // Reference images loaded from disk (e.g. current hero WebP) must be normalized to PNG first.
    const pngRef = input.profileBytes === undefined ? undefined : yield* toPng(input.profileBytes);
    return yield* runSingleVariant(
      clients,
      { ...input, variant: "profile", profileBytes: pngRef },
      geminiFallback,
    );
  }
  if (input.profileBytes === undefined)
    return yield* providerError("failed", "Reference profile image is required");
  // Reference images loaded from disk are WebP; normalize to PNG before provider edit/inpaint calls.
  const pngRef = yield* toPng(input.profileBytes);
  if (input.variant === "texture")
    return yield* runTextureTwoPass(clients, { ...input, profileBytes: pngRef }, geminiFallback);
  return yield* runSingleVariant(
    clients,
    { ...input, variant: input.variant, profileBytes: pngRef },
    geminiFallback,
  );
});

export function makeEnrichmentProviders(clients: ProviderClients) {
  return {
    configured: true,
    analyze: (input: AnalyzeInput, options: { readonly geminiFallback: boolean }) =>
      callAnalyze(clients, input, options.geminiFallback),
    generateVariant: (input: GenerateVariantInput, options: { readonly geminiFallback: boolean }) =>
      runGenerateVariant(clients, input, options.geminiFallback),
  } as const;
}

export interface EnrichmentProvidersService {
  readonly configured: boolean;
  readonly analyze: (
    input: AnalyzeInput,
    options: { readonly geminiFallback: boolean },
  ) => Effect.Effect<
    { readonly result: AnalysisResult; readonly usage: ProviderUsage },
    EnrichmentProviderError
  >;
  readonly generateVariant: (
    input: GenerateVariantInput,
    options: { readonly geminiFallback: boolean },
  ) => Effect.Effect<GeneratedVariant, EnrichmentProviderError>;
}

const decodeOpenAIImage = Schema.decodeUnknownPromise(openAIImageOutput);

function runOpenAIAnalyze(client: OpenAI, model: string, prompt: string, signal: AbortSignal) {
  return client.responses
    .create({ model, input: prompt, text: { format: { type: "json_object" } } }, { signal })
    .then((response) => response.output_text);
}

function runOpenAIGenerate(
  client: OpenAI,
  model: string,
  input: { readonly prompt: string; readonly size: "1024x1024" | "1536x1024" },
  signal: AbortSignal,
) {
  return client.images
    .generate(
      {
        model,
        prompt: input.prompt,
        size: input.size,
        quality: "medium",
        output_format: "png",
        n: 1,
      },
      { signal },
    )
    .then((raw) => decodeOpenAIImage(raw))
    .then((decoded) => decoded.data[0].b64_json);
}

function runOpenAIEdit(
  client: OpenAI,
  model: string,
  input: {
    readonly prompt: string;
    readonly image: Uint8Array;
    readonly mask?: Uint8Array | undefined;
    readonly size: "1024x1024" | "1536x1024";
  },
  signal: AbortSignal,
) {
  return toFile(input.image, "reference.png", { type: "image/png" })
    .then((imageFile) => {
      const base: OpenAI.Images.ImageEditParamsNonStreaming = {
        model,
        image: imageFile,
        prompt: input.prompt,
        size: input.size,
        quality: "medium",
        output_format: "png",
        n: 1,
      };
      if (input.mask === undefined) return client.images.edit(base, { signal });
      return toFile(input.mask, "mask.png", { type: "image/png" }).then((maskFile) =>
        client.images.edit({ ...base, mask: maskFile }, { signal }),
      );
    })
    .then((raw) => decodeOpenAIImage(raw))
    .then((decoded) => decoded.data[0].b64_json);
}

function makeOpenAIEnrichmentClient(config: {
  readonly apiKey: string;
  readonly textModel: string;
  readonly imageModel: string;
}): OpenAIEnrichmentClient {
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: "https://api.openai.com/v1",
    maxRetries: 0,
    timeout: providerTimeoutMs,
    logLevel: "off",
  });
  return {
    textModel: config.textModel,
    imageModel: config.imageModel,
    analyzeJson: (prompt, signal) => runOpenAIAnalyze(client, config.textModel, prompt, signal),
    generateImage: (input, signal) => runOpenAIGenerate(client, config.imageModel, input, signal),
    editImage: (input, signal) => runOpenAIEdit(client, config.imageModel, input, signal),
  };
}

function geminiParts(input: {
  readonly prompt: string;
  readonly reference?: Uint8Array | undefined;
  readonly mask?: Uint8Array | undefined;
}): GenerateContentParameters["contents"] {
  const parts: Array<
    | { readonly text: string }
    | { readonly inlineData: { readonly mimeType: string; readonly data: string } }
  > = [];
  if (input.reference !== undefined) {
    parts.push({
      inlineData: { mimeType: "image/png", data: Buffer.from(input.reference).toString("base64") },
    });
  }
  if (input.mask !== undefined) {
    parts.push({
      inlineData: { mimeType: "image/png", data: Buffer.from(input.mask).toString("base64") },
    });
  }
  parts.push({ text: input.prompt });
  return [{ role: "user", parts }];
}

function extractGeminiText(decoded: typeof geminiOutput.Type): string {
  return Arr.join(
    Arr.flatMap(decoded.candidates[0].content.parts, (part) =>
      part.thought !== true && part.text !== undefined ? [part.text] : [],
    ),
    "",
  );
}

function extractGeminiImage(decoded: typeof geminiOutput.Type): Uint8Array {
  const images = Arr.flatMap(decoded.candidates[0].content.parts, (part) =>
    part.thought !== true && part.inlineData !== undefined ? [part.inlineData.data] : [],
  );
  return images.length === 1 && images[0] !== undefined ? images[0] : new Uint8Array(0);
}

function runGeminiAnalyze(google: GoogleGenAI, model: string, prompt: string, signal: AbortSignal) {
  return google.models
    .generateContent({
      model,
      contents: prompt,
      config: { responseMimeType: "application/json", abortSignal: signal },
    })
    .then((raw) => Schema.decodeUnknownPromise(geminiOutput)(raw))
    .then(extractGeminiText);
}

function runGeminiImage(
  google: GoogleGenAI,
  model: string,
  input: {
    readonly prompt: string;
    readonly aspectRatio: "1:1" | "3:2";
    readonly reference?: Uint8Array | undefined;
    readonly mask?: Uint8Array | undefined;
  },
  signal: AbortSignal,
) {
  return google.models
    .generateContent({
      model,
      contents: geminiParts(input),
      config: {
        responseModalities: ["IMAGE"],
        imageConfig: { aspectRatio: input.aspectRatio, imageSize: "1K" },
        abortSignal: signal,
      },
    })
    .then((raw) => Schema.decodeUnknownPromise(geminiOutput)(raw))
    .then(extractGeminiImage);
}

function makeGeminiEnrichmentClient(config: {
  readonly apiKey: string;
  readonly textModel: string;
  readonly imageModel: string;
}): GeminiEnrichmentClient {
  const google = new GoogleGenAI({
    apiKey: config.apiKey,
    vertexai: false,
    httpOptions: { timeout: providerTimeoutMs, retryOptions: { attempts: 1 } },
  });
  return {
    textModel: config.textModel,
    imageModel: config.imageModel,
    analyzeJson: (prompt, signal) => runGeminiAnalyze(google, config.textModel, prompt, signal),
    generateImage: (input, signal) => runGeminiImage(google, config.imageModel, input, signal),
  };
}

const configuredKey = (name: string) =>
  Config.option(Config.Redacted(name)).pipe(
    Config.map(Option.filter((key) => key.pipe(Redacted.value, Str.trim) !== "")),
  );

export class EnrichmentProviders extends Context.Service<
  EnrichmentProviders,
  EnrichmentProvidersService
>()("@namko/server/enrichment/providers/EnrichmentProviders") {
  static readonly off = Layer.succeed(EnrichmentProviders, {
    configured: false,
    analyze: Effect.fn("EnrichmentProviders.disabledAnalyze")(() =>
      Effect.fail(providerError("disabled", "AI enrichment is not configured")),
    ),
    generateVariant: Effect.fn("EnrichmentProviders.disabledGenerate")(() =>
      Effect.fail(providerError("disabled", "AI enrichment is not configured")),
    ),
  });

  static readonly layer = Config.all({
    openaiKey: configuredKey("OPENAI_API_KEY"),
    geminiKey: configuredKey("GEMINI_API_KEY"),
    openaiTextModel: Config.String("OPENAI_TEXT_MODEL").pipe(Config.withDefault("gpt-6-luna")),
    openaiImageModel: Config.String("OPENAI_IMAGE_MODEL").pipe(Config.withDefault("gpt-image-2")),
    geminiTextModel: Config.String("GEMINI_TEXT_MODEL").pipe(
      Config.withDefault("gemini-3.5-flash-lite"),
    ),
    geminiImageModel: Config.String("GEMINI_IMAGE_MODEL").pipe(
      Config.withDefault("gemini-nano-banana-3"),
    ),
  }).pipe(
    Effect.map((cfg) => {
      if (Option.isNone(cfg.openaiKey)) return EnrichmentProviders.off;
      const openai = makeOpenAIEnrichmentClient({
        apiKey: Redacted.value(cfg.openaiKey.value),
        textModel: cfg.openaiTextModel,
        imageModel: cfg.openaiImageModel,
      });
      const gemini = Option.isSome(cfg.geminiKey)
        ? makeGeminiEnrichmentClient({
            apiKey: Redacted.value(cfg.geminiKey.value),
            textModel: cfg.geminiTextModel,
            imageModel: cfg.geminiImageModel,
          })
        : undefined;
      return Layer.succeed(EnrichmentProviders, makeEnrichmentProviders({ openai, gemini }));
    }),
    Layer.unwrap,
  );
}
