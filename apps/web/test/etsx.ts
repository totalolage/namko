import { transformEtsx } from "@namko/effect-ui-jsx";
import { plugin } from "bun";

const etsx = /\.etsx$/;

// Bun loads .etsx through the same transform Vite and the type checker use.
plugin({
  name: "namko-etsx-test",
  setup(build) {
    build.onLoad({ filter: etsx }, ({ path }) =>
      Bun.file(path)
        .text()
        .then((text) => ({ contents: transformEtsx(text, { fileName: path }).text, loader: "ts" })),
    );
  },
});

export const load = () => import("../src/app/App.etsx");
