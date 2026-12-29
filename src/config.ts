import { config as loadDotenv } from "dotenv";

export type ServerMode = "stdio" | "sse" | "http" | "streamable-http";

export interface AppConfigValues {
  access_token: string | null;
  api_user: string | null;
  api_password: string | null;
  api_base_url: string;
  tapd_base_url: string;
  bot_url: string | null;
  mode: ServerMode;
  host: string;
  port: number;
  path: string;
}

function readArg(name: string): string | undefined {
  const argv = process.argv.slice(2);
  const flag = `--${name}`;
  const index = argv.indexOf(flag);
  if (index >= 0) {
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      return next;
    }
  }
  const prefixed = argv.find((item) => item.startsWith(`${flag}=`));
  if (prefixed) {
    return prefixed.slice(flag.length + 1);
  }
  return undefined;
}

function firstDefined(...values: Array<string | undefined | null>): string | undefined {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== "") {
      return value;
    }
  }
  return undefined;
}

function parseMode(value: string | undefined): ServerMode {
  if (value === "sse" || value === "http" || value === "streamable-http" || value === "stdio") {
    return value;
  }
  return "stdio";
}

export class AppConfig {
  readonly access_token: string | null;
  readonly api_user: string | null;
  readonly api_password: string | null;
  readonly api_base_url: string;
  readonly tapd_base_url: string;
  readonly bot_url: string | null;
  readonly mode: ServerMode;
  readonly host: string;
  readonly port: number;
  readonly path: string;

  constructor(values?: Partial<AppConfigValues>) {
    loadDotenv({ quiet: true });

    this.access_token =
      values?.access_token ??
      firstDefined(readArg("access-token"), process.env.TAPD_ACCESS_TOKEN) ??
      null;
    this.api_user =
      values?.api_user ?? firstDefined(readArg("api-user"), process.env.TAPD_API_USER) ?? null;
    this.api_password =
      values?.api_password ??
      firstDefined(readArg("api-password"), process.env.TAPD_API_PASSWORD) ??
      null;
    this.api_base_url =
      values?.api_base_url ??
      firstDefined(readArg("api-base-url"), process.env.TAPD_API_BASE_URL) ??
      "https://api.tapd.cn";
    this.tapd_base_url =
      values?.tapd_base_url ??
      firstDefined(readArg("tapd-base-url"), process.env.TAPD_BASE_URL) ??
      "https://www.tapd.cn";
    this.bot_url =
      values?.bot_url ?? firstDefined(readArg("bot-url"), process.env.BOT_URL) ?? null;
    this.mode = values?.mode ?? parseMode(readArg("mode"));
    this.host = values?.host ?? firstDefined(readArg("host")) ?? "0.0.0.0";
    this.port = values?.port ?? Number(firstDefined(readArg("port")) ?? "8000");
    this.path = values?.path ?? firstDefined(readArg("path")) ?? "/mcp";
  }
}
