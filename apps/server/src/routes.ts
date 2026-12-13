import * as HttpRouter from "effect/http/HttpRouter";
import * as Response from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as icon from "../../../assets/namko.svg" with { type: "text" };

const page = `<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ňamko · Stav serveru</title>
<link rel="icon" href="/namko.svg">
<style>
body{margin:0;display:grid;place-items:center;min-height:100svh;background:#fff8ea;color:#232920;font:1rem/1.5 system-ui,sans-serif}
main{text-align:center;padding:2rem 1rem}
h1{font-size:clamp(3rem,12vw,5rem);letter-spacing:-.06em;line-height:1;margin:.25em 0;color:#ba1a0d;font-style:italic}
p{margin:.5rem 0 1.5rem}
a{display:inline-block;padding:.75rem 1.25rem;border-radius:1rem;background:#105638;color:white;font-weight:650;text-decoration:none}
a:focus-visible{outline:3px solid #ba1a0d;outline-offset:4px}
</style>
</head>
<body>
<main>
<img src="/namko.svg" alt="" width="96" height="96">
<h1>Ňamko</h1>
<p>Server běží. Nákupní seznam připravujeme.</p>
<a href="/api/health">Ověřit stav API</a>
</main>
</body>
</html>`;

export const routes = Layer.mergeAll(
  HttpRouter.add("GET", "/", Response.html(page)),
  HttpRouter.add(
    "GET",
    "/namko.svg",
    Response.text(icon.default, { contentType: "image/svg+xml" }),
  ),
  HttpRouter.add(
    "GET",
    "/api/health",
    Response.json(
      { service: "namko", status: "ok" },
      {
        headers: { "cache-control": "no-store" },
      },
    ),
  ),
);
