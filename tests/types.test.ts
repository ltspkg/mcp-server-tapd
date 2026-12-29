import assert from "node:assert/strict";
import test from "node:test";
import { asArray, asObject, dumps, textResult } from "../src/types.js";

test("textResult serializes objects as pretty JSON", () => {
  const result = textResult({ status: 1 });
  assert.equal(result.content[0]?.type, "text");
  assert.equal(result.content[0]?.text, dumps({ status: 1 }));
  assert.equal(result.isError, undefined);
});

test("textResult keeps plain strings", () => {
  const result = textResult("没有找到迭代", true);
  assert.equal(result.content[0]?.text, "没有找到迭代");
  assert.equal(result.isError, true);
});

test("asObject and asArray narrow values", () => {
  assert.deepEqual(asObject({ a: 1 }), { a: 1 });
  assert.equal(asObject(["a"]), undefined);
  assert.deepEqual(asArray([1, 2]), [1, 2]);
  assert.equal(asArray({}), undefined);
});
