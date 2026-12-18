export function assertLoopbackOrigin(raw: string): string {
  const parsed = new URL(raw);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error(`Expected disposable loopback deployment, got ${raw}`);
  }
  return parsed.origin;
}
