// Reading the web API's own description, for the API page of the admin and the one on our website.

interface Schema {
  type?: string | string[];
  const?: unknown;
  format?: string;
  pattern?: string;
  contentMediaType?: string;
  description?: string;
  default?: unknown;
  anyOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  $ref?: string;
}
export interface ApiInput {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: Schema;
}
export interface ApiOperation {
  operationId: string;
  summary: string;
  description?: string;
  tags: string[];
  parameters?: ApiInput[];
  requestBody?: { content: Record<string, { schema?: Schema }> };
}
/** What `describeApi` makes: OpenAPI, as far as a page about it needs. */
export interface ApiDescription {
  servers: { url: string }[];
  paths: Record<string, Record<string, ApiOperation>>;
  components: { schemas: Record<string, Schema> };
}
export interface Endpoint extends ApiOperation {
  method: string;
  path: string;
  /** The type of what it sends, such as `application/json`. */
  sends: string | undefined;
}

export const endpointsOf = (api: ApiDescription): Endpoint[] =>
  Object.entries(api.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({
      ...operation,
      method: method.toUpperCase(),
      path,
      sends: Object.keys(operation.requestBody?.content ?? {})[0],
    })),
  );

/** What a field holds, in a word or two. */
export function holds(schema: Schema): string {
  const one = schema.anyOf?.[0] ?? schema;
  if (one.contentMediaType === "text/markdown") return "Markdown";
  if (one.$ref) return one.$ref.split("/").at(-1)?.replace(".fields", "") ?? "";
  const type =
    [one.type ?? (one.const ? "string" : "")].flat().filter((t) => t !== "null")[0] ?? "";
  if (type === "array") return `list of ${holds(one.items ?? {}) || "objects"}`;
  if (one.format === "date-time") return "date and time";
  return { string: "text", integer: "number", boolean: "true or false" }[type] ?? type;
}

/** A body to start from: the fields it can't be published without, or else the first with words in it. */
export function exampleBody(api: ApiDescription, { path, sends, description }: Endpoint): string {
  if (sends !== "application/json") return "";
  if (path.startsWith("/media")) return JSON.stringify({ alt: "Rows of garlic" }, null, 2);
  const all = api.components.schemas[`${path.split("/")[2]}.fields`]?.properties ?? {};
  const words = Object.keys(all).filter((name) => {
    const one = all[name]?.anyOf?.[0];
    return one && holds(one) === "text" && !one.format;
  });
  const needed = words.filter((name) => description?.includes(`\`${name}\``));
  // A slug is the one with a pattern: only small letters and dashes fit.
  const value = (name: string) => (all[name]?.anyOf?.[0]?.pattern ? "hello" : "Hello");
  const names = needed.length ? needed : words.slice(0, 1);
  return JSON.stringify({ fields: Object.fromEntries(names.map((n) => [n, value(n)])) }, null, 2);
}

/** The same request for a terminal, with a key. */
export function curlOf(api: ApiDescription, endpoint: Endpoint): string {
  const { method, path, parameters = [], sends } = endpoint;
  const url = `${api.servers[0]?.url}${path.replace("{id}", "ID")}`;
  const query = parameters.find((p) => p.in === "query" && p.required);
  return [
    `curl${method === "GET" ? "" : ` -X ${method}`} "${url}${query ? `?${query.name}=garlic` : ""}"`,
    '  -H "Authorization: Bearer YOUR_KEY"',
    ...(parameters.some((p) => p.name === "If-Match") ? [`  -H 'If-Match: "VERSION"'`] : []),
    ...(sends === "application/json"
      ? [
          '  -H "Content-Type: application/json"',
          `  -d '${JSON.stringify(JSON.parse(exampleBody(api, endpoint)))}'`,
        ]
      : sends
        ? ['  -H "Content-Type: image/jpeg"', "  --data-binary @photo.jpg"]
        : []),
  ].join(" \\\n");
}
