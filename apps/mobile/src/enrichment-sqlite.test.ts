import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import {
  type EnrichmentManifest,
  emptyEnrichmentManifest,
  entityKey,
} from "../../../packages/core/src/enrichment";
import { type EnrichmentSqlDatabase, openEnrichmentSqlite } from "./enrichment-sqlite";

function bunDriver(db: Database): EnrichmentSqlDatabase {
  return {
    execAsync: (source) => {
      db.exec(source);
      return Promise.resolve();
    },
    runAsync: (source, ...params) => {
      db.query(source).run(...params);
      return Promise.resolve();
    },
    getAllAsync: (source, ...params) => Promise.resolve(db.query(source).all(...params)),
    closeAsync: () => {
      db.close();
      return Promise.resolve();
    },
  };
}

const sha = Str.repeat(64)("d");
const sample: EnrichmentManifest = {
  revision: 5,
  locales: ["cs", "uk"],
  entities: {
    [entityKey("recipe", "r-1")]: {
      conceptId: "c-1",
      source: "auto",
      status: "ready",
      sharedCount: 1,
    },
  },
  concepts: {
    "c-1": {
      id: "c-1",
      kind: "recipe",
      slug: "goulash",
      variants: {
        hero: { sha256: sha, contentType: "image/webp", width: 1200, height: 800 },
      },
    },
  },
  translations: {
    [entityKey("recipe", "r-1")]: { cs: "Guláš", uk: "Гуляш" },
  },
};

test("SQLite enrichment cache persists across reopen and wipes cleanly on forget", async () => {
  const raw = new Database(":memory:");
  const cache1 = await Effect.runPromise(openEnrichmentSqlite(bunDriver(raw)));
  await Effect.runPromise(cache1.writeManifest("m1", sample));
  await Effect.runPromise(
    cache1.writeBlob("m1", {
      sha256: sha,
      contentType: "image/webp",
      bytes: new Uint8Array([4, 5]),
    }),
  );

  // Reopen on the same SQLite DB verifies migration idempotence and durability.
  const cache2 = await Effect.runPromise(openEnrichmentSqlite(bunDriver(raw)));
  expect(await Effect.runPromise(cache2.readManifest("m1"))).toEqual(sample);
  const blob = await Effect.runPromise(cache2.readBlob("m1", sha));
  expect(Option.map(blob, (b) => [...b.bytes])).toEqual(Option.some([4, 5]));

  await Effect.runPromise(cache2.forget("m1"));
  expect(await Effect.runPromise(cache2.readManifest("m1"))).toEqual(emptyEnrichmentManifest);
  expect(Option.isNone(await Effect.runPromise(cache2.readBlob("m1", sha)))).toBe(true);
  await Effect.runPromise(cache2.close);
});
