import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const checker = resolve(import.meta.dirname, "../../../scripts/check-import-cycles.mjs");
test.each(["mjs", "mts"])("follows .mjs imports to a .%s cycle", async (extension) => {
  const cwd = await mkdtemp(join(tmpdir(), "namko-cycle-"));
  try {
    await writeFile(join(cwd, "a.mjs"), 'import "./b.mjs";');
    await writeFile(join(cwd, `b.${extension}`), 'export * from "./a.mjs";');
    const proc = Bun.spawn([process.execPath, checker, "."], { cwd, stderr: "pipe" });
    const error = await new Response(proc.stderr).text();
    expect(await proc.exited).toBe(1);
    expect(error).toContain(`Import cycle: a.mjs -> b.${extension} -> a.mjs`);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
