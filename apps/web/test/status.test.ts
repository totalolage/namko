import { expect, test } from "bun:test";
import { transformEtsx } from "@namko/effect-ui-jsx";
import { plugin } from "bun";
import { Window } from "happy-dom";

const filter = /apps\/web\/src\/main\.etsx$/;
plugin({
  name: "namko-etsx",
  setup(build) {
    build.onLoad({ filter }, async ({ path }) => {
      const result = transformEtsx(await Bun.file(path).text(), { fileName: path });
      return { contents: result.text, loader: "ts" };
    });
  },
});

test("the Czech status page links to the API health response", async () => {
  const window = new Window();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  try {
    Object.defineProperty(globalThis, "document", { value: window.document, configurable: true });
    await import(new URL("../src/main.etsx", import.meta.url).pathname);
    const main = window.document.querySelector("main");
    expect(main?.querySelector("h1")?.textContent).toBe("Ňamko");
    expect(main?.querySelector('a[href="/api/health"]')?.textContent).toBe("Ověřit stav API");
  } finally {
    if (previous !== undefined) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
    await window.happyDOM.close();
  }
});
