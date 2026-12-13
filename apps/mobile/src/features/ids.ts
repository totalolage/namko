import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Predicate from "effect/Predicate";
import * as Random from "effect/Random";
import * as Str from "effect/String";

const hasWebCrypto = () =>
  Predicate.isFunction(Reflect.get(Reflect.get(globalThis, "crypto") ?? {}, "getRandomValues"));

const hex = (byte: number) => Str.slice(1)((byte + 0x100).toString(16));

/**
 * A UUIDv4 for runtimes without Web Crypto (Hermes without expo-crypto). Ids only need
 * to be unique in the household log, not unpredictable.
 */
export const fallbackUuid = (nextInt: () => number): string => {
  const bytes = Arr.makeBy(16, () => Math.abs(nextInt()) % 256);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const text = Arr.join(Arr.map(bytes, hex), "");
  const part = (start: number, end?: number) => Str.slice(start, end)(text);
  return Arr.join([part(0, 8), part(8, 12), part(12, 16), part(16, 20), part(20)], "-");
};

const random = () => Context.get(Context.empty(), Random.Random);

/** A fresh identity for items, purchases, batches and recipes. */
export const freshId = (): string =>
  hasWebCrypto() ? SecureRandom.uuidV4Unsafe() : fallbackUuid(() => random().nextIntUnsafe());
