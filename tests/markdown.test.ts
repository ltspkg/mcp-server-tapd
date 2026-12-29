import assert from "node:assert/strict";
import test from "node:test";
import { maybeMarkdownToHtml } from "../src/markdown.js";

test("maybeMarkdownToHtml converts markdown paragraphs", () => {
  const html = maybeMarkdownToHtml("hello\n\nworld");
  assert.equal(typeof html, "string");
  assert.match(String(html), /<p>/);
});

test("maybeMarkdownToHtml converts lists", () => {
  const html = maybeMarkdownToHtml("- a\n- b");
  assert.match(String(html), /<ul>/);
});

test("maybeMarkdownToHtml leaves non-string values unchanged", () => {
  assert.equal(maybeMarkdownToHtml(undefined), undefined);
  assert.equal(maybeMarkdownToHtml(12), 12);
  assert.equal(maybeMarkdownToHtml("   "), "   ");
});
