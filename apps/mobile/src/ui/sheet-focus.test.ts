import { expect, test } from "bun:test";
import { fieldFocus } from "./sheet-focus";

test("Android sheet autofocus waits for the modal window", () => {
  expect(fieldFocus({ autoFocus: true, shown: false })).toBe("none");
  expect(fieldFocus({ autoFocus: true, shown: true })).toBe("onShow");
});

test("other platforms retain mount autofocus and editing never requests focus", () => {
  expect(fieldFocus({ autoFocus: true, shown: undefined })).toBe("mount");
  for (const shown of [undefined, false, true]) {
    expect(fieldFocus({ autoFocus: false, shown })).toBe("none");
    expect(fieldFocus({ autoFocus: undefined, shown })).toBe("none");
  }
});
