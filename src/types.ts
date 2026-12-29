export type JsonObject = Record<string, unknown>;

export type TapdResponse = {
  status?: number;
  data?: unknown;
  info?: string;
  [key: string]: unknown;
};

export type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

export function dumps(data: unknown): string {
  return JSON.stringify(data, null, 2);
}

export function textResult(data: unknown, isError = false): ToolResult {
  const text = typeof data === "string" ? data : dumps(data);
  return isError
    ? { content: [{ type: "text", text }], isError: true }
    : { content: [{ type: "text", text }] };
}

export function asObject(value: unknown): JsonObject | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as JsonObject;
  }
  return undefined;
}

export function asArray(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}
