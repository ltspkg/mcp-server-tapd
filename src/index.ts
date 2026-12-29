#!/usr/bin/env node
import { createServer as createHttpServer } from "node:http";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import {
  localhostHostValidation,
  localhostOriginValidation,
  toNodeHandler,
} from "@modelcontextprotocol/node";
import { AppConfig } from "./config.js";
import { TAPDClient } from "./tapd.js";
import { registerTools } from "./tools.js";

const SERVER_NAME = "mcp-server-tapd";
const SERVER_VERSION = "1.0.0";

function createTapdServer(config: AppConfig, client: TAPDClient): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  registerTools(server, client, config);
  return server;
}

async function startHttp(config: AppConfig, client: TAPDClient): Promise<void> {
  const handler = createMcpHandler(() => createTapdServer(config, client));
  const nodeHandler = toNodeHandler(handler);
  const isLoopback = config.host === "127.0.0.1" || config.host === "localhost" || config.host === "::1";
  const validateHost = isLoopback ? localhostHostValidation() : undefined;
  const validateOrigin = isLoopback ? localhostOriginValidation() : undefined;
  const path = config.path.endsWith("/") ? config.path.slice(0, -1) : config.path;

  const httpServer = createHttpServer((req, res) => {
    const url = req.url ?? "/";
    if (url !== path && url !== `${path}/` && !url.startsWith(`${path}?`)) {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }
    if (validateHost && !validateHost(req, res)) {
      return;
    }
    if (validateOrigin && !validateOrigin(req, res)) {
      return;
    }
    void nodeHandler(req, res);
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(config.port, config.host, () => resolve());
  });
  console.error(
    `${SERVER_NAME} streamable-http listening on http://${config.host}:${config.port}${path}`,
  );
}

async function main(): Promise<void> {
  const config = new AppConfig();
  const client = new TAPDClient(config);

  if (config.mode === "stdio") {
    serveStdio(() => createTapdServer(config, client));
    console.error(`${SERVER_NAME} running on stdio`);
    return;
  }

  await startHttp(config, client);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});
