import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import { clientHttp } from "../../../../packages/core/src/client";
import { androidBearerHttp } from "../features/session/android-handoff";
import { secureStoreLayer } from "../features/session/android-secure-store";
import { currentAppVersionHeaders, upgradeStore } from "../updates";
import { apiOrigin } from "../updates/native-environment";
import { versionedClient } from "./versioned-http";

/** Every request, sync included, names the app version and reports upgrade floors. */
const nativeHttp = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { credentials: "omit" })),
);
const authenticated =
  Platform.OS === "android" && apiOrigin !== undefined
    ? androidBearerHttp(apiOrigin).pipe(Layer.provide(Layer.merge(nativeHttp, secureStoreLayer)))
    : clientHttp;

const versionedHttp = versionedClient({
  store: upgradeStore,
  versions: currentAppVersionHeaders(),
}).pipe(Layer.provide(authenticated));

const digest = (algorithm: Digest.Algorithm, bytes: Uint8Array) =>
  algorithm.name === "SHA-256"
    ? Effect.promise(() =>
        Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new Uint8Array(bytes)),
      ).pipe(Effect.map((buffer) => new Uint8Array(buffer)))
    : Effect.die("Only SHA-256 is available for Android sign-in");

const cryptoServices =
  Platform.OS === "android"
    ? Layer.merge(
        Layer.succeed(SecureRandom.SecureRandom)(SecureRandom.make(Crypto.getRandomBytes)),
        Layer.succeed(Digest.Digest)({
          digest,
          digestHex: Effect.fn("Digest.Digest.digestHex")((algorithm, bytes) =>
            digest(algorithm, bytes).pipe(Effect.map(Hex.encode)),
          ),
        }),
      )
    : Layer.merge(SecureRandom.layerWebCrypto, Digest.layerWebCrypto);

const services = Layer.mergeAll(versionedHttp, secureStoreLayer, cryptoServices);
export type RequestServices = Layer.Success<typeof services>;
const runtime = ManagedRuntime.make(services);

/**
 * Runs an effect from a UI event or React effect and returns its interrupt.
 * This is the only place the mobile app runs effects.
 */
export function fork(effect: Effect.Effect<void, never, RequestServices>): () => void {
  const fiber = runtime.runFork(effect);
  return () => fiber.interruptUnsafe();
}
