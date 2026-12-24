// How long the work around passkeys takes: signing in, listing them, and the pages that check a sign-in.
// Made-up content of about the size of a real blog. Run with `node scripts/bench-passkeys.ts`.
import { performance } from "node:perf_hooks";
import { testSite } from "../packages/testing/test-site.ts";

const { site, owner, close } = await testSite();
const { broker } = site;
const publish = (type: string, data: Record<string, unknown>) =>
  broker.publish(owner, broker.createDraft(owner, type, data).id);
publish("branding", { title: "Bench", timezone: "UTC" });
for (let i = 0; i < 200; i++) publish("posts", { title: `Post ${i}`, slug: `post-${i}` });
for (let i = 0; i < 3; i++)
  broker.passkeys.create(owner, { id: `key-${i}`, publicKey: "pk", counter: 0, name: `Key ${i}` });
const session = broker.passkeys.signIn("key-0", 1);
const cookie = `cf_session=${session}`;

function time(name: string, runs: number, work: (i: number) => unknown) {
  for (let i = 0; i < Math.min(50, runs); i++) work(i);
  const start = performance.now();
  for (let i = 0; i < runs; i++) work(i);
  const each = ((performance.now() - start) / runs) * 1000;
  process.stdout.write(`${name.padEnd(36)} ${each.toFixed(1).padStart(9)} µs\n`);
}
async function timeAsync(name: string, runs: number, work: (i: number) => Promise<unknown>) {
  for (let i = 0; i < 20; i++) await work(i);
  const start = performance.now();
  for (let i = 0; i < runs; i++) await work(i);
  const each = ((performance.now() - start) / runs) * 1000;
  process.stdout.write(`${name.padEnd(36)} ${each.toFixed(1).padStart(9)} µs\n`);
}

time("list your passkeys", 20000, () => broker.passkeys.find(owner));
time("find a passkey to check a sign-in", 20000, () => broker.passkeys.toCheck("key-1"));
time("sign in with a passkey", 2000, (i) => broker.passkeys.signIn("key-2", i + 2));
const page = async (url: string, headers: Record<string, string> = {}) =>
  (await site.app.request(`http://localhost${url}`, { headers })).text();
await timeAsync("a post, as a visitor", 2000, (i) => page(`/blog/post-${i % 200}`));
await timeAsync("an admin page, signed in", 500, () => page("/admin/account", { cookie }));
close();
