import { type Build, type CachesLike, worker } from "./worker";

interface ExtendableEvent {
  readonly waitUntil: (work: Promise<unknown>) => void;
}

interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  readonly respondWith: (response: Promise<Response>) => void;
}

interface WorkerScope {
  readonly caches: CachesLike;
  readonly location: { readonly origin: string };
  readonly clients: { readonly claim: () => Promise<void> };
  readonly skipWaiting: () => Promise<void>;
  readonly fetch: (request: Request) => Promise<Response>;
  readonly addEventListener: {
    (type: "install" | "activate", listener: (event: ExtendableEvent) => void): void;
    (type: "fetch", listener: (event: FetchEvent) => void): void;
  };
}

// The service worker global scope and the build the export script injects.
declare const self: WorkerScope;
declare const NAMKO_BUILD: Build;

const namko = worker({
  env: {
    caches: self.caches,
    fetch: (request: Request) => self.fetch(request),
    origin: self.location.origin,
  },
  build: NAMKO_BUILD,
});

self.addEventListener("install", (event) => {
  event.waitUntil(namko.install().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(namko.activate().then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  if (namko.handles(event.request)) event.respondWith(namko.respond(event.request));
});
