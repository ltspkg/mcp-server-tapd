import assert from "node:assert/strict";
import test from "node:test";
import { TOOL_NAMES } from "../src/tool-names.js";

test("TOOL_NAMES contains 47 unique TAPD tools", () => {
  assert.equal(TOOL_NAMES.length, 47);
  assert.equal(new Set(TOOL_NAMES).size, 47);
  assert.equal(TOOL_NAMES.includes("check_list"), true);
  assert.equal(TOOL_NAMES.includes("get_stories_or_tasks"), true);
  assert.equal(TOOL_NAMES.includes("send_qiwei_message"), true);
});
