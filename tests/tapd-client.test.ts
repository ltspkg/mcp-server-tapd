import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AppConfig } from "../src/config.js";
import { TAPDClient } from "../src/tapd.js";
import { installFetchMock, jsonResponse } from "./helpers/fetch-mock.js";

function tokenClient(): TAPDClient {
  return new TAPDClient(
    new AppConfig({
      access_token: "tapd-token",
      api_base_url: "https://api.tapd.cn",
      tapd_base_url: "https://www.tapd.cn",
    }),
  );
}

function basicClient(): TAPDClient {
  return new TAPDClient(
    new AppConfig({
      api_user: "api-user",
      api_password: "api-password",
      api_base_url: "https://api.tapd.cn",
      tapd_base_url: "https://www.tapd.cn",
    }),
  );
}

test("TAPDClient uses Bearer token headers", () => {
  const client = tokenClient();
  assert.equal(client.headers.Authorization, "Bearer tapd-token");
  assert.equal(client.headers.Via, "mcp");
  assert.equal(client.isCloudEnv(), true);
});

test("TAPDClient uses Basic auth headers", () => {
  const client = basicClient();
  const expected = `Basic ${Buffer.from("api-user:api-password").toString("base64")}`;
  assert.equal(client.headers.Authorization, expected);
});

test("getStories converts short IDs and appends s=mcp", async () => {
  const mock = installFetchMock(() =>
    jsonResponse({ status: 1, data: [{ Story: { id: "1110104801000000123" } }] }),
  );
  try {
    const client = tokenClient();
    await client.getStories({ workspace_id: 10104801, id: "123" });
    assert.equal(mock.requests.length, 1);
    const url = new URL(mock.requests[0]!.url);
    assert.equal(url.pathname, "/stories");
    assert.equal(url.searchParams.get("s"), "mcp");
    assert.equal(url.searchParams.get("id"), "1110104801000000123");
    assert.equal(url.searchParams.get("workspace_id"), "10104801");
    assert.equal(mock.requests[0]?.headers.Authorization ?? mock.requests[0]?.headers.authorization, "Bearer tapd-token");
  } finally {
    mock.restore();
  }
});

test("getBug converts comma-separated short IDs", async () => {
  const mock = installFetchMock(() => jsonResponse({ status: 1, data: [] }));
  try {
    await tokenClient().getBug({ workspace_id: 88, id: "9,10" });
    const url = new URL(mock.requests[0]!.url);
    assert.equal(url.pathname, "/bugs");
    assert.equal(url.searchParams.get("id"), "1188000000009,1188000000010");
  } finally {
    mock.restore();
  }
});

test("makeRequest throws on HTTP errors", async () => {
  const mock = installFetchMock(() => new Response("nope", { status: 401 }));
  try {
    await assert.rejects(() => tokenClient().getWorkspaceInfo(1), /TAPD API HTTP 401/);
  } finally {
    mock.restore();
  }
});

test("deleteCheckList requires current_user for company API accounts", async () => {
  await assert.rejects(
    () => basicClient().deleteCheckList({ workspace_id: 1, id: "11" }),
    /current_user/,
  );
});

test("deleteCheckList allows token auth without current_user", async () => {
  const mock = installFetchMock(() => jsonResponse({ status: 1, data: { result: true } }));
  try {
    const result = await tokenClient().deleteCheckList({ workspace_id: 1, id: "11" });
    assert.equal(result.status, 1);
    assert.equal(mock.requests[0]?.method, "DELETE");
  } finally {
    mock.restore();
  }
});

test("uploadImage rejects relative file paths", async () => {
  await assert.rejects(
    () => tokenClient().uploadImage({ workspace_id: 1, file_path: "a.png" }),
    /绝对路径/,
  );
});

test("uploadAttachment validates type and entry_id", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tapd-upload-"));
  const filePath = join(dir, "demo.txt");
  await writeFile(filePath, "hello");
  await assert.rejects(
    () => tokenClient().uploadAttachment({ workspace_id: 1, file_path: filePath, type: "wiki" }),
    /story、bug 或 task/,
  );
});

test("sendMessage requires BOT_URL", async () => {
  await assert.rejects(() => tokenClient().sendMessage("hello"), /BOT_URL/);
});

test("sendMessage posts markdown_v2 when message has no mention", async () => {
  const mock = installFetchMock(() => new Response("ok"));
  try {
    const client = new TAPDClient(
      new AppConfig({
        access_token: "tapd-token",
        bot_url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=demo",
      }),
    );
    const text = await client.sendMessage("hello");
    assert.equal(text, "ok");
    const body = JSON.parse(mock.requests[0]?.body ?? "{}") as { msgtype: string };
    assert.equal(body.msgtype, "markdown_v2");
  } finally {
    mock.restore();
  }
});

test("getAttachments fills download_url from follow-up request", async () => {
  const mock = installFetchMock((request) => {
    const url = new URL(request.url);
    if (url.pathname === "/attachments") {
      return jsonResponse({
        status: 1,
        data: [{ Attachment: { id: "att-1", filename: "a.png" } }],
      });
    }
    return jsonResponse({
      status: 1,
      data: { Attachment: { download_url: "https://file.example/a.png" } },
    });
  });
  try {
    const result = await tokenClient().getAttachments({
      workspace_id: 1,
      entry_id: "2",
      type: "story",
    });
    const first = (result.data as Array<{ Attachment: { download_url?: string } }>)[0];
    assert.equal(first?.Attachment.download_url, "https://file.example/a.png");
    assert.equal(mock.requests.length, 2);
  } finally {
    mock.restore();
  }
});
