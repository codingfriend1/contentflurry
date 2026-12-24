# Who may do what in the admin

Made by `who-may-what.test.ts`, which opens every page and sends every form as each role.

- **yes**: the page opened, or the form changed something
- **nothing**: let in, and nothing changed, such as a preview
- **asks**: let in, and something it needs is missing or wrong
- **sent on**: to another page, which decides for itself
- **not there**: it doesn't exist, or this role isn't told that it does
- **no**: refused

| Page or form | Owner | Manager | Editor | Writer | Designer | Community | Reviewer | Not signed in |
|---|---|---|---|---|---|---|---|---|
| GET /admin | yes | yes | yes | yes | yes | yes | yes | sign in |
| GET /admin/access | yes | yes | no | no | no | no | no | sign in |
| GET /admin/account | yes | yes | yes | yes | yes | yes | yes | sign in |
| POST /admin/account/apps/:id/end | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/account/data | yes | yes | yes | yes | yes | yes | yes | sign in |
| POST /admin/account/email | asks | asks | asks | asks | asks | asks | asks | sign in |
| POST /admin/account/email/check | asks | asks | asks | asks | asks | asks | asks | sign in |
| POST /admin/account/email/stop | nothing | nothing | nothing | nothing | nothing | nothing | nothing | sign in |
| POST /admin/account/name | yes | yes | yes | yes | yes | yes | yes | sign in |
| GET /admin/activity | yes | yes | no | no | no | no | no | sign in |
| GET /admin/activity.csv | yes | yes | no | no | no | no | no | sign in |
| POST /admin/activity/accept | nothing | no | no | no | no | no | no | sign in |
| GET /admin/addresses | yes | yes | no | no | no | no | no | sign in |
| POST /admin/addresses | yes | yes | no | no | no | no | no | sign in |
| GET /admin/admin.css | yes | yes | yes | yes | yes | yes | yes | yes |
| GET /admin/admin.js | yes | yes | yes | yes | yes | yes | yes | yes |
| GET /admin/api | yes | yes | yes | yes | yes | yes | yes | sign in |
| GET /admin/api/:group | yes | yes | yes | yes | yes | yes | yes | sign in |
| POST /admin/api/run | yes | yes | yes | yes | not there | not there | not there | sign in |
| GET /admin/approvals | yes | yes | yes | yes | yes | yes | yes | sign in |
| POST /admin/approvals/:id/refuse | nothing | nothing | nothing | nothing | nothing | nothing | nothing | sign in |
| GET /admin/area/:area | yes | yes | not there | not there | not there | not there | not there | sign in |
| POST /admin/audience/:id/everyone | yes | yes | yes | no | no | no | no | sign in |
| POST /admin/audience/:id/members | yes | yes | yes | no | no | no | no | sign in |
| POST /admin/audience/:id/team | yes | yes | yes | no | no | no | no | sign in |
| POST /admin/autosave/:type | yes | yes | yes | yes | no | no | no | sign in |
| GET /admin/backups | yes | yes | no | no | no | no | no | sign in |
| POST /admin/backups/away-off | yes | yes | no | no | no | no | no | sign in |
| POST /admin/backups/key | asks | asks | no | no | no | no | no | sign in |
| POST /admin/backups/key/confirm | asks | asks | no | no | no | no | no | sign in |
| GET /admin/backups/key/own | sent on | sent on | no | no | no | no | no | sign in |
| POST /admin/backups/key/own | asks | asks | no | no | no | no | no | sign in |
| POST /admin/backups/now | yes | yes | no | no | no | no | no | sign in |
| POST /admin/backups/restore | yes | yes | no | no | no | no | no | sign in |
| GET /admin/backups/restored | yes | yes | no | no | no | no | no | sign in |
| POST /admin/backups/send | nothing | nothing | no | no | no | no | no | sign in |
| GET /admin/backups/storage | yes | yes | no | no | no | no | no | sign in |
| POST /admin/backups/storage | nothing | nothing | no | no | no | no | no | sign in |
| POST /admin/backups/storage/save | asks | asks | no | no | no | no | no | sign in |
| GET /admin/backups/stored | asks | asks | no | no | no | no | no | sign in |
| POST /admin/backups/stored | asks | asks | no | no | no | no | no | sign in |
| GET /admin/backups/stored/restore | sent on | sent on | sent on | sent on | sent on | sent on | sent on | sign in |
| POST /admin/backups/stored/restore | asks | asks | no | no | no | no | no | sign in |
| POST /admin/bulk/:type | yes | yes | yes | nothing | no | no | asks | sign in |
| GET /admin/cdn | yes | yes | no | no | no | no | no | sign in |
| POST /admin/cdn | yes | yes | no | no | no | no | no | sign in |
| POST /admin/cdn/:action | yes | yes | no | no | no | no | no | sign in |
| GET /admin/cdn/edit | yes | yes | no | no | no | no | no | sign in |
| POST /admin/cdn/edit | nothing | nothing | no | no | no | no | no | sign in |
| GET /admin/claude | yes | yes | no | no | no | no | no | sign in |
| POST /admin/claude | yes | yes | no | no | no | no | no | sign in |
| POST /admin/claude/admin | yes | yes | no | no | no | no | no | sign in |
| POST /admin/claude/asks | yes | yes | no | no | no | no | no | sign in |
| POST /admin/claude/pause | yes | yes | no | no | no | no | no | sign in |
| GET /admin/collected/:type | yes | yes | no | no | no | no | no | sign in |
| GET /admin/comments | yes | yes | yes | no | no | yes | no | sign in |
| POST /admin/comments-on/:id/:what | yes | yes | yes | no | no | yes | no | sign in |
| POST /admin/comments/:id/:action | yes | yes | yes | not there | not there | yes | not there | sign in |
| POST /admin/comments/addresses | nothing | nothing | no | no | no | nothing | no | sign in |
| POST /admin/comments/addresses/all | yes | yes | no | no | no | yes | no | sign in |
| POST /admin/comments/off | yes | yes | no | no | no | no | no | sign in |
| GET /admin/comments/settings | yes | yes | sent on | sent on | sent on | sent on | sent on | sign in |
| POST /admin/comments/settings | yes | yes | no | no | no | no | no | sign in |
| GET /admin/compare | yes | yes | no | no | no | no | no | sign in |
| GET /admin/connect | asks | asks | asks | asks | asks | asks | asks | sign in |
| POST /admin/connect | asks | asks | asks | asks | asks | asks | asks | sign in |
| GET /admin/content/:type | yes | yes | yes | yes | no | no | yes | sign in |
| GET /admin/content/:type/order | yes | yes | not there | not there | not there | not there | not there | sign in |
| POST /admin/content/:type/order | asks | asks | not there | not there | not there | not there | not there | sign in |
| GET /admin/design/preview | yes | yes | yes | yes | yes | yes | yes | sign in |
| GET /admin/design/tokens.css | yes | yes | yes | yes | yes | yes | yes | sign in |
| POST /admin/discard/:id | yes | yes | yes | no | no | no | no | sign in |
| GET /admin/edit/:id | yes | yes | yes | no | no | no | yes | sign in |
| GET /admin/editor.js | yes | yes | yes | yes | yes | yes | yes | yes |
| GET /admin/email | yes | yes | no | no | no | no | no | sign in |
| POST /admin/email | yes | yes | no | no | no | no | no | sign in |
| POST /admin/email/:action | yes | yes | no | no | no | no | no | sign in |
| GET /admin/email/edit | yes | yes | no | no | no | no | no | sign in |
| POST /admin/email/edit | nothing | nothing | no | no | no | no | no | sign in |
| GET /admin/errors | yes | no | no | no | no | no | no | sign in |
| POST /admin/errors/clear | yes | no | no | no | no | no | no | sign in |
| GET /admin/export | yes | yes | no | no | no | no | no | sign in |
| POST /admin/export | asks | asks | no | no | no | no | no | sign in |
| POST /admin/export/file | asks | asks | no | no | no | no | no | sign in |
| POST /admin/export/plugin | asks | asks | no | no | no | no | no | sign in |
| POST /admin/export/subscribers | yes | yes | no | no | no | no | no | sign in |
| GET /admin/find.json | yes | yes | yes | yes | yes | yes | yes | sign in |
| GET /admin/fixes | yes | yes | yes | yes | yes | yes | yes | sign in |
| GET /admin/groups | yes | yes | no | no | no | yes | no | sign in |
| POST /admin/groups/:what{join\|leave} | yes | yes | no | no | no | yes | no | sign in |
| POST /admin/groups/delete | yes | yes | no | no | no | yes | no | sign in |
| POST /admin/groups/save | yes | yes | no | no | no | yes | no | sign in |
| GET /admin/import | yes | yes | no | no | no | no | no | sign in |
| POST /admin/import | asks | asks | no | no | no | no | no | sign in |
| GET /admin/invite/:token | no | no | no | no | no | no | no | no |
| POST /admin/invite/:token | no | no | no | no | no | no | no | no |
| GET /admin/keys | yes | yes | no | no | no | no | no | sign in |
| POST /admin/keys | yes | yes | no | no | no | no | no | sign in |
| POST /admin/keys/:id/end | yes | yes | no | no | no | no | no | sign in |
| GET /admin/keys/new | yes | yes | no | no | no | no | no | sign in |
| POST /admin/keys/preview | nothing | nothing | no | no | no | no | no | sign in |
| GET /admin/login | no | no | no | no | no | no | no | no |
| POST /admin/logout | yes | yes | yes | yes | yes | yes | yes | sign in |
| GET /admin/media | yes | yes | yes | yes | yes | no | yes | sign in |
| GET /admin/media/:id | yes | yes | yes | yes | yes | no | yes | sign in |
| POST /admin/media/:id | yes | yes | yes | yes | yes | no | no | sign in |
| GET /admin/media/:id/change | yes | yes | yes | yes | yes | sent on | sent on | sign in |
| POST /admin/media/:id/delete | yes | yes | yes | no | no | no | no | sign in |
| POST /admin/media/:id/replace | yes | yes | yes | yes | yes | no | no | sign in |
| POST /admin/media/bulk | yes | yes | yes | yes | yes | no | no | sign in |
| POST /admin/media/folder | yes | yes | yes | yes | yes | no | no | sign in |
| POST /admin/media/tag | yes | yes | yes | yes | yes | no | no | sign in |
| POST /admin/media/upload | yes | yes | yes | yes | yes | asks | asks | sign in |
| GET /admin/members | yes | yes | no | no | no | yes | no | sign in |
| GET /admin/members/:id | yes | yes | no | no | no | yes | no | sign in |
| POST /admin/members/:id/:action | yes | yes | no | no | no | yes | no | sign in |
| GET /admin/members/add | yes | yes | no | no | no | yes | no | sign in |
| POST /admin/members/add | yes | yes | no | no | no | yes | no | sign in |
| POST /admin/members/off | yes | yes | no | no | no | no | no | sign in |
| GET /admin/members/settings | yes | yes | sent on | sent on | sent on | sent on | sent on | sign in |
| POST /admin/members/settings | yes | yes | no | no | no | no | no | sign in |
| GET /admin/new/:type | yes | yes | yes | yes | no | no | no | sign in |
| GET /admin/passkey.js | yes | yes | yes | yes | yes | yes | yes | yes |
| POST /admin/passkey/:id/remove | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/passkey/approve | sign in | sign in | sign in | sign in | sign in | sign in | sign in | sign in |
| POST /admin/passkey/approve/options | asks | asks | asks | asks | asks | asks | asks | sign in |
| POST /admin/passkey/confirm | sign in | sign in | sign in | sign in | sign in | sign in | sign in | sign in |
| POST /admin/passkey/confirm/options | nothing | nothing | nothing | nothing | nothing | nothing | nothing | sign in |
| POST /admin/passkey/register | asks | asks | asks | asks | asks | asks | asks | sign in |
| POST /admin/passkey/register/options | nothing | nothing | nothing | nothing | nothing | nothing | nothing | sign in |
| POST /admin/passkey/signin | sign in | sign in | sign in | sign in | sign in | sign in | sign in | sign in |
| POST /admin/passkey/signin/options | nothing | nothing | nothing | nothing | nothing | nothing | nothing | nothing |
| GET /admin/people/:kind | yes | yes | no | no | no | yes | no | sign in |
| POST /admin/people/:kind/erase | yes | yes | no | no | no | yes | no | sign in |
| GET /admin/places | yes | yes | not there | not there | yes | not there | not there | sign in |
| POST /admin/places | yes | yes | not there | not there | yes | not there | not there | sign in |
| GET /admin/places/:plugin/:id | yes | yes | not there | not there | yes | not there | not there | sign in |
| POST /admin/places/:plugin/:id | yes | yes | not there | not there | yes | not there | not there | sign in |
| GET /admin/plugins | yes | yes | no | no | no | no | no | sign in |
| POST /admin/plugins/:name | yes | yes | no | no | no | no | no | sign in |
| POST /admin/plugins/:name/counted | not there | not there | not there | not there | not there | not there | not there | sign in |
| GET /admin/plugins/:name/pages/:page | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/plugins/:name/problems | yes | yes | no | no | no | no | no | sign in |
| POST /admin/plugins/:name/remove | yes | yes | no | no | no | no | no | sign in |
| POST /admin/plugins/:name/services/:service | yes | yes | no | no | no | no | no | sign in |
| GET /admin/plugins/:name/settings | yes | yes | no | no | no | no | no | sign in |
| POST /admin/plugins/:name/settings | nothing | nothing | no | no | no | no | no | sign in |
| POST /admin/plugins/:name/use | yes | yes | no | no | no | no | no | sign in |
| GET /admin/plugins/add/:name | yes | yes | no | no | no | no | no | sign in |
| POST /admin/plugins/add/:name | yes | yes | no | no | no | no | no | sign in |
| POST /admin/plugins/npm/add | yes | yes | no | no | no | no | no | sign in |
| POST /admin/plugins/npm/check | nothing | nothing | no | no | no | no | no | sign in |
| GET /admin/plugins/npm/look | sent on | sent on | no | no | no | no | no | sign in |
| POST /admin/plugins/npm/look | asks | asks | no | no | no | no | no | sign in |
| GET /admin/plugins/update/:name | yes | yes | no | no | no | no | no | sign in |
| POST /admin/plugins/update/:name | yes | yes | no | no | no | no | no | sign in |
| GET /admin/plugins/versions/:id | yes | yes | no | no | no | no | no | sign in |
| GET /admin/preview/:id | yes | yes | yes | no | no | no | yes | sign in |
| GET /admin/privacy | yes | yes | yes | yes | yes | yes | yes | sign in |
| POST /admin/privacy/forget | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/privacy/keep | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/privacy/notice | yes | yes | yes | not there | not there | not there | not there | sign in |
| POST /admin/privacy/records | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/publish/:id | yes | yes | yes | no | no | no | no | sign in |
| POST /admin/quick/:id | yes | yes | yes | no | no | no | no | sign in |
| GET /admin/readers | yes | yes | no | no | no | no | no | sign in |
| POST /admin/readers/:action | yes | yes | no | no | no | no | no | sign in |
| POST /admin/restore/:id/:version | yes | yes | yes | no | no | no | no | sign in |
| GET /admin/review | yes | yes | no | no | no | no | no | sign in |
| POST /admin/review | yes | yes | no | no | no | no | no | sign in |
| GET /admin/roles | yes | yes | no | no | no | no | no | sign in |
| GET /admin/roles/abilities | not there | not there | no | no | no | no | no | sign in |
| POST /admin/roles/abilities | not there | not there | no | no | no | no | no | sign in |
| POST /admin/roles/abilities/remove | not there | not there | no | no | no | no | no | sign in |
| GET /admin/roles/confirm | yes | yes | no | no | no | no | no | sign in |
| POST /admin/roles/confirm | yes | yes | no | no | no | no | no | sign in |
| POST /admin/roles/delete | yes | yes | no | no | no | no | no | sign in |
| GET /admin/roles/permission | yes | yes | no | no | no | no | no | sign in |
| POST /admin/roles/permission | yes | yes | no | no | no | no | no | sign in |
| POST /admin/roles/permission/preview | nothing | nothing | no | no | no | no | no | sign in |
| POST /admin/roles/permission/remove | yes | yes | no | no | no | no | no | sign in |
| POST /admin/roles/save | yes | yes | no | no | no | no | no | sign in |
| GET /admin/roles/type/:type | yes | yes | no | no | no | no | no | sign in |
| POST /admin/roles/type/:type | yes | yes | no | no | no | no | no | sign in |
| GET /admin/roles/visitors | yes | yes | no | no | no | no | no | sign in |
| POST /admin/roles/visitors | yes | yes | no | no | no | no | no | sign in |
| GET /admin/rules | yes | yes | no | no | no | no | no | sign in |
| POST /admin/rules | yes | yes | no | no | no | no | no | sign in |
| GET /admin/rules/one | yes | yes | no | no | no | no | no | sign in |
| POST /admin/rules/one | yes | yes | no | no | no | no | no | sign in |
| POST /admin/rules/one/preview | nothing | nothing | no | no | no | no | no | sign in |
| POST /admin/rules/remove | yes | yes | no | no | no | no | no | sign in |
| POST /admin/save/:type | yes | yes | yes | yes | no | no | no | sign in |
| POST /admin/schedule/:id | yes | yes | yes | no | no | no | no | sign in |
| POST /admin/sign-in/code | not there | not there | not there | not there | not there | not there | not there | not there |
| POST /admin/sign-in/email | not there | not there | not there | not there | not there | not there | not there | not there |
| GET /admin/sign-in/link | not there | not there | not there | not there | not there | not there | not there | not there |
| POST /admin/sign-in/link | not there | not there | not there | not there | not there | not there | not there | not there |
| GET /admin/singleton/:type | sent on | sent on | no | no | no | no | no | sign in |
| GET /admin/staff | yes | yes | no | no | no | no | no | sign in |
| GET /admin/staff/:id | not there | not there | no | no | no | no | no | sign in |
| POST /admin/staff/:id/:action | not there | not there | no | no | no | no | no | sign in |
| GET /admin/staff/:id/access | not there | not there | no | no | no | no | no | sign in |
| POST /admin/staff/:id/data | not there | not there | no | no | no | no | no | sign in |
| GET /admin/staff/:id/erase | yes | yes | no | no | no | no | no | sign in |
| POST /admin/staff/:id/erase | yes | yes | no | no | no | no | no | sign in |
| GET /admin/staff/invite | yes | yes | no | no | no | no | no | sign in |
| POST /admin/staff/invite | yes | yes | no | no | no | no | no | sign in |
| POST /admin/staff/preview | nothing | nothing | no | no | no | no | no | sign in |
| GET /admin/subscribers | yes | yes | no | no | no | no | no | sign in |
| POST /admin/subscribers/:id/remove | nothing | nothing | no | no | no | no | no | sign in |
| POST /admin/subscribers/about/:id/:what | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/subscribers/download | yes | yes | no | no | no | no | no | sign in |
| GET /admin/subscribers/import | sent on | sent on | sent on | sent on | sent on | sent on | sent on | sign in |
| POST /admin/subscribers/import | nothing | nothing | nothing | nothing | nothing | nothing | nothing | sign in |
| GET /admin/subscribers/look | sent on | sent on | no | no | no | no | no | sign in |
| POST /admin/subscribers/look | nothing | nothing | nothing | nothing | nothing | nothing | nothing | sign in |
| POST /admin/subscribers/off | yes | yes | no | no | no | no | no | sign in |
| GET /admin/subscribers/preview | yes | yes | no | no | no | no | no | sign in |
| GET /admin/subscribers/settings | yes | yes | no | no | no | no | no | sign in |
| POST /admin/subscribers/settings | asks | asks | no | no | no | no | no | sign in |
| POST /admin/subscribers/test | nothing | nothing | no | no | no | no | no | sign in |
| GET /admin/teams | yes | yes | no | no | no | no | no | sign in |
| POST /admin/teams/delete | yes | yes | no | no | no | no | no | sign in |
| POST /admin/teams/save | yes | yes | no | no | no | no | no | sign in |
| GET /admin/theme | yes | yes | no | no | yes | no | no | sign in |
| POST /admin/theme/:id | yes | yes | no | no | yes | no | no | sign in |
| GET /admin/theme/:id/preview | yes | yes | no | no | yes | no | no | sign in |
| GET /admin/theme/:id/styles.css | yes | yes | not there | not there | yes | not there | not there | sign in |
| GET /admin/theme/fonts/:from/:name | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/theme/gallery/:id | yes | yes | no | no | yes | no | no | sign in |
| GET /admin/theme/gallery/:id/preview | yes | yes | no | no | yes | no | no | sign in |
| GET /admin/theme/gallery/:id/styles.css | yes | yes | not there | not there | yes | not there | not there | sign in |
| POST /admin/theme/npm/check | nothing | nothing | no | no | no | no | no | sign in |
| GET /admin/theme/npm/look | sent on | sent on | no | no | no | no | no | sign in |
| POST /admin/theme/npm/look | asks | asks | no | no | no | no | no | sign in |
| GET /admin/theme/npm/preview | asks | asks | no | no | no | no | no | sign in |
| POST /admin/theme/npm/remove | yes | yes | no | no | yes | no | no | sign in |
| GET /admin/theme/npm/styles.css | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/theme/npm/use | yes | yes | no | no | no | no | no | sign in |
| POST /admin/theme/original | yes | yes | no | no | yes | no | no | sign in |
| POST /admin/theme/pages/:slug | nothing | nothing | nothing | nothing | nothing | nothing | nothing | sign in |
| POST /admin/theme/settings/:theme/erase | yes | yes | no | no | yes | no | no | sign in |
| GET /admin/theme/update | sent on | sent on | no | no | sent on | no | no | sign in |
| POST /admin/theme/update | asks | asks | no | no | asks | no | no | sign in |
| GET /admin/theme/update/preview | asks | asks | no | no | asks | no | no | sign in |
| GET /admin/theme/update/styles.css | not there | not there | not there | not there | not there | not there | not there | sign in |
| GET /admin/trash | yes | yes | yes | yes | yes | yes | yes | sign in |
| POST /admin/trash | yes | yes | yes | nothing | nothing | nothing | nothing | sign in |
| POST /admin/trash/:id | yes | yes | yes | no | no | no | no | sign in |
| GET /admin/types | yes | yes | no | no | no | no | no | sign in |
| POST /admin/types/back | yes | yes | no | no | no | no | no | sign in |
| POST /admin/types/call | not there | not there | no | no | no | no | no | sign in |
| GET /admin/types/change | not there | not there | no | no | no | no | no | sign in |
| GET /admin/types/field | yes | yes | no | no | no | no | no | sign in |
| POST /admin/types/field | yes | yes | no | no | no | no | no | sign in |
| POST /admin/types/link | not there | not there | no | no | no | no | no | sign in |
| POST /admin/types/move | nothing | nothing | no | no | no | no | no | sign in |
| GET /admin/types/move-items | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/types/move-items | not there | not there | no | no | no | no | no | sign in |
| GET /admin/types/new | yes | yes | no | no | no | no | no | sign in |
| POST /admin/types/new | yes | yes | no | no | no | no | no | sign in |
| POST /admin/types/remove | yes | yes | no | no | no | no | no | sign in |
| POST /admin/types/remove-type | yes | yes | no | no | no | no | no | sign in |
| POST /admin/types/rename | not there | not there | no | no | no | no | no | sign in |
| POST /admin/unpublish/:id | yes | yes | yes | no | no | no | no | sign in |
| POST /admin/unschedule/:id | yes | yes | yes | no | no | no | no | sign in |
| GET /admin/updates | yes | yes | no | no | no | no | no | sign in |
| POST /admin/updates/check | yes | yes | no | no | no | no | no | sign in |
| POST /admin/updates/install | not there | not there | not there | not there | not there | not there | not there | sign in |
| POST /admin/updates/now | yes | yes | no | no | no | no | no | sign in |
| GET /admin/versions/:id | yes | yes | yes | no | no | no | yes | sign in |
| POST /admin/views/:type | yes | yes | yes | yes | no | no | yes | sign in |
| POST /admin/views/remove/:type | yes | yes | no | no | no | no | no | sign in |
| POST /admin/webhooks | yes | yes | no | no | no | no | no | sign in |
| GET /admin/webhooks/:id | yes | yes | no | no | no | no | no | sign in |
| POST /admin/webhooks/:id | yes | yes | no | no | no | no | no | sign in |
| POST /admin/webhooks/:id/:action | yes | yes | no | no | no | no | no | sign in |
| GET /admin/webhooks/new | yes | yes | no | no | no | no | no | sign in |
| GET /admin/welcome | sent on | sent on | sent on | sent on | sent on | sent on | sent on | sign in |
| POST /admin/welcome | yes | yes | no | no | no | no | no | sign in |
