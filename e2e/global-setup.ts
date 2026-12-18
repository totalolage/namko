import { spawn } from "node:child_process";
import { resolve } from "node:path";

const harnessEntry = resolve(import.meta.dirname, "harness-server.ts");

function startHarnessServer(): Promise<{ origin: string; stop: () => Promise<void> }> {
  return new Promise((resolveStart, rejectStart) => {
    // Parallel E2E households need isolated PGlite instances rather than a shared Postgres DB.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key !== "NAMKO_TEST_DATABASE_URL"),
    );
    const child = spawn("bun", [harnessEntry], {
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      rejectStart(error);
    };

    const timer = setTimeout(() => {
      fail(new Error(`Timed out starting e2e harness server.\n${stderr}`));
    }, 15_000);

    child.on("error", (error) => {
      clearTimeout(timer);
      fail(error);
    });

    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      fail(
        new Error(
          `e2e harness server exited before ready (code=${String(code)}, signal=${String(signal)}).\n${stderr}`,
        ),
      );
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      stdout += chunk.toString("utf8");
      const newline = stdout.indexOf("\n");
      if (newline === -1) return;
      const origin = stdout.slice(0, newline).trim();
      clearTimeout(timer);
      settled = true;
      const stop = () =>
        new Promise<void>((resolveStop) => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolveStop();
            return;
          }
          child.once("exit", () => resolveStop());
          child.kill("SIGTERM");
        });
      resolveStart({ origin, stop });
    });
  });
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const { origin, stop } = await startHarnessServer();
  process.env["NAMKO_HARNESS_ORIGIN"] = origin;
  return stop;
}
