import assert from "node:assert/strict";
import test from "node:test";
import { convertIds, toLongId } from "../src/tapd.js";

test("toLongId pads short cloud IDs", () => {
  assert.equal(toLongId("123", "10104801", true), "1110104801000000123");
});

test("toLongId pads short private-cloud IDs with prefix 10", () => {
  assert.equal(toLongId("123", "10104801", false), "1010104801000000123");
});

test("toLongId keeps already-long IDs", () => {
  assert.equal(toLongId("1110104801000000123", "10104801", true), "1110104801000000123");
});

test("toLongId trims whitespace", () => {
  assert.equal(toLongId("  7  ", "100", true), "11100000000007");
});

test("convertIds supports comma-separated IDs", () => {
  assert.equal(convertIds("1,2", "100", false), "10100000000001,10100000000002");
});

test("convertIds keeps mixed long IDs", () => {
  assert.equal(
    convertIds("1,11100000000099", "100", true),
    "11100000000001,11100000000099",
  );
});
