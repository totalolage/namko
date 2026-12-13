import { expect, test } from "bun:test";
import { mapper } from "../server.mjs";
import { transformEtsx } from "../transform.mjs";
import { effectUiJsx } from "../vite-plugin.mjs";

const source =
  "const page = <><Table<Row> {...props} rows={rows} enabled><span>{label}</span>text</Table></>;";
const fileName = "table.etsx";

test("the content mapper emits curried components, fragments, spreads and expression props", async () => {
  const result = await mapper.transform(
    { content: source, fileName, projectHandle: "table" },
    {
      openProjectParams: { projectHandle: "table", configFileName: "", compilerOptions: {} },
      positionEncoding: "utf-16",
    },
  );
  expect(result.diagnostics).toBeUndefined();
  expect(result.text).toContain("__effectUiFrag(__effectUiComp(Table<Row>)({ ...(props),");
  expect(result.text).toContain('"rows": (rows), "enabled": true');
  expect(result.text).toContain('children: [__effectUiTag("span", null, (label)), "text"]');
  expect(result.mappings.length).toBeGreaterThan(0);
});

test("maps invalid syntax and unsupported children back to the source", () => {
  const invalid = "const view = <p>{...rows}</p>";
  const result = transformEtsx(invalid);
  expect(result.diagnostics[0].start).toBe(invalid.indexOf("{...rows}"));
  expect(result.diagnostics[0].code).toBe(2);
  expect(transformEtsx("const view = <p>").diagnostics[0].code).toBe(1);
  expect(transformEtsx("const x = 1").text).toBe("const x = 1");
});

test("Vite compiles the transformed ETSX, maps its source, and skips raw imports", async () => {
  const plugin = effectUiJsx();
  const compiled = await plugin.transform(source, fileName + "?import");
  expect(compiled.code).toContain("__effectUiComp(Table)(");
  expect(compiled.map.sourcesContent).toContain(source);
  expect(await plugin.transform(source, fileName + "?raw")).toBeUndefined();
  expect(await plugin.transform(source, fileName + "?url")).toBeUndefined();
  expect(await plugin.transform(source, "page.ts")).toBeUndefined();
});
