import { strict as assert } from "node:assert";
import { test } from "node:test";
import { specGroupAnchors } from "./spec-anchors.ts";

test("suffixes duplicate titles", () => {
  assert.deepEqual(
    specGroupAnchors([
      { title: "Display" },
      { title: "Display" },
      { title: "Display" },
    ]),
    ["spec-display", "spec-display-2", "spec-display-3"],
  );
});

test("gives Khmer and symbol-only titles unique section anchors", () => {
  assert.deepEqual(
    specGroupAnchors([
      { title: "កាមេរ៉ា" },
      { title: "ព័ត៌មានបច្ចេកទេស" },
      { title: "!!!" },
    ]),
    ["spec-section", "spec-section-2", "spec-section-3"],
  );
});

test("suffixes different titles that normalize to the same slug", () => {
  assert.deepEqual(
    specGroupAnchors([
      { title: "Display" },
      { title: "display!" },
      { title: " Display " },
    ]),
    ["spec-display", "spec-display-2", "spec-display-3"],
  );
});
