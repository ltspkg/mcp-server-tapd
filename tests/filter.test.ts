import assert from "node:assert/strict";
import test from "node:test";
import { AppConfig } from "../src/config.js";
import { TAPDClient } from "../src/tapd.js";

function createClient(): TAPDClient {
  return new TAPDClient(
    new AppConfig({
      access_token: "token",
      api_base_url: "https://api.tapd.cn",
      tapd_base_url: "https://www.tapd.cn",
    }),
  );
}

test("filterFields removes empty custom fields and descriptions", () => {
  const client = createClient();
  const filtered = client.filterFields([
    {
      Story: {
        id: "1",
        name: "demo",
        description: "secret",
        custom_field_1: "",
        custom_field_2: "keep-empty-check",
        custom_plan_field_1: "0",
      },
    },
  ]) as Array<{ Story: Record<string, unknown> }>;

  assert.equal(filtered[0]?.Story.id, "1");
  assert.equal(filtered[0]?.Story.custom_field_2, "keep-empty-check");
  assert.equal("description" in (filtered[0]?.Story ?? {}), false);
  assert.equal("custom_field_1" in (filtered[0]?.Story ?? {}), false);
  assert.equal("custom_plan_field_1" in (filtered[0]?.Story ?? {}), false);
});

test("filterFields keeps requested description field", () => {
  const client = createClient();
  const filtered = client.filterFields(
    [{ Bug: { id: "2", description: "need this", custom_field_1: "" } }],
    "id,description",
  ) as Array<{ Bug: Record<string, unknown> }>;

  assert.equal(filtered[0]?.Bug.description, "need this");
  assert.equal("custom_field_1" in (filtered[0]?.Bug ?? {}), false);
});

test("filterFields keeps iteration description", () => {
  const client = createClient();
  const filtered = client.filterFields([
    { Iteration: { id: "3", description: "iteration desc" } },
  ]) as Array<{ Iteration: Record<string, unknown> }>;
  assert.equal(filtered[0]?.Iteration.description, "iteration desc");
});

test("filterFieldsForCreateOrUpdate drops empty custom fields", () => {
  const client = createClient();
  const filtered = client.filterFieldsForCreateOrUpdate({
    Task: {
      id: "9",
      description: "hidden",
      custom_field_1: "",
      custom_plan_field_2: "0",
      name: "task",
    },
  }) as { Task: Record<string, unknown> };

  assert.equal(filtered.Task.name, "task");
  assert.equal("description" in filtered.Task, false);
  assert.equal("custom_field_1" in filtered.Task, false);
  assert.equal("custom_plan_field_2" in filtered.Task, false);
});
