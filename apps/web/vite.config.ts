import { effectUiJsx } from "@namko/effect-ui-jsx/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { landing } from "./landing";

const server = "http://127.0.0.1:8080";

export default defineConfig({
  plugins: [effectUiJsx(), tailwindcss(), landing],
  // The page reaches sync, sign-in, household and photo routes on the same origin.
  server: { proxy: { "/app": server, "/api": server, "/namko.svg": server } },
});
