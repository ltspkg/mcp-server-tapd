import { marked } from "marked";

export function maybeMarkdownToHtml(value: unknown): unknown {
  if (typeof value !== "string" || value.trim() === "") {
    return value;
  }
  const html = marked.parse(value, { async: false }) as string;
  if (html.includes("<p>") || html.includes("<h") || html.includes("<ul>") || html.includes("<ol>")) {
    return html;
  }
  return value;
}
