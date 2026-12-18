import { test as base, expect, type Page } from "@playwright/test";
import * as Schema from "effect/Schema";
import type { Intent, Operation } from "../packages/core/src/operations";
import { tinyJpegBytes } from "./helpers";

const defaultSeed = "shopper@example.invalid";

const CreatedHousehold = Schema.Struct({ id: Schema.String });
const ActiveMembership = Schema.Struct({ membership: Schema.String });
const decodeCreatedHousehold = Schema.decodeUnknownSync(CreatedHousehold);
const decodeActiveMembership = Schema.decodeUnknownSync(ActiveMembership);

interface SeededBramboraky {
  readonly recipeId: string;
  readonly recipePhotoId: string;
  readonly potatoItemId: string;
  readonly potatoPhotoId: string;
}

export interface HouseholdFixture {
  readonly id: string;
  readonly seedEmail: string;
  readonly connect: (page: Page, email?: string) => Promise<void>;
  readonly membership: (email?: string) => Promise<string>;
  readonly push: (intents: ReadonlyArray<Intent>, email?: string) => Promise<void>;
  readonly uploadPhoto: (photoId: string, bytes?: Uint8Array, email?: string) => Promise<void>;
  readonly seedShoppingItem: (input: {
    readonly item: string;
    readonly name: string;
    readonly unit?: string;
    readonly amount?: number | null;
    readonly photoId?: string;
    readonly commonPacks?: ReadonlyArray<{ readonly amount: number; readonly unit: string }>;
  }) => Promise<void>;
  readonly seedBramboraky: (options?: {
    readonly recipePhoto?: boolean;
    readonly potatoPhoto?: boolean;
  }) => Promise<SeededBramboraky>;
}

interface E2EFixtures {
  readonly origin: string;
  readonly household: HouseholdFixture;
  readonly connectedPage: Page;
}

function requireOrigin(baseURL: string | undefined): string {
  const origin = baseURL ?? process.env["NAMKO_ORIGIN"];
  if (origin === undefined || origin === "") {
    throw new Error("Set NAMKO_ORIGIN to the disposable loopback deployment URL.");
  }
  const parsed = new URL(origin);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error(`Expected disposable loopback deployment, got ${origin}`);
  }
  return parsed.origin;
}

function requireHarnessOrigin(): string {
  const origin = process.env["NAMKO_HARNESS_ORIGIN"];
  if (origin === undefined || origin === "") {
    throw new Error("Missing NAMKO_HARNESS_ORIGIN from Playwright globalSetup.");
  }
  return origin;
}

async function createHouseholdFixture(
  origin: string,
  harnessOrigin: string,
): Promise<{ fixture: HouseholdFixture; close: () => Promise<void> }> {
  const created = await fetch(`${harnessOrigin}/__households`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ seed: defaultSeed }),
  });
  if (!created.ok) {
    throw new Error(`Failed to start test household: ${created.status} ${await created.text()}`);
  }
  const { id } = decodeCreatedHousehold(await created.json());
  const memberships = new Map<string, string>();
  let sequence = 0;

  const forwardUrl = (email: string, apiPath: string) =>
    `${harnessOrigin}/__households/${id}/as/${encodeURIComponent(email)}${apiPath}`;

  const membership = async (email = defaultSeed): Promise<string> => {
    const cached = memberships.get(email);
    if (cached !== undefined) return cached;
    const response = await fetch(forwardUrl(email, "/api/household"));
    if (!response.ok) {
      throw new Error(`Failed to resolve household membership: ${response.status}`);
    }
    const { membership: active } = decodeActiveMembership(await response.json());
    memberships.set(email, active);
    return active;
  };

  const push = async (intents: ReadonlyArray<Intent>, email = defaultSeed): Promise<void> => {
    const member = await membership(email);
    const operations: ReadonlyArray<Operation> = intents.map((intent) => {
      sequence += 1;
      return {
        v: 1,
        id: `seed-op-${sequence}`,
        membership: member,
        trip: 0,
        at: 1_700_000_000_000 + sequence,
        ...intent,
      };
    });
    const response = await fetch(forwardUrl(email, "/api/sync/push"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ membership: member, operations }),
    });
    if (!response.ok) {
      throw new Error(
        `Failed to push seed operations: ${response.status} ${await response.text()}`,
      );
    }
  };

  const uploadPhoto = async (
    photoId: string,
    bytes: Uint8Array = tinyJpegBytes,
    email = defaultSeed,
  ): Promise<void> => {
    const member = await membership(email);
    const response = await fetch(
      forwardUrl(
        email,
        `/api/photos/${encodeURIComponent(photoId)}?membership=${encodeURIComponent(member)}`,
      ),
      {
        method: "PUT",
        headers: { "content-type": "image/jpeg" },
        body: Buffer.from(bytes),
      },
    );
    if (!response.ok) {
      throw new Error(
        `Failed to upload seed photo ${photoId}: ${response.status} ${await response.text()}`,
      );
    }
  };

  const connect = async (page: Page, email = defaultSeed): Promise<void> => {
    await page.route(`${origin}/api/**`, async (route) => {
      const request = route.request();
      const { pathname, search } = new URL(request.url());
      if (pathname === "/api/sync/events") {
        await route.abort();
        return;
      }
      const payload = request.postDataBuffer();
      const headers = new Headers();
      const incoming = request.headers();
      if (incoming["accept"] !== undefined) headers.set("accept", incoming["accept"]);
      const init: RequestInit = { method: request.method(), headers };
      if (payload !== null) {
        headers.set("content-type", incoming["content-type"] ?? "application/json");
        headers.set("x-namko-has-body", "1");
        init.body = new Uint8Array(payload);
      }
      const response = await fetch(forwardUrl(email, pathname + search), init);
      await route.fulfill({
        status: response.status,
        body: Buffer.from(await response.arrayBuffer()),
        contentType: response.headers.get("content-type") ?? "application/json",
      });
    });
  };

  const seedShoppingItem: HouseholdFixture["seedShoppingItem"] = async ({
    item,
    name,
    unit = "",
    amount = null,
    photoId,
    commonPacks,
  }) => {
    if (photoId !== undefined) {
      await uploadPhoto(photoId);
    }
    const addIntent: Intent =
      photoId === undefined
        ? { kind: "add", item, name, unit, amount }
        : { kind: "add", item, name, unit, amount, itemPhoto: photoId };
    const intents: Intent[] = [addIntent];
    if (commonPacks !== undefined) {
      intents.push({ kind: "set", item, unit, amount, commonPacks });
    }
    await push(intents);
  };

  const seedBramboraky: HouseholdFixture["seedBramboraky"] = async (options) => {
    const recipeId = "recipe-bramboraky";
    const recipePhotoId = "photo-bramboraky";
    const potatoItemId = "item-brambory";
    const potatoPhotoId = "photo-brambory";
    const includeRecipePhoto = options?.recipePhoto ?? true;
    const includePotatoPhoto = options?.potatoPhoto ?? true;
    if (includeRecipePhoto) await uploadPhoto(recipePhotoId);
    if (includePotatoPhoto) await uploadPhoto(potatoPhotoId);
    const potatoLine = includePotatoPhoto
      ? {
          item: potatoItemId,
          name: "Brambory",
          amount: 4,
          unit: "ks",
          commonPacks: [{ amount: 2, unit: "ks" }],
          itemPhoto: potatoPhotoId,
        }
      : {
          item: potatoItemId,
          name: "Brambory",
          amount: 4,
          unit: "ks",
          commonPacks: [{ amount: 2, unit: "ks" }],
        };
    const ingredients = [
      potatoLine,
      { item: "item-mouka", name: "Mouka", amount: null, unit: "" },
      { item: "item-vejce", name: "Vejce", amount: null, unit: "" },
      { item: "item-mouka", name: "Mouka", amount: null, unit: "" },
      { item: "item-cesnek", name: "Česnek", amount: null, unit: "" },
      { item: "item-majoranka", name: "Majoránka", amount: null, unit: "", toTaste: true },
    ];
    const recipeIntent: Intent = includeRecipePhoto
      ? {
          kind: "recipe",
          recipe: recipeId,
          base: "",
          name: "Bramboráky",
          photo: recipePhotoId,
          ingredients,
        }
      : { kind: "recipe", recipe: recipeId, base: "", name: "Bramboráky", ingredients };
    await push([recipeIntent]);
    return { recipeId, recipePhotoId, potatoItemId, potatoPhotoId };
  };

  const close = async () => {
    await fetch(`${harnessOrigin}/__households/${id}`, { method: "DELETE" });
  };

  return {
    fixture: {
      id,
      seedEmail: defaultSeed,
      connect,
      membership,
      push,
      uploadPhoto,
      seedShoppingItem,
      seedBramboraky,
    },
    close,
  };
}

export const test = base.extend<E2EFixtures>({
  // Playwright's default locale ("en-US") overrides Accept-Language on Chromium navigations.
  // Clear locale when a test explicitly supplies Accept-Language via extraHTTPHeaders.
  locale: async ({ extraHTTPHeaders, contextOptions }, use) => {
    const hasAcceptLanguage =
      extraHTTPHeaders !== undefined &&
      Object.keys(extraHTTPHeaders).some((key) => key.toLowerCase() === "accept-language");
    await use(hasAcceptLanguage ? undefined : (contextOptions.locale ?? "en-US"));
  },

  origin: async ({ baseURL }, use) => {
    await use(requireOrigin(baseURL));
  },

  household: async ({ origin }, use) => {
    const harnessOrigin = requireHarnessOrigin();
    const { fixture, close } = await createHouseholdFixture(origin, harnessOrigin);
    try {
      await use(fixture);
    } finally {
      await close();
    }
  },

  connectedPage: async ({ page, household }, use) => {
    const errors: Error[] = [];
    page.on("pageerror", (error) => {
      errors.push(error);
    });
    await household.connect(page);
    await use(page);
    expect(errors, `Unhandled client errors: ${errors.map((e) => e.message).join("; ")}`).toEqual(
      [],
    );
  },
});

export { expect };
