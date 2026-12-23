# Outbound

Send a request to an address someone typed, without letting it reach this computer or its network.

```ts
import { sendOutside } from "@contentflurry/outbound";

const answer = await sendOutside(
  "https://hooks.example.com/new-post",
  { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(post) },
  { timeoutMs: 10_000, maxBytes: 64_000 },
);
if ("problem" in answer) console.log(answer.problem); // "The address leads to this computer or a private network"
else console.log(answer.status, answer.body);
```

- The address is checked where the connection is made, so a name that points somewhere else by then still can't get through. Each request makes a new connection.
- Redirects aren't followed.
- Each problem is a plain sentence: not found, nothing listening, an invalid certificate, no answer in time, an answer too large.
- `isPublicAddress(ip)` says whether an IP address is on the public internet. Never public: this machine, private networks, cloud metadata addresses, and the IPv6 ranges that can hide a private IPv4 address.
- `lookupOf(allowed)` and `refusedIp(host, allowed)` apply the same check to a connection you make yourself, such as one that streams a file.
