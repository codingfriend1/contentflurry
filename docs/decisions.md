# Decision log

Decisions that shape the design. New decisions go at the bottom. Each entry: id, date, decision, why, alternatives considered, status.

| ID | Date | Decision | Why | Alternatives | Status |
|---|---|---|---|---|---|
| D-001 | 2026-12-13 | TypeScript end to end on Node.js 24 LTS | One language for core, themes, admin and default plugins; low barrier like PHP had; Node permission model for render workers | Go/Rust core; Bun or Deno runtime | Accepted |
| D-002 | 2026-12-13 | SQLite (libSQL) only for MVP; Postgres in Phase 2 | Runs on one small server; one database to test; portable SQL via Drizzle | Postgres from day one; both at once | Accepted |
| D-003 | 2026-12-13 | Plugins run in Extism WebAssembly sandbox | Permissions enforced by host functions; multi-language; proven model (Shopify Functions) | In-process npm plugins; V8 isolates; Node `vm` | Accepted |
| D-004 | 2026-12-13 | Themes render in separate worker processes with Node's permission model | Themes are untrusted code; process isolation without WebAssembly's performance cost | Trusted themes; QuickJS rendering | Accepted, pending M2 spike |
| D-005 | 2026-12-13 | Coarse cache tags with differential testing | Simple, provably correct invalidation; stale content is the worst bug | Fine-grained dependency tracking; TTL-based caching | Accepted |
| D-006 | 2026-12-13 | Structure in code, site settings as versioned content | Clean deploys for developers; non-developers can still change settings | Everything in code; everything in the database | Accepted |
| D-007 | 2026-12-13 | One pending draft per document in MVP; change sets in Phase 2; no merging | Covers the key case (edit live pages safely) without merge complexity | Git-like content branches | Accepted |
| D-008 | 2026-12-13 | Rich text stored as ProseMirror JSON via Tiptap (MIT core) | Structured, Yjs-ready for Phase 2 collaboration | Lexical; Portable Text; HTML | Accepted |
| D-009 | 2026-12-13 | Admin in React 19 with React Aria Components | Accessibility primitives; ecosystem | Preact; Svelte; Solid | Accepted |
| D-010 | 2026-12-13 | REST + OpenAPI as the API; no GraphQL in MVP | Cacheable, simple permissions, typed clients | GraphQL first | Accepted |
| D-011 | 2026-12-13 | Agents propose drafts by default; publishing needs an explicit grant | Prompt-injection risk; V8 | Same permissions as humans with no extra default | Accepted |
| D-012 | 2026-12-13 | Ship as `npx create-contentflurry` and Docker in MVP; single binary later | Native dependencies (sharp, SQLite) complicate single executables | Single binary at MVP | Accepted |
| D-013 | 2026-12-13 | In-house permission matcher with a Cedar-compatible shape | Avoid an extra language and dependency before it's needed | Cedar; OpenFGA; Casbin | Accepted |
| D-014 | 2026-12-13 | Project name: ContentFlurry | Chosen by the owner; free on npm and GitHub | Tessera and ArtificialPress (taken); Hearthpress and ContentFurry (interim names) | Accepted, trademark search pending |
| D-015 | 2026-12-13 | License | See roadmap open decisions | — | Open |
| D-016 | 2026-12-14 | Build a first vertical slice ("Owner's test drive", [build plan](build-plan-slice-1.md)) through M0 to M8 before finishing each milestone in order; WordPress REST import moves into the slice | Lets the owner test install, import, AI drafting, sandboxed plugins and rollback early on a real site | Strict M0 → M8 order | Proposed |
| D-017 | 2026-12-14 | ContentFlurry runs from the Claude desktop app: shipped as an `.mcpb` desktop extension that starts the local site and its MCP server; Claude (the owner's subscription) is the AI | Owner's direction; no API keys or per-token bills; Claude desktop bundles Node so non-coders install nothing else | Built-in AI chat with bring-your-own API key; CLI-only install | Proposed |
| D-018 | 2026-12-14 | Run TypeScript directly with Node 24's type stripping (erasable syntax only, `.ts` imports); no compile step in development. Turborepo and Playwright wait until there is more than one asset build or an end-to-end test | The Claude desktop app ships Node 24.23, so the extension can run source as is; fewer tools to install and fewer dependencies | tsc or tsup build per package; Turborepo from day one | Accepted |
| D-019 | 2026-12-14 | Use Node's built-in `node:sqlite` with hand-written SQL in the broker instead of libSQL + Drizzle (supersedes the driver part of D-002) | It ships inside Node and so inside the Claude desktop app: no native module to build per platform. Field data is JSON in `versions`, so per-type tables (Drizzle's main value) aren't needed; FTS5 and WAL work. Only `packages/core/src/data/database.ts` may import it (tested) | libSQL + Drizzle; better-sqlite3 | Accepted |
