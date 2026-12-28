import type { ApiDescription } from "@contentflurry/admin";
import { plainFieldSchema } from "@contentflurry/collections/validation";
import type { Broker, Principal } from "@contentflurry/core";
import { isCollection } from "@contentflurry/schema";

type Json = Record<string, unknown>;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const answer = (description: string, schema: Json, headers?: Json) => ({
  description,
  ...(headers ? { headers } : {}),
  content: { "application/json": { schema } },
});
const inQuery = (name: string, description: string, schema: Json = { type: "string" }) => ({
  name,
  in: "query",
  description,
  schema,
});
const idInPath = { name: "id", in: "path", required: true, schema: { type: "string" } };
const ifMatch = {
  name: "If-Match",
  in: "header",
  required: true,
  description: "The version you last saw, in quotes, so you can't overwrite a change you haven't.",
  schema: { type: "string", examples: ['"VERSION"'] },
};
const drafts = inQuery("drafts", "The latest drafts, and not what's live.", {
  type: "boolean",
  default: false,
});
const limit = inQuery("limit", "How many to answer with.", {
  type: "integer",
  minimum: 1,
  maximum: 100,
  default: 50,
});
const after = inQuery("after", "The `next` of the last answer, for the ones that follow.");
const locale = inQuery("locale", "Only this language.");
const etag = { ETag: { description: "The version, in quotes.", schema: { type: "string" } } };

const problem = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: ref("Problem") } },
});

/**
 * The kinds of content it has for someone: those with more than one item, so the design stays out, and
 * what a plugin keeps unless a role names it.
 */
export const apiTypes = (broker: Broker, who: Principal): string[] =>
  broker.roles.types().filter((t) => isCollection(broker.types[t]) && broker.may(who, "read", t));

/**
 * The web API described for tools, as OpenAPI 3.1: code generators, API testers and AI agents read
 * it. It's made for one key, with only the content, fields and actions that key has, so it tells
 * nobody about the rest.
 */
export function describeApi(
  broker: Broker,
  key: Principal,
  origin: string,
  types: string[] = apiTypes(broker, key),
): ApiDescription {
  const paths: Record<string, Json> = {};
  const schemas: Record<string, Json> = {
    Problem: {
      type: "object",
      description: "What went wrong, and how to fix it.",
      properties: {
        type: { type: "string" },
        title: { type: "string" },
        status: { type: "integer" },
        detail: { type: "string" },
        code: { type: "string", description: "Look it up in the guide to error codes." },
        fix: { type: "string" },
        reference: { type: "string" },
      },
      required: ["type", "title", "status", "detail"],
    },
    Focus: {
      type: "object",
      description: "The part that stays in view where the image is cropped, in percent.",
      properties: {
        x: { type: "number", minimum: 0, maximum: 100 },
        y: { type: "number", minimum: 0, maximum: 100 },
      },
      required: ["x", "y"],
    },
    Image: object({
      id: { type: "string" },
      filename: { type: "string" },
      type: { type: "string", examples: ["image/jpeg"] },
      bytes: { type: "integer" },
      width: { type: ["integer", "null"] },
      height: { type: ["integer", "null"] },
      alt: {
        type: "string",
        description: "What the image shows, for people who can't see it. For a PDF, its title.",
      },
      caption: { type: "string" },
      focus: ref("Focus"),
      url: { type: "string", description: "Its address on the site, starting with a slash." },
      public: { type: "boolean", description: "Whether anyone can open it at its `url`." },
      createdAt: { type: "string", format: "date-time" },
    }),
  };
  const list = (items: Json, more: Json = {}) =>
    object({
      items: { type: "array", items },
      next: {
        type: ["string", "null"],
        description: "Send it back as `after` for the next ones. Null at the end.",
      },
      ...more,
    });
  // Every request can be refused for these.
  const errors = {
    "401": problem("The key is missing, unknown or has ended."),
    "403": problem("The key works but can't do this."),
    "429": problem("Too many requests. Wait for the time in `Retry-After`."),
    default: problem("Something else went wrong. `detail` says what and `fix` what to do."),
  };
  const add = (path: string, method: string, operation: Json & { responses: Json }) => {
    paths[path] = {
      ...paths[path],
      [method]: { ...operation, responses: { ...operation.responses, ...errors } },
    };
  };

  add("/me", "get", {
    operationId: "me",
    summary: "What this key can do",
    tags: ["Site"],
    responses: {
      "200": answer(
        "The key's name and what it can do with each kind of content.",
        object({
          name: { type: "string" },
          content: {
            type: "array",
            items: object({
              type: { type: "string" },
              drafts: { type: "boolean" },
              create: { type: "boolean" },
              write: { type: "boolean" },
              publish: { type: "boolean" },
            }),
          },
        }),
      ),
    },
  });
  add("/types", "get", {
    operationId: "types",
    summary: "Each kind of content and its fields",
    tags: ["Site"],
    responses: {
      "200": answer(
        "The kinds of content this key can read.",
        object({
          types: {
            type: "array",
            items: object({
              type: { type: "string" },
              fields: { type: "array", items: { type: "object" } },
            }),
          },
        }),
      ),
    },
  });
  add("/openapi.json", "get", {
    operationId: "openapi",
    summary: "This description",
    tags: ["Site"],
    responses: { "200": answer("An OpenAPI 3.1 document.", { type: "object" }) },
  });

  for (const type of types) {
    const fields = Object.entries(broker.types[type]?.fields ?? {}).filter(([name]) =>
      broker.sees(key, type, name),
    );
    const tags = [type];
    const path = `/content/${type}`;
    schemas[`${type}.fields`] = {
      type: "object",
      properties: Object.fromEntries(
        fields.map(([name, field]) => [name, plainFieldSchema(field)]),
      ),
    };
    const required = fields.filter(([, f]) => f.required).map(([name]) => `\`${name}\``);
    const links = fields.flatMap(([name, f]) =>
      f.kind === "reference" && typeof f.to === "string" && types.includes(f.to)
        ? [{ name, to: f.to }]
        : [],
    );
    const withLinks = links.length
      ? [
          inQuery(
            "with",
            `Add what these fields link to, as \`linked\`. Separate several with commas: ${links.map((l) => `\`${l.name}\``).join(", ")}.`,
          ),
        ]
      : [];
    const seesDrafts = broker.may(key, "see", type) ? [drafts] : [];
    const item = links.length
      ? {
          allOf: [
            ref(type),
            {
              type: "object",
              properties: {
                linked: {
                  type: "object",
                  description:
                    "Only there when you asked with `with`. What isn't live is left out.",
                  properties: Object.fromEntries(
                    links.map((l) => [l.name, { type: "array", items: ref(l.to) }]),
                  ),
                },
              },
            },
          ],
        }
      : ref(type);
    schemas[type] = object({
      id: { type: "string" },
      type: { const: type },
      locale: { type: "string" },
      url: {
        type: ["string", "null"],
        description:
          "The address of its page, such as `/blog/soup`. Null until it's live, and in a kind without pages.",
      },
      status: { type: "string" },
      audience: { type: "string" },
      author: {
        type: ["string", "null"],
        description: "Who made it, as visitors see them: their public name or their role.",
      },
      version: { type: "string", description: "Send it in `If-Match` to change or publish." },
      createdAt: { type: "string", format: "date-time" },
      updatedAt: { type: "string", format: "date-time" },
      fields: ref(`${type}.fields`),
    });
    const one = (description: string) => answer(description, ref(type), etag);
    const body = (more: Json = {}) => ({
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: { fields: ref(`${type}.fields`), ...more },
            required: ["fields"],
          },
        },
      },
    });
    const missing = { "404": problem("There's nothing with this id.") };
    const changed = {
      ...missing,
      "412": problem("Someone changed it first. Read it again, then repeat your change."),
      "428": problem("The `If-Match` header is missing."),
    };

    add(path, "get", {
      operationId: `list_${type}`,
      summary: `List ${type}, newest first`,
      tags,
      parameters: [
        ...seesDrafts,
        limit,
        after,
        locale,
        ...withLinks,
        ...fields
          .filter(([, f]) => f.indexed || f.unique || f.kind === "reference")
          .map(([name, f]) =>
            inQuery(`query[${name}]`, `Only those with this \`${name}\`.`, {
              type: f.kind === "boolean" || f.kind === "number" ? f.kind : "string",
            }),
          ),
        ...links.map(({ name }) =>
          inQuery(`query[${name}.slug]`, `The same, by its slug instead of its id.`),
        ),
      ],
      responses: { "200": answer("A step of the list.", list(item)) },
    });
    add(`${path}/{id}`, "get", {
      operationId: `get_${type}`,
      summary: `Read one of ${type}`,
      tags,
      parameters: [idInPath, ...seesDrafts, ...withLinks],
      responses: { "200": answer("The item.", item, etag), ...missing },
    });
    if (broker.mayCreate(key, type))
      add(path, "post", {
        operationId: `create_${type}`,
        summary: `Make a draft in ${type}`,
        ...(required.length
          ? { description: `To be published it needs ${required.join(", ")}.` }
          : {}),
        tags,
        requestBody: body({ locale: { type: "string" } }),
        responses: { "201": one("The new draft.") },
      });
    if (broker.may(key, "write", type))
      add(`${path}/{id}`, "patch", {
        operationId: `update_${type}`,
        summary: "Change some fields of the draft",
        description: "Fields you leave out stay as they are. What's live doesn't change.",
        tags,
        parameters: [idInPath, ifMatch],
        requestBody: body(),
        responses: { "200": one("The draft as it is now."), ...changed },
      });
    if (broker.may(key, "publish", type))
      add(`${path}/{id}/publish`, "post", {
        operationId: `publish_${type}`,
        summary: "Publish the draft",
        tags,
        parameters: [idInPath, ifMatch],
        responses: { "200": one("What's live now."), ...changed },
      });
  }

  const close = { type: "boolean", description: "Whether no page had every word." };
  if (types.some((t) => broker.types[t]?.route))
    add("/search", "get", {
      operationId: "search",
      summary: "Find live pages with these words, best first",
      tags: ["Search"],
      parameters: [{ ...inQuery("q", "The words to look for."), required: true }, limit, locale],
      responses: {
        "200": answer(
          "What was found.",
          object({
            items: {
              type: "array",
              items: {
                allOf: [
                  types.length ? { oneOf: types.map(ref) } : { type: "object" },
                  object({
                    snippet: {
                      type: "string",
                      description: "Plain text around the words, which are between asterisks.",
                    },
                  }),
                ],
              },
            },
            close,
          }),
        ),
      },
    });

  const images = ["Images"];
  const image = { "200": answer("The image.", ref("Image")) };
  if (broker.may(key, "read", "images"))
    add("/media", "get", {
      operationId: "list_images",
      summary: "List images, newest first",
      tags: images,
      parameters: [
        inQuery("search", "Words in the name, description or caption."),
        inQuery("missingAlt", "Only images without a description.", { type: "boolean" }),
        after,
        limit,
      ],
      responses: {
        "200": answer("A step of the list.", list(ref("Image"), { total: { type: "integer" } })),
      },
    });
  if (broker.may(key, "create", "images"))
    add("/media", "post", {
      operationId: "add_image",
      summary: "Add an image or a PDF",
      description:
        "The file is the whole body. Adding one the site already has answers with that one.",
      tags: images,
      parameters: [
        inQuery("filename", "What the file is called."),
        inQuery("alt", "What the image shows, for people who can't see it, or a PDF's title.", {
          type: "string",
          maxLength: 500,
        }),
      ],
      requestBody: {
        required: true,
        content: Object.fromEntries(
          [
            ...["jpeg", "png", "gif", "webp", "avif"].map((kind) => `image/${kind}`),
            "application/pdf",
          ].map((type) => [type, {}]),
        ),
      },
      responses: { "201": answer("The new image.", ref("Image")), ...image },
    });
  if (broker.may(key, "read", "images"))
    add("/media/{id}", "get", {
      operationId: "get_image",
      summary: "Read about one image",
      tags: images,
      parameters: [idInPath],
      responses: image,
    });
  if (broker.may(key, "write", "images"))
    add("/media/{id}", "patch", {
      operationId: "update_image",
      summary: "Change an image's description, caption or focus",
      description: "It shows at once wherever the image is live.",
      tags: images,
      parameters: [idInPath],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                alt: { type: "string" },
                caption: { type: "string" },
                focus: ref("Focus"),
              },
            },
          },
        },
      },
      responses: image,
    });
  if (broker.may(key, "read", "images"))
    add("/media/{id}/file", "get", {
      operationId: "get_image_file",
      summary: "The file itself",
      tags: images,
      parameters: [idInPath],
      responses: {
        "200": { description: "The file.", content: { "image/*": {}, "application/pdf": {} } },
      },
    });

  return {
    openapi: "3.1.0",
    info: {
      title: "ContentFlurry web API",
      version: "1",
      description: "Made for the key that asked: it has only what that key can see and do.",
    },
    servers: [{ url: `${origin}/api/v1` }],
    security: [{ key: [] }],
    paths,
    components: {
      securitySchemes: {
        key: { type: "http", scheme: "bearer", description: "A key from Staff → Outside tools." },
      },
      schemas,
    },
  } as unknown as ApiDescription;
}

/** An answer that always has all of these. */
function object(properties: Json): Json {
  return { type: "object", properties, required: Object.keys(properties) };
}
