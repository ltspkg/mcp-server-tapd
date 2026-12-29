import assert from "node:assert/strict";
import test from "node:test";
import { AppConfig } from "../src/config.js";

test("AppConfig uses TAPD defaults", () => {
  const config = new AppConfig({
    access_token: "token",
    api_base_url: "https://api.tapd.cn",
    tapd_base_url: "https://www.tapd.cn",
  });
  assert.equal(config.access_token, "token");
  assert.equal(config.api_base_url, "https://api.tapd.cn");
  assert.equal(config.tapd_base_url, "https://www.tapd.cn");
  assert.equal(config.mode, "stdio");
  assert.equal(config.port, 8000);
  assert.equal(config.path, "/mcp");
});

test("AppConfig prefers explicit constructor values", () => {
  const config = new AppConfig({
    api_user: "api-user",
    api_password: "api-password",
    mode: "streamable-http",
    host: "127.0.0.1",
    port: 9000,
    path: "/tapd",
    bot_url: "https://example.com/bot",
  });
  assert.equal(config.api_user, "api-user");
  assert.equal(config.api_password, "api-password");
  assert.equal(config.mode, "streamable-http");
  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.port, 9000);
  assert.equal(config.path, "/tapd");
  assert.equal(config.bot_url, "https://example.com/bot");
});
