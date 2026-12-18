import { randomUUID } from "node:crypto";
import * as Effect from "effect/Effect";
import type * as HttpMethod from "effect/http/HttpMethod";
import * as Schema from "effect/Schema";
import { type Harness, startHarness } from "../apps/server/test/harness";

const CreateHousehold = Schema.Struct({
  seed: Schema.optional(Schema.String),
});
const decodeCreateHousehold = Schema.decodeUnknownEffect(CreateHousehold);

const methods = new Map<string, HttpMethod.HttpMethod>([
  ["GET", "GET"],
  ["POST", "POST"],
  ["PUT", "PUT"],
  ["PATCH", "PATCH"],
  ["DELETE", "DELETE"],
  ["HEAD", "HEAD"],
  ["OPTIONS", "OPTIONS"],
]);

const households = new Map<string, Harness>();
const apiRoute = /^\/__households\/([^/]+)\/as\/([^/]+)(\/api(?:\/.*)?)$/;
const householdRoute = /^\/__households\/([^/]+)$/;

async function handleCreate(request: Request): Promise<Response> {
  const raw: unknown = await request.json();
  const parsed = await Effect.runPromise(decodeCreateHousehold(raw));
  const id = randomUUID();
  const harness = await startHarness(parsed.seed);
  households.set(id, harness);
  return Response.json({ id }, { status: 201 });
}

async function handleDelete(id: string): Promise<Response> {
  const harness = households.get(id);
  if (harness === undefined) return new Response("Not found", { status: 404 });
  households.delete(id);
  await harness.close();
  return new Response(null, { status: 204 });
}

async function handleApiForward(
  request: Request,
  id: string,
  encodedEmail: string,
  apiPath: string,
  search: string,
): Promise<Response> {
  const harness = households.get(id);
  if (harness === undefined) return new Response("Unknown household", { status: 404 });
  const method = methods.get(request.method.toUpperCase());
  if (method === undefined) return new Response("Unsupported method", { status: 405 });
  const email = decodeURIComponent(encodedEmail);
  const client = email === "__anonymous__" ? harness.anonymous : harness.as(email);
  const bytes = new Uint8Array(await request.arrayBuffer());
  const accept = request.headers.get("accept");
  const contentType = request.headers.get("content-type");
  const hasBody = bytes.byteLength > 0 || request.headers.get("x-namko-has-body") === "1";
  const upload = hasBody
    ? accept === null
      ? { body: bytes, type: contentType ?? "application/json" }
      : { body: bytes, type: contentType ?? "application/json", accept }
    : undefined;
  return Effect.runPromise(client.request(method, apiPath + search, upload));
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/__health") {
      return new Response("ok");
    }
    if (request.method === "POST" && url.pathname === "/__households") {
      return handleCreate(request);
    }
    const deleteMatch = householdRoute.exec(url.pathname);
    if (request.method === "DELETE" && deleteMatch?.[1] !== undefined) {
      return handleDelete(deleteMatch[1]);
    }
    const forwardMatch = apiRoute.exec(url.pathname);
    if (
      forwardMatch?.[1] !== undefined &&
      forwardMatch[2] !== undefined &&
      forwardMatch[3] !== undefined
    ) {
      return handleApiForward(
        request,
        forwardMatch[1],
        forwardMatch[2],
        forwardMatch[3],
        url.search,
      );
    }
    return new Response("Not found", { status: 404 });
  },
});

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  await server.stop(true);
  const active = Array.from(households.values());
  households.clear();
  await Promise.allSettled(active.map((harness) => harness.close()));
  process.exit(0);
}

const stop = () => {
  shutdown().catch(() => process.exit(1));
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

process.stdout.write(`${server.url.origin}\n`);
