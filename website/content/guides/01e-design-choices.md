---
title: Design choices
section: Concepts
order: 8
summary: What we chose, what we didn't, and why.
---
| We chose | Over | Because |
|---|---|---|
| SQLite, in one file | Postgres or MySQL | You can copy it to back up or move, and one small server handles a busy blog |
| A WebAssembly sandbox | Plugins inside the main process, or worker threads | It's made to do only what it's handed. A worker can still reach files and the network |
| Structured text | HTML | It can be checked, searched and safely changed by AI |
| Claude with its own account | The owner's access, or no access | It's most useful inside the site, but it can be misled by what it reads |
| Passkeys | Passwords | They resist phishing, and there's nothing to reset |
| Roles that only add | Rules that take away | “What can this person do?” always has one answer |
| Webhooks that name what changed | Sending the content along | A leaked address gives little away |
| Pages drawn on the server | A single-page app | They're fast, easy to keep ready and need no JavaScript |
| A small core | Every feature built in | It stays stable. What one site needs goes in its own plugin |
| MIT | AGPL | Anyone can use and sell what they build. Someone can also sell a closed version and give nothing back |

The [decision log](https://github.com/codingfriend1/contentflurry/blob/main/docs/decisions.md) has them all.
