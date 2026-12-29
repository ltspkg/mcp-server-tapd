import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { TOOL_NAMES } from "../src/tool-names.js";
import { McpStdioClient } from "./helpers/mcp-stdio.js";
import { startMockTapd } from "./helpers/mock-tapd.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function startClient(env: NodeJS.ProcessEnv = {}): McpStdioClient {
  return new McpStdioClient(
    process.execPath,
    ["--import", "tsx", join(root, "src/index.ts")],
    {
      ...process.env,
      TAPD_ACCESS_TOKEN: "test-token",
      TAPD_API_BASE_URL: "https://api.tapd.cn",
      TAPD_BASE_URL: "https://www.tapd.cn",
      ...env,
    },
  );
}

test("stdio server initializes and lists all TAPD tools", async () => {
  const client = startClient();
  try {
    const init = await client.initialize();
    assert.equal(init.result?.serverInfo && (init.result.serverInfo as { name: string }).name, "mcp-server-tapd");
    const listed = await client.request("tools/list", {});
    const tools = (listed.result?.tools as Array<{ name: string }>) ?? [];
    const names = tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, [...TOOL_NAMES].sort());
    assert.match(client.stderr, /running on stdio/);
  } finally {
    await client.close();
  }
});

test("get_user_participant_projects validates nick", async () => {
  const client = startClient({ CURRENT_USER_NICK: "" });
  try {
    await client.initialize();
    const response = await client.request("tools/call", {
      name: "get_user_participant_projects",
      arguments: {},
    });
    const text = ((response.result?.content as Array<{ text: string }>) ?? [])[0]?.text ?? "";
    assert.match(text, /用户昵称不能为空/);
  } finally {
    await client.close();
  }
});

test("get_image requires image_path", async () => {
  const client = startClient();
  try {
    await client.initialize();
    const response = await client.request("tools/call", {
      name: "get_image",
      arguments: { workspace_id: 101, options: {} },
    });
    const text = ((response.result?.content as Array<{ text: string }>) ?? [])[0]?.text ?? "";
    assert.match(text, /image_path/);
  } finally {
    await client.close();
  }
});

test("get_workspace_info calls mock TAPD API", async () => {
  const mock = await startMockTapd((req) => {
    if ((req.url ?? "").includes("/workspaces/get_workspace_info")) {
      return {
        status: 1,
        data: { Workspace: { id: "101", name: "Mock Workspace" } },
        info: "success",
      };
    }
    return { status: 1, data: {}, info: "success" };
  });
  const client = startClient({ TAPD_API_BASE_URL: mock.url });
  try {
    await client.initialize();
    const response = await client.request("tools/call", {
      name: "get_workspace_info",
      arguments: { workspace_id: 101 },
    });
    const text = ((response.result?.content as Array<{ text: string }>) ?? [])[0]?.text ?? "";
    assert.match(text, /Mock Workspace/);
    assert.equal(mock.requests.length > 0, true);
    assert.match(mock.requests[0]?.url ?? "", /s=mcp/);
    assert.equal(mock.requests[0]?.headers.authorization, "Bearer test-token");
  } finally {
    await client.close();
    await mock.close();
  }
});

test("check_list rejects missing action", async () => {
  const client = startClient();
  try {
    await client.initialize();
    const response = await client.request("tools/call", {
      name: "check_list",
      arguments: { workspace_id: 101, options: {} },
    });
    const text = JSON.stringify(response);
    assert.match(text, /action/);
  } finally {
    await client.close();
  }
});
