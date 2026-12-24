import { pathSteps, pluginKind } from "@contentflurry/core";
import { type AnyNode, type Expression, type Pattern, parse } from "acorn";
import { isLinked, type PluginPermission } from "./permissions.ts";

// Works out what a plugin needs from its code, so its author doesn't write a list. It's a help and not a
// safeguard: what it finds is what the owner is asked for, and the broker checks every call against what
// they approved. What it misses is refused, and the message says what to add to `permissions`.

/** What an expression is, as far as that matters here. */
type Known =
  /** Everything a handler gets. */
  | { is: "context" }
  | { is: "part"; part: Part }
  /** A kind of content or of people, such as `content.posts`. Without a name, the code picks it as it runs. */
  | { is: "kind"; of: "content" | "people"; name: string | undefined }
  /** `content.plugins`, and one plugin in it. */
  | { is: "plugins"; plugin?: string | null }
  /** What `find` or `get` gave. `asked` is what it asked for. */
  | { is: "items"; of: "content" | "people"; name: string; asked: Asked }
  /** The item a handler is about. */
  | { is: "doc"; types: string[] }
  | { is: "text"; value: Plain }
  /** The plugin's settings, and one of them. */
  | { is: "options" }
  | { is: "option"; name: string };
type Plain = string | number | boolean;

const parts = ["content", "people", "media", "groups", "insights", "user"] as const;
type Part = (typeof parts)[number];

/** Names in the code around here. One that's hidden by another is there as undefined. */
type Scope = Map<string, Known | undefined>;

/** What one call looks at. Without `fields`, it's all of them. */
interface Asked {
  fields?: string[] | undefined;
  drafts: boolean;
  /** What every item it gets has for sure. */
  if: Record<string, Plain | object>;
  /** Whether it says at all which ones. */
  owner?: boolean;
}
const everything = (drafts = false): Asked => ({ drafts, if: {} });

/** Numbers about a page that are only for who may see what's counted about readers. */
const readerWords = new Set(["views", "visits", "reads", "likes", "seconds", "depth"]);
/** Another plugin's event, such as `reactions:hearts`. */
const othersEvent = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;
/** What an item has that isn't one of its fields. */
const onEveryItem = new Set(["id", "type", "url", "status", "editedAt"]);
/** What's worked out from an item's texts, whichever fields those are in. */
const fromTexts = new Set(["words", "summary", "embeds"]);

const nameOf = (key: AnyNode, computed: boolean): string | undefined =>
  !computed && key.type === "Identifier"
    ? key.name
    : key.type === "Literal" && typeof key.value === "string"
      ? key.value
      : undefined;

type ObjectNode = Extract<AnyNode, { type: "ObjectExpression" }>;
type Call = Extract<AnyNode, { type: "CallExpression" }>;
type Func = Extract<
  AnyNode,
  { type: "ArrowFunctionExpression" | "FunctionExpression" | "FunctionDeclaration" }
>;
const isFunction = (node: AnyNode | null | undefined): node is Func =>
  node?.type === "ArrowFunctionExpression" ||
  node?.type === "FunctionExpression" ||
  node?.type === "FunctionDeclaration";

/** Every node right under this one. */
function under(node: AnyNode): AnyNode[] {
  return Object.values(node).flatMap((value) =>
    [value].flat().filter((v): v is AnyNode => typeof v?.type === "string"),
  );
}

/** An object's parts by name, or null when some of them are only known as it runs. */
function partsOf(node: AnyNode | undefined): Map<string, Expression> | null {
  if (node?.type !== "ObjectExpression") return null;
  const found = new Map<string, Expression>();
  for (const p of (node as ObjectNode).properties) {
    const name = p.type === "Property" ? nameOf(p.key, p.computed) : undefined;
    if (p.type !== "Property" || name === undefined) return null;
    found.set(name, p.value);
  }
  return found;
}

export interface Found {
  permissions: PluginPermission[];
  /** It reads the item a handler is about, whatever kind that is. */
  doc: boolean;
  /** Where it picks a kind while it runs, such as `content[type]`. */
  unclear: string | null;
}

/** What these modules, compiled to JavaScript, need. */
export function inferPermissions(modules: readonly string[]): Found {
  const look = new Look();
  for (const code of modules) look.at(code);
  return look.found();
}

/** Posts “where categories has “news”” already says that it looks at the addresses of categories. */
const withoutImplied = (reads: PluginPermission[]): PluginPermission[] =>
  reads.filter(({ tables: [table = ""], fields }) => {
    const [type, name, ...more] = pathSteps(table);
    const from = reads.filter((r) => r.tables[0] === type);
    const said = ({ if: when }: PluginPermission) =>
      typeof when === "object" && isLinked(when[name ?? ""]);
    return !(name && !more.length && String(fields) === "slug" && from.length && from.every(said));
  });

class Look {
  private readonly reads: { table: string; asked: Asked }[] = [];
  private readonly changes: { table: string; can: "create" | "write"; fields?: string[] }[] = [];
  private readonly others = new Map<string, { can: PluginPermission["can"][number]; on: string }>();
  /** Calls whose answer nothing uses. */
  private readonly dropped = new WeakSet<AnyNode>();
  private doc = false;
  private unclear: string | null = null;
  private counts = false;
  private readerWord = false;
  /** The kind of content the events and checks in the definition are about. */
  private about: string | undefined;

  at(code: string): void {
    const tree = parse(code, { ecmaVersion: "latest", sourceType: "module" });
    this.walk(tree, new Map());
  }

  found(): Found {
    if (this.counts && this.readerWord) this.needs("see", "readers");
    return {
      permissions: [
        ...withoutImplied(this.whatItReads()),
        ...this.whatItChanges(),
        ...[...this.others.values()].map(({ can, on }) => ({ can: [can], tables: [on] })),
      ],
      doc: this.doc,
      unclear: this.unclear,
    };
  }

  /** One permission for what's live and one for drafts, for each kind. */
  private whatItReads(): PluginPermission[] {
    const tables = [...new Set(this.reads.map((r) => r.table))];
    return tables.flatMap((table) => {
      const all = this.reads.filter((r) => r.table === table).map((r) => r.asked);
      // One call may narrow by a field that another leaves out, so each needs all of them.
      const fields = all.every((a) => a.fields) ? [] : ["all"];
      fields.push(...new Set(all.flatMap((a) => a.fields ?? [])));
      return [false, true].flatMap((drafts) => {
        const some = all.filter((a) => a.drafts === drafts).map((a) => a.if);
        if (!some.length) return [];
        const always = some.some((one) => !Object.keys(one).length);
        const ifs = always ? [{}] : new Map(some.map((one) => [JSON.stringify(one), one])).values();
        return [...ifs].map((one) => ({
          can: ["see" as const],
          tables: [table],
          fields,
          if: drafts ? (always ? (true as const) : one) : { published: true, ...one },
        }));
      });
    });
  }

  private whatItChanges(): PluginPermission[] {
    const tables = [...new Set(this.changes.map((c) => c.table))];
    return tables.map((table) => {
      const all = this.changes.filter((c) => c.table === table);
      return {
        can: [...new Set(all.map((c) => c.can))].sort(),
        tables: [table],
        // Publishing isn't in `all`, and neither is a sensitive field, so they're named too.
        fields: [
          ...(all.every((c) => c.fields) ? [] : ["all"]),
          ...new Set(all.flatMap((c) => c.fields ?? [])),
        ],
      };
    });
  }

  private needs(can: PluginPermission["can"][number], on: string): void {
    this.others.set(`${can} ${on}`, { can, on });
  }

  // ---------- going through the code ----------

  private walk(node: AnyNode, scope: Scope, parent?: AnyNode): void {
    if (isFunction(node)) {
      this.inside(node, scope, parent);
      return;
    }
    switch (node.type) {
      case "ExpressionStatement": {
        const { expression: it } = node;
        this.dropped.add(it.type === "AwaitExpression" ? it.argument : it);
        break;
      }
      case "Program":
      case "BlockStatement": {
        const here: Scope = new Map(scope);
        // What's fixed for good can be used above where it's written, inside a function.
        for (const it of node.body) {
          const said = it.type === "ExportNamedDeclaration" ? it.declaration : it;
          if (said?.type === "FunctionDeclaration") here.set(said.id.name, undefined);
          if (said?.type !== "VariableDeclaration") continue;
          for (const { id, init } of said.declarations)
            this.bind(
              id,
              said.kind === "const" && init?.type === "Literal" ? this.know(init, here) : undefined,
              here,
            );
        }
        for (const it of node.body) this.walk(it, here, node);
        return;
      }
      case "VariableDeclarator":
        if (node.init) {
          this.walk(node.init, scope, node);
          this.bind(node.id, this.know(node.init, scope), scope);
        }
        return;
      case "ForOfStatement": {
        this.walk(node.right, scope, node);
        const here: Scope = new Map(scope);
        const [first] = node.left.type === "VariableDeclaration" ? node.left.declarations : [];
        if (first) this.bind(first.id, this.know(node.right, scope), here);
        this.walk(node.body, here, node);
        return;
      }
      case "Property": {
        if (node.computed) this.walk(node.key, scope, node);
        const before = this.about;
        // `"posts.published"` and `"publish:posts"` say what their handler's `doc` is.
        const name = nameOf(node.key, node.computed) ?? "";
        this.about =
          /^((?:plugins\.\w+\.)?[a-z]\w*)\.(?:published|unpublished|deleted)$/.exec(name)?.[1] ??
          /^publish:((?:plugins\.\w+\.)?[a-z]\w*)$/.exec(name)?.[1] ??
          before;
        this.walk(node.value, scope, node);
        this.about = before;
        return;
      }
      case "CallExpression":
        this.call(node, scope, parent);
        return;
      case "Identifier":
      case "MemberExpression":
        this.use(node, scope, parent);
        return;
    }
    for (const it of under(node)) this.walk(it, scope, node);
  }

  private inside(node: Func, scope: Scope, parent: AnyNode | undefined, gets?: Known): void {
    const here: Scope = new Map(scope);
    // What a list goes over is its items. Any other function may be a handler, or get what one got.
    const handler = parent?.type === "Property" || parent?.type === "MethodDefinition";
    const isCallback = parent?.type === "CallExpression";
    const types = this.typesIn(node.body);
    for (const [i, param] of node.params.entries()) {
      const first = i === 0;
      if (first && gets) {
        this.bind(param, gets, here);
        continue;
      }
      const it = param.type === "AssignmentPattern" ? param.left : param;
      if (it.type === "Identifier")
        here.set(
          it.name,
          (first && handler) || /^(ctx|context)$/.test(it.name)
            ? { is: "context" }
            : isPart(it.name) && !isCallback
              ? { is: "part", part: it.name }
              : undefined,
        );
      else this.bind(it, isCallback ? undefined : { is: "context" }, here);
    }
    // Comparing the kind it's about says which kinds it reads.
    for (const [name, known] of here)
      if (known?.is === "doc" && scope.get(name) !== known)
        here.set(name, { is: "doc", types: types.length ? types : known.types });
    for (const param of node.params)
      if (param.type === "AssignmentPattern") this.walk(param.right, here, param);
    this.walk(node.body, here, node);
  }

  /** The kinds a handler compares what it's about with, as in `doc.type !== "posts"`. */
  private typesIn(body: AnyNode): string[] {
    const found: string[] = [];
    const isType = (n: AnyNode): boolean =>
      n.type === "ChainExpression"
        ? isType(n.expression)
        : n.type === "MemberExpression" &&
          nameOf(n.property, n.computed) === "type" &&
          (n.object.type === "Identifier"
            ? n.object.name
            : nameOf(Object(n.object).property ?? n.object, false)) === "doc";
    const look = (n: AnyNode) => {
      if (n.type === "BinaryExpression" && /^[!=]==?$/.test(n.operator))
        for (const [a, b] of [
          [n.left, n.right],
          [n.right, n.left],
        ] as [AnyNode, AnyNode][])
          if (isType(a) && b.type === "Literal" && typeof b.value === "string") found.push(b.value);
      under(n).forEach(look);
    };
    look(body);
    return [...new Set(found)];
  }

  /** Give the names in a pattern what's known about them. */
  private bind(pattern: Pattern | AnyNode, known: Known | undefined, scope: Scope): void {
    switch (pattern.type) {
      case "Identifier":
        scope.set(pattern.name, known);
        return;
      case "AssignmentPattern":
        this.bind(pattern.left, known, scope);
        return;
      case "ArrayPattern":
        // The first of some items is one of them.
        for (const it of pattern.elements)
          if (it) this.bind(it, known?.is === "items" ? known : undefined, scope);
        return;
      case "ObjectPattern":
        for (const p of pattern.properties) {
          if (p.type === "RestElement") {
            this.bind(p.argument, known, scope);
            continue;
          }
          const name = nameOf(p.key, p.computed);
          const next = this.step(known, name);
          if (known?.is === "doc" && !onEveryItem.has(name ?? "")) this.readsDoc(known);
          if (name) this.word(name);
          // The words of the page it's on.
          if (known?.is === "context" && name === "texts") this.doc = true;
          this.bind(p.value, next, scope);
        }
    }
  }

  /** What `known.name` is. */
  private step(known: Known | undefined, name: string | undefined): Known | undefined {
    if (known?.is === "context" && name === "doc")
      return { is: "doc", types: this.about ? [this.about] : [] };
    if (known?.is === "context" && name === "options") return { is: "options" };
    if (known?.is === "options") return name ? { is: "option", name } : undefined;
    if (known?.is === "part" && known.part === "content" && name === "plugins")
      return { is: "plugins" };
    if (known?.is === "plugins") {
      if (known.plugin === undefined) return { is: "plugins", plugin: name ?? null };
      return {
        is: "kind",
        of: "content",
        name: name && known.plugin ? pluginKind(known.plugin, name) : undefined,
      };
    }
    if (known?.is === "part" && (known.part === "content" || known.part === "people"))
      return { is: "kind", of: known.part, name };
    // A helper may get a handler's things by any name, such as `site.content`.
    if (isPart(name) && known?.is !== "items" && known?.is !== "doc")
      return { is: "part", part: name };
    return undefined;
  }

  private know(node: AnyNode, scope: Scope): Known | undefined {
    switch (node.type) {
      case "Literal": {
        const { value } = node;
        return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
          ? { is: "text", value }
          : undefined;
      }
      case "Identifier":
        return scope.get(node.name);
      case "AwaitExpression":
        return this.know(node.argument, scope);
      case "ChainExpression":
        return this.know(node.expression, scope);
      case "MemberExpression": {
        const object = this.know(node.object, scope);
        // One of some items, such as `found[0]`.
        if (object?.is === "items" && node.computed) return object;
        const name =
          nameOf(node.property, node.computed) ?? this.text(node.property, node.computed, scope);
        return this.step(object, name);
      }
      case "CallExpression": {
        const to = this.target(node, scope);
        if (to?.on.is === "kind" && to.on.name && /^(get|find|create|update)$/.test(to.verb))
          return {
            is: "items",
            of: to.on.of,
            name: to.on.name,
            asked:
              to.on.of === "people"
                ? this.people(node, scope)
                : this.asked(this.options(node, to.verb), scope),
          };
        if (to?.on.is === "items" && /^(filter|slice|at|sort|toSorted|find)$/.test(to.verb))
          return to.on;
        return undefined;
      }
      default:
        return undefined;
    }
  }

  private text(node: AnyNode, computed: boolean, scope: Scope): string | undefined {
    const known = computed ? this.know(node, scope) : undefined;
    return known?.is === "text" ? String(known.value) : undefined;
  }

  /** The thing a call is on, and which of its verbs it is. */
  private target(node: Call, scope: Scope): { on: Known; verb: string } | null {
    const callee = node.callee.type === "ChainExpression" ? node.callee.expression : node.callee;
    if (callee.type !== "MemberExpression") return null;
    const on = this.know(callee.object, scope);
    const verb = nameOf(callee.property, callee.computed);
    return on && verb ? { on, verb } : null;
  }

  // ---------- what it uses ----------

  private use(node: AnyNode, scope: Scope, parent?: AnyNode): void {
    if (node.type === "MemberExpression") {
      const name = nameOf(node.property, node.computed);
      if (name) this.word(name);
      const on = this.know(node.object, scope);
      if (on?.is === "context" && name === "texts") this.doc = true;
      if (on?.is === "part" && on.part === "user" && name === "me") this.needs("see", "me");
      if (on?.is === "doc") {
        if (!name || !onEveryItem.has(name)) this.readsDoc(on);
        return;
      }
      const it = this.know(node, scope);
      if (it?.is === "doc") this.wholeDoc(it, parent);
      else this.walk(node.object, scope, node);
      if (node.computed) this.walk(node.property, scope, node);
      return;
    }
    const it = this.know(node, scope);
    if (it?.is === "doc") this.wholeDoc(it, parent);
  }

  /** `doc` by itself. Asking whether there is one doesn't read it, and anything else may. */
  private wholeDoc(it: Extract<Known, { is: "doc" }>, parent?: AnyNode): void {
    const only =
      parent?.type === "UnaryExpression" ||
      parent?.type === "BinaryExpression" ||
      parent?.type === "IfStatement" ||
      parent?.type === "VariableDeclarator" ||
      ((parent?.type === "LogicalExpression" || parent?.type === "ConditionalExpression") &&
        this.know(parent.type === "LogicalExpression" ? parent.right : parent.consequent, new Map())
          ?.is !== "doc");
    if (!only) this.readsDoc(it);
  }

  private readsDoc({ types }: { types: string[] }): void {
    if (types.length)
      for (const type of types) this.reads.push({ table: type, asked: everything() });
    else this.doc = true;
  }

  /** Some numbers about pages are only for who may see readers (D-199). */
  private word(name: string): void {
    if (readerWords.has(name) || othersEvent.test(name)) this.readerWord = true;
  }

  private call(node: Call, scope: Scope, parent?: AnyNode): void {
    const to = this.target(node, scope);
    if (to) this.asks(node, to.on, to.verb, scope, parent);
    const given = to?.on.is === "items" ? to.on : undefined;
    this.walk(node.callee, scope, node);
    for (const it of node.arguments)
      if (isFunction(it)) this.inside(it, scope, node, given);
      else this.walk(it, scope, node);
  }

  private asks(node: Call, on: Known, verb: string, scope: Scope, parent?: AnyNode): void {
    if (on.is === "kind" && !isVerb(verb, node)) return;
    if (on.is === "kind" && on.name === undefined) {
      this.unclear ??= on.of;
      return;
    }
    if (on.is === "part") {
      this.asksPart(on.part, verb, node.arguments, scope);
      return;
    }
    if (on.is === "doc") {
      // Following a link from it, such as `doc.related("categories")`.
      const [to] = node.arguments;
      const name = to && this.know(to, scope);
      if (verb === "comments") this.reads.push({ table: "comments", asked: everything() });
      if (verb === "related" && name?.is === "text")
        this.follows(on.types[0] ?? "", String(name.value), node.arguments[1], scope);
      return;
    }
    if (on.is === "items" && on.of === "people") {
      this.asksPeople(on.name, verb, on.asked);
      return;
    }
    if (on.is === "items") {
      this.asksItems(node, on, verb, scope);
      return;
    }
    if (on.is !== "kind") return;
    const kind = on.name as string;
    if (on.of === "content") {
      this.asksContent(node, kind, verb, scope);
      return;
    }
    // `people.members.find().email(…)` doesn't show who they are.
    const next = parent?.type === "MemberExpression" && nameOf(parent.property, parent.computed);
    if (!next || !withoutSeeing.has(next))
      this.asksPeople(kind, /^(get|find)$/.test(verb) ? "count" : verb, everything());
  }

  private asksPart(
    part: Part,
    verb: string,
    [first, second]: readonly AnyNode[],
    scope: Scope,
  ): void {
    if (part === "media" && verb === "get") this.needs("see", "images");
    if (part === "media" && verb === "create") this.needs("create", "images");
    if (part === "groups" && /^(create|update|remove)$/.test(verb)) this.needs("create", "groups");
    if (part === "user" && verb === "subscribe") this.needs("create", "subscribers");
    if (part !== "insights") return;
    this.counts = true;
    // Views in some days, or in groups, are about readers whatever is done with them.
    const options = partsOf(first);
    const event = options?.get("event");
    if (event) {
      const known = this.know(event, scope);
      if (known?.is !== "text" || othersEvent.test(String(known.value))) this.readerWord = true;
      return;
    }
    const by = options?.get("by") && this.know(options.get("by") as AnyNode, scope);
    // Its own events in groups are its own numbers.
    if (by && by.is === "text" && String(by.value) === "event") return;
    if ((verb === "get" && second) || options?.has("by") || options?.has("from"))
      this.readerWord = true;
    for (const name of partsOf(options?.get("sort"))?.keys() ?? []) this.word(name);
  }

  private asksContent(node: Call, table: string, verb: string, scope: Scope): void {
    const used = !this.dropped.has(node);
    const asked = this.asked(this.options(node, verb), scope);
    switch (verb) {
      case "get":
      case "find":
        this.read(table, asked);
        this.along(table, this.options(node, verb), scope);
        return;
      case "related": {
        const to = node.arguments[1] && this.know(node.arguments[1], scope);
        if (to?.is === "text") {
          this.read(table, { ...everything(), fields: [String(to.value)] });
          this.follows(table, String(to.value), node.arguments[2], scope);
        }
        return;
      }
      case "create":
        this.change(table, "create", node.arguments[0], used);
        return;
      case "update":
        this.change(table, "write", node.arguments[1], used);
        break;
      case "upsert": {
        // A new one gets what it's looked for by.
        const has = partsOf(partsOf(node.arguments[0])?.get("query"));
        const data = partsOf(node.arguments[1]);
        const fields = has && data ? [...new Set([...has.keys(), ...data.keys()])] : undefined;
        this.changes.push({ table, can: "create", ...(fields ? { fields } : {}) });
        this.change(table, "write", node.arguments[1], used);
        // What's there already may be a draft, and all of it comes back.
        this.read(table, everything(true));
        return;
      }
      case "publish":
        this.changes.push({ table, can: "write", fields: ["published"] });
        break;
      case "remove":
        this.needs("delete", table);
        break;
      case "versions":
        this.read(table, everything(true));
        break;
      case "revert":
        // Any field can be different in the version it goes back to.
        this.change(table, "write", undefined, used);
        break;
      case "order":
        this.read(table, everything());
        break;
      case "reorder": {
        // All of a type is put in order where it's live. What's filed under one item is a change to it.
        const within = [...(partsOf(node.arguments[1])?.keys() ?? [])][0];
        if (within) this.changes.push({ table: `${table}.${within}`, can: "write" });
        else this.changes.push({ table, can: "write", fields: ["published"] });
        break;
      }
    }
    // With a query in place of an id, it looks for it among the drafts too.
    if (node.arguments[0]?.type === "ObjectExpression")
      this.read(table, { ...asked, drafts: true, if: {} });
  }

  /** What's done with what `find` gave: to all of it, or to one of them. */
  private asksItems(
    node: Call,
    on: Extract<Known, { is: "items" }>,
    verb: string,
    scope: Scope,
  ): void {
    const { name: table } = on;
    if (verb === "insights") this.counts = true;
    if (verb === "comments") this.read("comments", everything());
    if (verb === "update") this.change(table, "write", node.arguments[0], false);
    if (verb === "publish") this.changes.push({ table, can: "write", fields: ["published"] });
    if (verb === "remove") this.needs("delete", table);
    const to = node.arguments[0] && this.know(node.arguments[0], scope);
    if (verb === "related" && to?.is === "text")
      this.follows(table, String(to.value), node.arguments[1], scope);
  }

  private asksPeople(kind: string, verb: string, asked: Asked): void {
    if (!["members", "staff", "subscribers"].includes(kind)) {
      if (verb === "unsubscribe") this.needs("delete", "subscribers");
      if (verb === "ban" || verb === "unban") this.needs("ban", "members");
      return;
    }
    if (verb === "email") this.needs("email", kind === "staff" && asked.owner ? "owner" : kind);
    else if (verb === "ban" || verb === "unban") this.needs("ban", "members");
    else if (verb === "remove") this.needs("delete", kind);
    else if (verb === "create") this.needs("create", kind);
    else if (verb === "unsubscribe") {
      this.needs("delete", "subscribers");
      if (kind !== "subscribers") this.needs("see", kind);
    } else if (/^(count|joinGroups|leaveGroups|getGroups|then|map|filter|forEach)$/.test(verb))
      this.needs("see", kind);
  }

  private read(table: string, asked: Asked): void {
    this.reads.push({ table, asked });
  }

  private change(
    table: string,
    can: "create" | "write",
    data: AnyNode | undefined,
    used: boolean,
  ): void {
    const fields = partsOf(data);
    this.changes.push({ table, can, ...(fields ? { fields: [...fields.keys()] } : {}) });
    // What comes back is the whole item, with what isn't live yet. One it made itself is open to it.
    if (used && can === "write") this.read(table, everything(true));
  }

  /** Where a link goes is only known on the site, so it's called `posts.categories` until then. */
  private follows(table: string, to: string, options: AnyNode | undefined, scope: Scope): void {
    if (to === "comments") {
      this.read("comments", everything());
      return;
    }
    this.read(table ? `${table}.${to}` : to, this.asked(options, scope));
    this.along(table ? `${table}.${to}` : to, options, scope);
  }

  private options(node: Call, verb: string): AnyNode | undefined {
    const [first, second] = node.arguments;
    return verb === "get" && second ? second : first;
  }

  // ---------- what a call asks for ----------

  private people(node: Call, scope: Scope): Asked {
    const query = partsOf(partsOf(node.arguments[0])?.get("query"));
    const role = query?.get("role");
    const known = role && this.know(role, scope);
    return { ...everything(), owner: known?.is === "text" && known.value === "owner" };
  }

  private asked(node: AnyNode | undefined, scope: Scope): Asked {
    if (!node || this.know(node, scope)?.is === "text") return everything();
    const options = partsOf(node);
    // Something put together while it runs could ask for drafts too, which is refused until that's written.
    if (!options) return everything();
    const query = options.get("query");
    const conditions = query ? partsOf(query) : new Map<string, Expression>();
    const sort = options.get("sort");
    const order = sort ? partsOf(sort) : new Map<string, Expression>();
    const drafts = options.get("drafts");
    const asksDrafts = drafts ? this.know(drafts, scope) : undefined;
    const status = conditions?.get("status");
    const state = status && this.know(status, scope);
    const fields = this.fields(options.get("fields"));
    const besides = [...(conditions?.keys() ?? []), ...(order?.keys() ?? [])];
    if (besides.some((name) => name.startsWith("insights."))) this.counts = true;
    for (const name of besides) if (name.startsWith("insights.")) this.word(name.slice(9));
    const named = besides.filter((name) => !onEveryItem.has(name) && !name.startsWith("insights."));
    return {
      fields: fields && conditions && order ? [...new Set([...fields, ...named])] : undefined,
      drafts:
        Boolean(drafts && !(asksDrafts?.is === "text" && asksDrafts.value === false)) ||
        Boolean(status && !(state?.is === "text" && state.value === "published")),
      if: Object.fromEntries(
        [...(conditions ?? [])].flatMap(([name, value]) => {
          const sure = onEveryItem.has(name) ? undefined : this.condition(value, scope);
          return sure === undefined ? [] : [[name, sure]];
        }),
      ),
    };
  }

  /** The fields it names, or undefined when it's all of them, or all but some. */
  private fields(node: AnyNode | undefined): string[] | undefined {
    const named = partsOf(node);
    if (!named) return undefined;
    const names = [...named]
      .filter(([, v]) => v.type === "Literal" && v.value === true)
      .map(([n]) => n);
    if (!names.length || names.some((n) => fromTexts.has(n))) return undefined;
    return names.filter((n) => !onEveryItem.has(n));
  }

  /** A part of a query as a permission says it, when the code says exactly what it is. */
  private condition(node: AnyNode, scope: Scope): Plain | object | undefined {
    const known = this.know(node, scope);
    if (known) return sure(known);
    const tests = partsOf(node);
    if (!tests?.size) return undefined;
    const said: Record<string, unknown> = {};
    for (const [test, than] of tests) {
      const value = sure(this.know(than, scope));
      if (test === "$in" && than.type === "ArrayExpression") {
        const all = than.elements.map((e) => (e ? sure(this.know(e, scope)) : undefined));
        if (all.includes(undefined)) return undefined;
        said.$in = all;
      } else if (value === undefined) return undefined;
      else if (test === "slug" && tests.size === 1) said.slug = value;
      else if (/^\$[gl]te?$/.test(test) && isAmount(value)) said[test] = value;
      else return undefined;
    }
    return said;
  }

  /** What it reads besides: linked items that come along, and those a query or an order goes through. */
  private along(table: string, node: AnyNode | undefined, scope: Scope): void {
    const options = partsOf(node);
    if (!options) return;
    const { drafts } = this.asked(node, scope);
    for (const [name, how] of partsOf(options.get("with")) ?? []) {
      if (name === "insights") this.counts = true;
      else if (name === "comments") this.read("comments", everything());
      else {
        this.read(`${table}.${name}`, {
          ...everything(),
          fields: this.fields(partsOf(how)?.get("fields")),
        });
        this.along(`${table}.${name}`, how, scope);
      }
    }
    const query = partsOf(options.get("query"));
    for (const [name, value] of query ?? []) {
      const inner = partsOf(value);
      const isTest = !inner?.size || [...inner.keys()].some((k) => k.startsWith("$"));
      if (inner && !isTest)
        this.read(`${table}.${name}`, {
          ...everything(drafts),
          fields: [...inner.keys()].filter((k) => !onEveryItem.has(k)),
        });
    }
  }
}

const isPart = (name: string | undefined): name is Part =>
  (parts as readonly (string | undefined)[]).includes(name);
/** A value that's the same each time, or what the owner chose for a setting. */
const sure = (known: Known | undefined): Plain | object | undefined =>
  known?.is === "text" ? known.value : known?.is === "option" ? { $option: known.name } : undefined;
/** An amount or a date, which are all that can be more or less than something in a permission. */
const isAmount = (v: Plain | object) =>
  typeof v === "number" ||
  typeof v === "object" ||
  (typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v));

const withoutSeeing = new Set(["email", "ban", "unban", "remove", "unsubscribe"]);
const verbs = new Set("get find related create update upsert publish remove".split(" "));
/** Whether it's a call to the site, and not a list that's called `content` too. */
const isVerb = (verb: string, node: Call) => verbs.has(verb) && !isFunction(node.arguments[0]);
