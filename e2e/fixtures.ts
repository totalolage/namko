import { test as base, expect, type Page } from "@playwright/test";
import * as Schema from "effect/Schema";
import type { Intent, Operation } from "../packages/core/src/operations";
import { tinyJpegBytes } from "./helpers";
import { assertLoopbackOrigin } from "./origin";

const defaultSeed = "shopper@example.invalid";
const otherMember = "marta@example.invalid";

const CreatedHousehold = Schema.Struct({ id: Schema.String });
const ActiveMembership = Schema.Struct({ membership: Schema.String });
const decodeCreatedHousehold = Schema.decodeUnknownSync(CreatedHousehold);
const decodeActiveMembership = Schema.decodeUnknownSync(ActiveMembership);

export interface HouseholdFixture {
  readonly connect: (page: Page) => Promise<void>;
  readonly requestAs: (email: string, method: string, apiPath: string) => Promise<void>;
  readonly push: (intents: ReadonlyArray<Intent>) => Promise<void>;
  /**
   * Records intents as a second household member, invited on first use. They can have
   * happened a number of operations ago, as on a phone that was offline.
   */
  readonly pushAsOther: (intents: ReadonlyArray<Intent>, operationsAgo?: number) => Promise<void>;
  readonly seedShoppingItem: (input: {
    readonly item: string;
    readonly name: string;
    readonly amount?: number | null;
    readonly unit?: string;
    readonly photoId?: string;
  }) => Promise<void>;
  readonly seedBramboraky: (options?: {
    readonly recipePhoto?: boolean;
    readonly potatoPhoto?: boolean;
  }) => Promise<{ readonly potatoPhotoId: string }>;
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
  return assertLoopbackOrigin(origin);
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

  const forwardUrlFor = (email: string, apiPath: string) =>
    `${harnessOrigin}/__households/${id}/as/${encodeURIComponent(email)}${apiPath}`;

  const forwardUrl = (apiPath: string) => forwardUrlFor(defaultSeed, apiPath);

  const requestAs: HouseholdFixture["requestAs"] = async (email, method, apiPath) => {
    const response = await fetch(forwardUrlFor(email, apiPath), { method });
    if (!response.ok) {
      throw new Error(`Failed request ${method} ${apiPath} as ${email}: ${response.status}`);
    }
  };

  const membership = async (email = defaultSeed): Promise<string> => {
    const known = memberships.get(email);
    if (known !== undefined) return known;
    const response = await fetch(forwardUrlFor(email, "/api/household"));
    if (!response.ok) {
      throw new Error(`Failed to resolve household membership: ${response.status}`);
    }
    const { membership: active } = decodeActiveMembership(await response.json());
    memberships.set(email, active);
    return active;
  };

  const seedBase = Date.now() - 60_000;

  const pushAs = async (
    email: string,
    intents: ReadonlyArray<Intent>,
    operationsAgo = 0,
  ): Promise<void> => {
    const member = await membership(email);
    const operations: ReadonlyArray<Operation> = intents.map((intent) => {
      sequence += 1;
      return {
        v: 1,
        id: `seed-op-${sequence}`,
        membership: member,
        trip: 0,
        at: seedBase + sequence - operationsAgo,
        ...intent,
      };
    });
    const response = await fetch(forwardUrlFor(email, "/api/sync/push"), {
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

  const push: HouseholdFixture["push"] = (intents) => pushAs(defaultSeed, intents);

  const pushAsOther: HouseholdFixture["pushAsOther"] = async (intents, operationsAgo) => {
    if (!memberships.has(otherMember)) {
      const response = await fetch(forwardUrl("/api/household/invitations"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ membership: await membership(), email: otherMember }),
      });
      if (!response.ok) throw new Error(`Failed to invite a member: ${response.status}`);
    }
    await pushAs(otherMember, intents, operationsAgo);
  };

  const uploadPhoto = async (photoId: string): Promise<void> => {
    const member = await membership();
    const response = await fetch(
      forwardUrl(
        `/api/photos/${encodeURIComponent(photoId)}?membership=${encodeURIComponent(member)}`,
      ),
      {
        method: "PUT",
        headers: { "content-type": "image/jpeg" },
        body: Buffer.from(tinyJpegBytes),
      },
    );
    if (!response.ok) {
      throw new Error(
        `Failed to upload seed photo ${photoId}: ${response.status} ${await response.text()}`,
      );
    }
  };

  const connect = async (page: Page): Promise<void> => {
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
      const response = await fetch(forwardUrl(pathname + search), init);
      if (response.status === 204 || response.status === 304) {
        await route.fulfill({ status: response.status });
        return;
      }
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
    amount = null,
    unit = "",
    photoId,
  }) => {
    if (photoId !== undefined) {
      await uploadPhoto(photoId);
    }
    const intent: Intent =
      photoId === undefined
        ? { kind: "add", item, name, unit, amount }
        : { kind: "add", item, name, unit, amount, itemPhoto: photoId };
    await push([intent]);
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
    const potatoBase = {
      item: potatoItemId,
      name: "Brambory",
      amount: 4,
      unit: "ks",
    };
    const potatoLine = includePotatoPhoto
      ? { ...potatoBase, itemPhoto: potatoPhotoId }
      : potatoBase;
    const ingredients = [
      potatoLine,
      { item: "item-mouka", name: "Mouka", amount: null, unit: "" },
      { item: "item-vejce", name: "Vejce", amount: null, unit: "" },
      { item: "item-mouka", name: "Mouka", amount: null, unit: "" },
      { item: "item-cesnek", name: "Česnek", amount: null, unit: "" },
      { item: "item-majoranka", name: "Majoránka", amount: null, unit: "", toTaste: true },
    ];
    const recipeBase = {
      kind: "recipe" as const,
      recipe: recipeId,
      base: "",
      name: "Bramboráky",
      ingredients,
    };
    const recipeIntent: Intent = includeRecipePhoto
      ? { ...recipeBase, photo: recipePhotoId }
      : recipeBase;
    await push([recipeIntent]);
    return { potatoPhotoId };
  };

  const close = async () => {
    await fetch(`${harnessOrigin}/__households/${id}`, { method: "DELETE" });
  };

  return {
    fixture: {
      connect,
      requestAs,
      push,
      pushAsOther,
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
