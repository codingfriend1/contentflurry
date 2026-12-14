// Just enough of the Workers types for the spike; install @cloudflare/workers-types for the real port.
declare module "cloudflare:workers" {
  export class DurableObject {
    ctx: DurableObjectState;
    constructor(ctx: DurableObjectState, env: unknown);
  }
}
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
interface DurableObjectState {
  storage: {
    sql: import("./sqlite.ts").SqlStorage;
    transactionSync<T>(fn: () => T): T;
  };
}
interface DurableObjectNamespace<T> {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> } & Partial<T>;
}
