// Served as a file so the admin's CSP can forbid inline styles and scripts.
export const adminCss = `
:root { color-scheme:light dark; --bg:#f5f3ef; --card:#fff; --side:#efece6; --text:#1f1d1a; --muted:#6b665e; --line:#e8e3db; --line-strong:#d9d2c7; --soft:#f8f6f2; --accent:#2b6b59; --accent-2:#3f8f77; --accent-soft:#e2eee8; --accent-text:#fff; --danger:#b3261e; --danger-soft:#fbe9e7; --ok:#2a7044; --ok-soft:#e3f1e8; --warn:#8a570e; --warn-soft:#f8eedd; --radius:16px; --radius-sm:10px; --shadow-sm:0 1px 2px rgb(31 29 26 / .05); --shadow:0 1px 2px rgb(31 29 26 / .04), 0 4px 16px rgb(31 29 26 / .05); --shadow-lg:0 2px 6px rgb(31 29 26 / .06), 0 18px 48px rgb(31 29 26 / .16); --ring:0 0 0 3px color-mix(in srgb, var(--accent) 28%, transparent); --ease:cubic-bezier(.2,.8,.2,1); }
@media (prefers-color-scheme: dark) { :root { --bg:#141412; --card:#1c1b19; --side:#191816; --text:#edebe6; --muted:#a29d94; --line:#2b2926; --line-strong:#3a3733; --soft:#22211e; --accent:#7cc4a8; --accent-2:#5fae90; --accent-soft:#1f3229; --accent-text:#0e211a; --danger:#f2b8b5; --danger-soft:#3a1d1b; --ok:#86d19e; --ok-soft:#1c3124; --warn:#f0c27a; --warn-soft:#3a2e1a; --shadow-sm:0 1px 2px rgb(0 0 0 / .3); --shadow:0 1px 2px rgb(0 0 0 / .3), 0 6px 20px rgb(0 0 0 / .25); --shadow-lg:0 4px 10px rgb(0 0 0 / .35), 0 24px 60px rgb(0 0 0 / .5); } }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust:100%; }
body { margin:0; background:var(--bg); color:var(--text); font:15px/1.55 ui-sans-serif,-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif; font-feature-settings:"cv11","ss01"; text-rendering:optimizeLegibility; -webkit-font-smoothing:antialiased; }
a { color:var(--accent); }
body:has(> .bar) { padding-left:15rem; }
.bar { position:fixed; inset:0 auto 0 0; width:15rem; display:flex; flex-direction:column; gap:.2rem; padding:1.1rem .85rem; background:var(--side); border-right:1px solid var(--line); overflow-y:auto; }
.logo { display:flex; align-items:center; gap:.55rem; padding:.2rem .5rem 1.1rem; font-weight:700; color:var(--text); text-decoration:none; letter-spacing:-.01em; }
.mark { width:24px; height:24px; flex:none; }
.bar nav { display:flex; flex-direction:column; gap:.1rem; }
.bar nav a { display:flex; align-items:center; gap:.65rem; padding:.5rem .65rem; border-radius:var(--radius-sm); color:var(--text); text-decoration:none; font-weight:550; opacity:.85; }
.bar nav a:hover { background:var(--soft); opacity:1; }
.bar nav a[aria-current] { background:var(--accent-soft); color:var(--accent); opacity:1; }
.bar nav .viewsite { margin-top:.6rem; padding-top:.85rem; border-top:1px solid var(--line); border-radius:0 0 var(--radius-sm) var(--radius-sm); color:var(--muted); opacity:1; }
.icon { width:18px; height:18px; flex:none; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
/* The current area's pages, nested under it in the sidebar. */
.subnav { display:flex; flex-direction:column; gap:.05rem; margin:.1rem 0 .4rem 1.55rem; padding-left:.6rem; border-left:1px solid var(--line-strong); }
.bar .subnav a { padding:.32rem .6rem; font-weight:500; font-size:.9rem; color:var(--muted); opacity:1; }
.bar .subnav a:hover { color:var(--text); }
.bar .subnav a[aria-current] { background:transparent; color:var(--accent); font-weight:650; }
.join-form { margin-top:1.1rem; }
.filters { display:flex; flex-wrap:wrap; gap:.75rem 1rem; align-items:flex-end; }
.filters label { display:flex; flex-direction:column; gap:.2rem; font-size:.9rem; }
.filters label.inline { flex-direction:row; align-items:center; align-self:center; }
input[type=checkbox], input[type=radio] { accent-color:var(--accent); }
.filters input[type=search] { min-width:16rem; }
.selectable li { display:flex; flex-wrap:wrap; gap:.4rem .6rem; align-items:center; }
.selectable input[type=checkbox] { width:1.1rem; height:1.1rem; }
.bulk { display:flex; flex-wrap:wrap; gap:.75rem; align-items:flex-end; margin-top:1rem; padding-top:1rem; border-top:1px solid var(--line); }
.bulk label { display:flex; flex-direction:column; gap:.2rem; font-size:.9rem; }
.pager { display:flex; gap:1.25rem; align-items:center; justify-content:center; margin:1rem 0; }
.badge.scheduled { border-color:var(--accent); color:var(--accent); }
.media-field { border:0; padding:0; margin:0 0 1rem; min-width:0; }
.media-field legend { font-weight:600; padding:0; margin-bottom:.35rem; }
.media-current { display:flex; gap:.9rem; align-items:center; margin-bottom:.6rem; }
.media-current img { width:7rem; aspect-ratio:4/3; object-fit:cover; border-radius:8px; border:1px solid var(--line); background:var(--bg); }
.media-current div { display:flex; flex-direction:column; gap:.15rem; min-width:0; overflow-wrap:anywhere; font-size:.9rem; }
.media-current p { margin:0; }
.media-choose > summary { list-style:none; cursor:pointer; display:inline-block; }
.media-choose > summary::-webkit-details-marker { display:none; }
.media-options { display:grid; grid-template-columns:repeat(auto-fill, minmax(7.5rem, 1fr)); gap:.5rem; max-height:22rem; overflow:auto; margin:.75rem 0 .5rem; padding:.25rem; }
.media-option { position:relative; display:flex; flex-direction:column; gap:.25rem; padding:.35rem; border:1px solid var(--line); border-radius:8px; background:var(--card); font-size:.78rem; cursor:pointer; overflow-wrap:anywhere; }
.media-option input { position:absolute; opacity:0; inset:0; margin:0; cursor:pointer; }
.media-option img { width:100%; aspect-ratio:4/3; object-fit:cover; border-radius:5px; background:var(--bg); }
.media-option.none { justify-content:center; align-items:center; min-height:6rem; color:var(--muted); }
.media-option:has(input:checked) { border-color:var(--accent); box-shadow:0 0 0 2px var(--accent); }
.media-option:has(input:focus-visible) { outline:2px solid var(--accent); outline-offset:2px; }
.autosave-status { grid-area:status; justify-self:end; font-size:.85rem; white-space:nowrap; align-self:center; }
.autosave-status.error { color:var(--danger); white-space:normal; }
.slash-menu { position:fixed; z-index:50; width:16rem; max-height:18rem; overflow:auto; margin:0; padding:.3rem; list-style:none; background:var(--card); border:1px solid var(--line); border-radius:10px; box-shadow:0 8px 24px rgb(0 0 0 / 14%); }
.slash-menu li { display:flex; flex-direction:column; padding:.4rem .6rem; border-radius:7px; cursor:pointer; }
.slash-menu li span { font-size:.8rem; color:var(--muted); }
.slash-menu li[aria-selected="true"] { background:var(--accent-soft); }
.slash-menu li[aria-selected="true"] strong { color:var(--accent); }
.compare-pick { display:flex; flex-wrap:wrap; gap:.5rem .75rem; align-items:center; }
.compare-pick select { flex:1 1 14rem; min-width:0; }
.diff h2 { font-size:1rem; margin:0 0 .6rem; }
.diff-text { white-space:pre-wrap; overflow-wrap:anywhere; font-family:ui-monospace, "SF Mono", Menlo, monospace; font-size:.88rem; line-height:1.6; }
ins { background:var(--ok-soft); color:var(--ok); text-decoration:none; border-radius:3px; }
del { background:color-mix(in srgb, var(--danger) 14%, transparent); color:var(--danger); border-radius:3px; }
.diff-key ins, .diff-key del { padding:0 .3rem; }
.before-after { display:grid; grid-template-columns:auto 1fr; gap:.3rem .9rem; margin:0; }
.before-after dt { color:var(--muted); font-size:.85rem; }
.before-after dd { margin:0; overflow-wrap:anywhere; }
.device-preview > input { position:absolute; opacity:0; pointer-events:none; }
.device-bar { display:flex; flex-wrap:wrap; gap:.6rem 1rem; align-items:center; justify-content:space-between; margin-bottom:1rem; }
.device-pick { display:inline-flex; padding:3px; gap:2px; background:var(--soft); border:1px solid var(--line); border-radius:999px; }
.device-pick label { padding:.35rem .9rem; border-radius:999px; cursor:pointer; font-size:.9rem; color:var(--muted); }
#device-phone:checked ~ .device-bar label[for="device-phone"], #device-tablet:checked ~ .device-bar label[for="device-tablet"], #device-full:checked ~ .device-bar label[for="device-full"] { background:var(--card); color:var(--text); box-shadow:0 1px 3px rgb(0 0 0 / 10%); }
.device-preview > input:focus-visible ~ .device-bar .device-pick { outline:2px solid var(--accent); outline-offset:2px; }
.device-stage { display:flex; justify-content:center; padding:1rem; background:var(--soft); border:1px solid var(--line); border-radius:var(--radius); overflow:auto; }
.device-stage iframe { width:390px; max-width:100%; height:min(80vh, 844px); border:1px solid var(--line-strong); border-radius:28px; background:#fff; transition:width .2s; }
#device-tablet:checked ~ .device-stage iframe { width:820px; border-radius:18px; }
#device-full:checked ~ .device-stage iframe { width:100%; border-radius:8px; }
.badge.low { background:transparent; color:var(--danger); border:1px solid currentColor; }
.notice { padding:.7rem 1rem; background:var(--accent-soft); color:var(--text); border-radius:var(--radius-sm); }
.field.color .swatch-row { display:flex; align-items:center; gap:.75rem; flex-wrap:wrap; }
.field.color input[type=color] { width:3rem; height:2.25rem; padding:.1rem; border:1px solid var(--line); border-radius:6px; background:var(--card); }
label.inline { display:inline-flex; align-items:center; gap:.35rem; font-weight:400; }
.design-preview { grid-column:1 / -1; }
.design-preview iframe { width:100%; height:38rem; border:1px solid var(--line); border-radius:8px; background:#fff; }
.contrast { list-style:none; padding:0; margin:0 0 .75rem; display:grid; gap:.35rem; }
.contrast li::before { display:inline-block; width:1.25rem; font-weight:700; }
.contrast li.ok::before { content:"✓"; color:var(--ok); }
.contrast li.low::before { content:"!"; color:var(--danger); }
.user { position:relative; margin-top:auto; padding-top:.75rem; border-top:1px solid var(--line); font-size:.9rem; }
.user summary { list-style:none; display:flex; align-items:center; gap:.55rem; padding:.4rem; border-radius:var(--radius-sm); cursor:pointer; font-weight:600; }
.user summary::-webkit-details-marker { display:none; }
.user summary:hover, .user[open] summary { background:var(--soft); }
.user .who { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.user-menu { position:absolute; left:0; right:0; bottom:calc(100% + .3rem); z-index:20; display:flex; flex-direction:column; padding:.3rem; background:var(--card); border:1px solid var(--line-strong); border-radius:var(--radius-sm); box-shadow:0 8px 24px rgb(0 0 0 / .12); }
.user-menu a, .user-menu button.link { display:block; width:100%; text-align:left; padding:.5rem .6rem; border:0; border-radius:6px; background:none; color:var(--text); font:inherit; text-decoration:none; cursor:pointer; }
.user-menu a:hover, .user-menu button.link:hover { background:var(--soft); }
.user-menu form { margin:0; }
.avatar { width:30px; height:30px; flex:none; border-radius:50%; display:grid; place-items:center; background:var(--accent-soft); color:var(--accent); font-size:.75rem; font-weight:700; }
.narrow { max-width:32rem; margin:2rem auto; }
.sign-in-logo { display:block; max-width:min(100%, 14rem); max-height:4.5rem; width:auto; height:auto; margin:0 0 1rem; }
.sign-in-site { margin:0 0 .25rem; font-weight:600; color:var(--muted); }
.people li { display:flex; justify-content:space-between; gap:1rem; flex-wrap:wrap; align-items:flex-start; }
.row-actions { display:flex; gap:.5rem; flex-wrap:wrap; align-items:center; }
.row-actions form { display:inline-flex; gap:.35rem; align-items:center; }
.roles { display:grid; grid-template-columns:max-content 1fr; gap:.25rem 1rem; font-size:.9rem; margin:1rem 0 0; }
.roles dt { font-weight:600; }
.roles dd { margin:0; color:var(--muted); }
.menu table { width:100%; border-collapse:collapse; }
.menu th { text-align:left; font-size:.85rem; font-weight:600; padding:.25rem .35rem; }
.menu td { padding:.25rem .35rem; vertical-align:middle; position:relative; }
.menu td:first-child input { width:4.5rem; }
.menu input, .menu select { width:100%; }
.menu tr.child td:nth-child(2) { padding-left:1.75rem; }
/* With the drag script, the handle column comes first and the Order numbers are kept but hidden. */
.menu table.draggable td:nth-child(2), .menu table.draggable th:nth-child(2) { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); padding:0; }
.menu table.draggable tr.child td:nth-child(2) { padding:0; }
.menu table.draggable tr.child td:nth-child(3) { padding-left:1.75rem; }
.menu table.draggable tr.child td:nth-child(3)::before { content:"↳"; position:absolute; margin-left:-1.2rem; margin-top:.45rem; color:var(--muted); }
.drag-handle { width:2.4rem; height:2.4rem; padding:0; border:1px solid transparent; background:none; color:var(--muted); font-size:1.2rem; line-height:1; cursor:grab; touch-action:none; border-radius:var(--radius-sm); }
.drag-handle:hover, .drag-handle:focus-visible { border-color:var(--line-strong); color:var(--text); }
.menu tr.dragging { background:var(--accent-soft); }
.menu tr.dragging .drag-handle { cursor:grabbing; }
.menu table.draggable tr.child td:nth-child(2)::before { content:none; }
.menu tr.child td:nth-child(2)::before { content:"↳"; position:absolute; margin-left:-1.2rem; margin-top:.45rem; color:var(--muted); }
/* Phones: each draggable row becomes a small card: handle and label on top, address and where below. */
@media (max-width: 50rem) {
  .menu table.draggable thead { display:none; }
  .menu table.draggable tbody tr { display:grid; grid-template-columns:2.6rem 1fr; gap:.4rem; padding:.6rem 0; border-top:1px solid var(--line); }
  .menu table.draggable td { padding:0; }
  .menu table.draggable td:nth-child(1) { grid-row:1 / span 3; align-self:start; }
  .menu table.draggable td:nth-child(3), .menu table.draggable td:nth-child(4), .menu table.draggable td:nth-child(5) { grid-column:2; }
  .menu table.draggable tr.child td:nth-child(3) { padding-left:1.5rem; }
  .menu table.draggable tr.child td:nth-child(3)::before { margin-left:-1.3rem; }
}
.post-order table { margin-top:.5rem; }
.post-order table.draggable :is(th, td):first-child { width:3rem; }
.post-order tbody tr { border-top:1px solid var(--line); }
.post-order td:last-child { white-space:nowrap; text-align:right; }
.post-order th:last-child { text-align:right; }
@media (max-width: 50rem) {
  .menu.post-order table.draggable tbody tr { grid-template-columns:2.6rem 1fr auto; align-items:center; }
  .menu.post-order table.draggable td:nth-child(1) { grid-row:auto; }
  .menu.post-order table.draggable td:nth-child(3) { grid-column:2; }
  .menu.post-order table.draggable td:nth-child(4) { grid-column:3; }
}
@media (max-width: 40rem) { .menu thead { display:none; } .menu tr { display:grid; grid-template-columns:4.5rem 1fr; gap:.25rem; padding:.5rem 0; border-top:1px solid var(--line); } }
.tiles { list-style:none; padding:0; display:grid; grid-template-columns:repeat(auto-fill, minmax(15rem, 1fr)); gap:1rem; }
.tiles li { margin:0; }
.tiles p { margin:.35rem 0 0; }
main { max-width:76rem; padding:1.75rem 2.5rem 4rem; }
body:not(:has(> .bar)) main { margin:0 auto; }
h1 { font-size:1.75rem; letter-spacing:-.02em; margin:.25rem 0 1.25rem; overflow-wrap:anywhere; }
h2 { font-size:1.02rem; margin:0 0 .75rem; }
.card { background:var(--card); border:1px solid var(--line); border-radius:var(--radius); padding:1.15rem 1.4rem; margin-bottom:1rem; box-shadow:0 1px 2px rgba(40,30,20,.04); }
/* Phones: a slim top bar; ☰ slides the same sidebar in from the left, over the page. */
.nav-toggle, .hamburger, .nav-backdrop, .me-link { display:none; }
@media (max-width: 50rem) {
  body:has(> .bar) { padding-left:0; }
  .bar { position:sticky; top:0; z-index:10; width:auto; height:auto; flex-direction:row; align-items:center; gap:.5rem; padding:.55rem .9rem; border-right:0; border-bottom:1px solid var(--line); overflow:visible; }
  .nav-toggle { display:block; position:absolute; opacity:0; width:1px; height:1px; }
  .hamburger { order:-1; display:grid; place-items:center; width:2.6rem; height:2.6rem; margin-left:-.45rem; border-radius:var(--radius-sm); cursor:pointer; }
  .nav-toggle:focus-visible + .hamburger { outline:3px solid var(--accent); }
  .logo { padding:0; margin-right:auto; }
  .bar nav { position:fixed; top:0; bottom:0; left:0; z-index:40; width:min(82vw, 18rem); padding:1rem .8rem; overflow-y:auto; background:var(--side); border-right:1px solid var(--line); box-shadow:8px 0 30px rgb(0 0 0 / .15); transform:translateX(-105%); transition:transform .2s ease; visibility:hidden; }
  .nav-toggle:checked ~ nav { transform:none; visibility:visible; }
  .nav-backdrop { position:fixed; inset:0; z-index:35; background:rgb(0 0 0 / .35); }
  .nav-toggle:checked ~ .nav-backdrop { display:block; }
  /* The menu is a layer inside the bar, so the bar has to be over whatever else stays in view. */
  .bar:has(.nav-toggle:checked) { z-index:40; }
  .bar nav a { padding:.7rem .75rem; }
  .bar .user { display:none; }
  .me-link { display:block; text-decoration:none; border-radius:50%; }
  .me-link[aria-current] .avatar { box-shadow:0 0 0 2px var(--accent); }
  main { padding:1.25rem .9rem 3rem; }
}
.error { border-color:var(--danger); }
.list { list-style:none; margin:0; padding:0; }
.list li { display:flex; flex-wrap:wrap; gap:.5rem 1rem; align-items:baseline; padding:.6rem 0; border-bottom:1px solid var(--line); }
.list li:last-child { border-bottom:0; }
.muted { color:var(--muted); font-size:.9rem; }
.badge { display:inline-flex; align-items:center; gap:.35rem; font-size:.78rem; font-weight:600; padding:.1rem .6rem; border-radius:999px; background:var(--soft); color:var(--muted); }
.badge::before { content:""; width:6px; height:6px; border-radius:50%; background:currentColor; }
.badge.published { background:var(--ok-soft); color:var(--ok); }
.badge.published_with_changes, .badge.waiting { background:var(--warn-soft); color:var(--warn); }
.badge.draft, .badge.archived { background:var(--soft); color:var(--muted); }
.grid { display:grid; grid-template-columns: minmax(0,1fr) 20rem; gap:1rem; align-items:start; }
@media (max-width: 60rem) { .grid { grid-template-columns: 1fr; } }
.field { margin-bottom:1rem; }
.field > .label { display:block; margin-bottom:.25rem; font-weight:600; }
.field > label { display:block; font-weight:600; margin-bottom:.25rem; }
input:not([type=checkbox]):not([type=radio]):not([type=color]), textarea, select { width:100%; font:inherit; padding:.5rem .65rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); background:var(--card); color:inherit; }
input[type=checkbox], input[type=radio] { accent-color:var(--accent); }
select[multiple] { min-height:8rem; }
.picker { position:relative; display:flex; flex-wrap:wrap; align-items:center; gap:.35rem; min-height:2.6rem; padding:.3rem .4rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); background:var(--card); cursor:text; transition:border-color .15s var(--ease), box-shadow .15s var(--ease); }
.picker:focus-within { border-color:var(--accent); box-shadow:var(--ring); }
.picker-chips { display:contents; list-style:none; margin:0; padding:0; }
.picker-chip { display:inline-flex; align-items:center; gap:.15rem; padding:.15rem .2rem .15rem .6rem; border-radius:999px; background:var(--accent-soft); color:var(--accent); font-size:.88rem; font-weight:600; line-height:1.4; animation:chip-in .16s var(--ease); }
.picker .picker-chip button { display:grid; place-items:center; flex:none; width:1.35rem; height:1.35rem; min-width:0; min-height:0; aspect-ratio:1; padding:0; border:0; border-radius:50%; background:transparent; box-shadow:none; color:inherit; font:inherit; font-size:1rem; line-height:1; cursor:pointer; opacity:.7; }
.picker .picker-chip button:hover, .picker .picker-chip button:focus-visible { opacity:1; background:color-mix(in srgb, var(--accent) 16%, transparent); outline:none; }
.picker input.picker-input:not([type=checkbox]):not([type=radio]):not([type=color]) { flex:1 1 8rem; min-width:6rem; width:auto; border:0; padding:.3rem .25rem; background:transparent; box-shadow:none; outline:none; }
.picker-list { position:absolute; z-index:20; top:calc(100% + .35rem); left:0; right:0; max-height:15rem; overflow-y:auto; margin:0; padding:.3rem; list-style:none; background:var(--card); border:1px solid var(--line); border-radius:var(--radius-sm); box-shadow:var(--shadow-lg); animation:chip-in .14s var(--ease); }
.picker-list li { padding:.45rem .6rem; border-radius:8px; cursor:pointer; }
.picker-list li[aria-selected="true"] { background:var(--accent-soft); color:var(--accent); }
.picker-list .picker-empty { color:var(--muted); cursor:default; }
@keyframes chip-in { from { opacity:0; transform:translateY(-2px) scale(.97); } }
@media (prefers-reduced-motion: reduce) { .picker-chip, .picker-list { animation:none; } }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:.95rem; }
.check { display:flex; gap:.5rem; align-items:center; margin:.25rem 0; }
.access-form fieldset, fieldset.plain { border:0; padding:0; margin:1.1rem 0 1rem; }
.access-form legend, .plain legend { padding:0; font-weight:600; }
.described .check { align-items:flex-start; margin:.5rem 0; }
.described .check input { margin-top:.3rem; flex:none; }
.theme-options .checks { border:0; padding:0; margin:0; }
.theme-options .checks legend { font-weight:600; padding:0; margin-bottom:.25rem; }
.theme-options input.number { max-width:9rem; }
.theme-options select { max-width:24rem; }
button, .button { font:inherit; font-weight:550; font-size:.92rem; padding:.45rem .9rem; border-radius:var(--radius-sm); border:1px solid var(--line-strong); background:var(--card); color:var(--text); cursor:pointer; text-decoration:none; display:inline-flex; align-items:center; gap:.4rem; white-space:nowrap; }
button:hover, .button:hover { border-color:var(--muted); }
.primary { background:var(--accent); border-color:var(--accent); color:var(--accent-text); }
.primary:hover { border-color:var(--accent); filter:brightness(1.08); }
.danger { color:var(--danger); }
.actions, .stack { display:flex; flex-wrap:wrap; gap:.5rem; }
.stack { flex-direction:column; align-items:stretch; }
.stack button { width:100%; }
form.inline { display:inline; }
/* Room between a field, a list or a form and the buttons or choices that come after it, wherever
   a page puts them straight after each other instead of in a .field. */
:is(.card, form, section, details) > :is(input:not([type=hidden]), select, textarea, .picker, .check, .list, .conditions, form) + .actions { margin-top:.75rem; }
:is(.card, form, section) > :is(input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, .picker, .conditions) + .check { margin-top:.75rem; }
:is(.card, form, section) > .check + :is(label:not(.check), .field, .conditions) { margin-top:1rem; }
/* A card after a form's buttons. */
:is(.actions, form:has(> .actions:last-child)) + .card { margin-top:1.5rem; }
.role-form > .filters { margin-bottom:1rem; }
.comment-answer { margin-top:.35rem; }
.history { padding-left:1.2rem; }
.history li { margin-bottom:.75rem; display:flex; flex-direction:column; gap:.25rem; }
.warning { color:var(--warn); }
.service + .service { margin-top:1.5rem; padding-top:1.5rem; border-top:1px solid var(--line); }
.service .actions { margin-top:.75rem; }
fieldset { border:1px solid var(--line); border-radius:8px; }
/* Which items to delete only matters once "they asked for it to be deleted" is chosen. */
form:not(:has([name="choice"][value="asked"]:checked)) .erase-items { display:none; }
:focus-visible { outline:3px solid var(--accent); outline-offset:2px; }
.tabs { display:flex; flex-wrap:wrap; gap:.5rem 1rem; align-items:center; margin-bottom:1rem; }
.tabs a[aria-current] { font-weight:700; }
.tabs input { width:16rem; }
.compare { display:grid; grid-template-columns:1fr 1fr; gap:1rem; }
.compare figure { margin:0; }
.compare figcaption { font-size:.85rem; margin-bottom:.4rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.compare iframe { width:100%; height:78vh; border:1px solid var(--line); border-radius:8px; background:#fff; }
main:has(.compare) { max-width:none; }
ul.plain { list-style:none; padding:0; }
ul.plain li { padding:.4rem 0; border-top:1px solid var(--line); }
pre { overflow:auto; max-height:70vh; padding:.75rem; background:var(--line); border-radius:6px; font-size:.85rem; }
/* Both bars stay in view under the page's own bar, whose height the editor's script measures. */
.rt-bars { position:sticky; top:var(--writer-bar, 0); z-index:5; }
.rt-toolbar { display:flex; flex-wrap:wrap; gap:.25rem; padding:.35rem; border:1px solid var(--line); border-bottom:0; border-radius:8px 8px 0 0; background:var(--card); }
.rt-toolbar button { padding:.25rem .6rem; font-size:.9rem; }
.rt-toolbar button[aria-pressed="true"] { background:var(--accent); color:var(--accent-text); border-color:var(--accent); }
.rt-section { display:flex; flex-wrap:wrap; align-items:center; gap:.35rem .5rem; padding:.35rem .6rem; border:1px solid var(--line); border-bottom:0; background:var(--accent-soft); font-size:.9rem; }
.rt-section[hidden] { display:none; }
.rt-section strong { margin-right:.3rem; }
.rt-section button { padding:.2rem .6rem; min-height:2rem; font-size:.9rem; }
.rt-section button[aria-pressed="true"] { background:var(--accent); color:var(--accent-text); border-color:var(--accent); }
.rt-section input { flex:1 1 12rem; max-width:24rem; min-height:2rem; padding:.2rem .6rem; }
.rt-problem { flex-basis:100%; color:var(--warn); }
.rt-problem:empty { display:none; }
.rt-content .cf-callout, .rt-content .cf-banner { margin:1.2rem 0; padding:.6rem 1rem; border-radius:8px; background:var(--card); }
.rt-content .cf-banner { text-align:center; }
.rt-content .cf-callout { border-left:4px solid var(--line-strong); }
.rt-content .cf-callout[data-tone] { border-left-color:var(--accent); }
.rt-content .cf-callout[data-tone="warning"] { border-left-color:var(--warn); }
.rt-content .cf-callout[data-tone]::before { display:block; font-weight:650; font-size:.9rem; content:"Tip"; }
.rt-content .cf-callout[data-tone="warning"]::before { content:"Warning"; }
.rt-content .cf-features { display:grid; grid-template-columns:repeat(auto-fit, minmax(11rem, 1fr)); gap:.75rem; margin:1.2rem 0; }
.rt-content .cf-feature { padding:.6rem .9rem; border:1px dashed var(--line-strong); border-radius:8px; }
.rt-content .cf-feature > :first-child, .rt-content .cf-banner > :first-child, .rt-content .cf-callout > :first-child { margin-top:.2rem; }
.rt-content .cf-theme-block { margin:1.2rem 0; padding:.4rem 1rem .6rem; border:1px dashed var(--line-strong); border-radius:8px; }
.rt-content .cf-theme-block::before { display:block; color:var(--muted); font-size:.85rem; content:attr(data-label); }
.rt-content .cf-button { margin:.8rem 0; }
.rt-content .cf-button span { display:inline-block; min-width:6rem; min-height:1.6em; padding:.35rem 1rem; border-radius:8px; background:var(--accent); color:var(--accent-text); font-weight:600; }
.rt-content .cf-plugin { display:grid; gap:.15rem; margin:1.2rem 0; padding:.8rem 1rem; border:1px dashed var(--line-strong); border-radius:8px; background:var(--card); cursor:pointer; }
.rt-content .cf-plugin span { color:var(--muted); font-size:.9rem; }
.rt-content .cf-plugin[data-off] span { color:var(--warn); }
.rt-surface { border:1px solid var(--line); border-radius:0 0 8px 8px; }
.ProseMirror { position:relative; white-space:pre-wrap; word-wrap:break-word; font-variant-ligatures:none; }
.ProseMirror [contenteditable="false"] { white-space:normal; }
.ProseMirror-hideselection *::selection { background:transparent; }
.ProseMirror-selectednode { outline:2px solid var(--accent); }
.ProseMirror-gapcursor { display:none; pointer-events:none; position:absolute; }
.ProseMirror-gapcursor:after { content:""; display:block; position:absolute; top:-2px; width:20px; border-top:1px solid; }
.ProseMirror-focused .ProseMirror-gapcursor { display:block; }
.rt-content { min-height:22rem; padding:.75rem 1rem; line-height:1.6; outline:none; }
.rt-content:focus-visible { box-shadow:inset 0 0 0 2px var(--accent); }
.rt-content img { max-width:100%; height:auto; }
.rt-choices { display:flex; flex-wrap:wrap; gap:.25rem; margin-right:.6rem; }
.rt-content .cf-image { margin:1.2rem 0; cursor:pointer; }
.rt-content .cf-image figcaption { color:var(--muted); font-size:.9rem; }
.rt-content .cf-image:is([data-align], [data-size]) { width:45%; margin-inline:auto; }
.rt-content .cf-image:is([data-align], [data-size]) img { display:block; width:100%; }
.rt-content .cf-image[data-size="small"] { width:30%; }
.rt-content .cf-image[data-size="large"] { width:65%; }
.rt-content .cf-image[data-align="left"] { float:left; margin:.4rem 1.5rem 1rem 0; }
.rt-content .cf-image[data-align="right"] { float:right; margin:.4rem 0 1rem 1.5rem; }
.rt-content > .cf-image[data-align] ~ :is(blockquote, ul, ol, pre, .cf-callout) { display:flow-root; }
.rt-content > .cf-image[data-align] ~ :is(hr, .cf-banner, .cf-features) { clear:both; }
.rt-content :is(.cf-callout, .cf-feature):has(.cf-image[data-align]) { display:flow-root; }
.rt-content::after { content:""; display:block; clear:both; }
.rt-content blockquote { border-left:3px solid var(--line); margin-left:0; padding-left:1rem; }
.rt-content table { border-collapse:collapse; }
.rt-content td, .rt-content th { border:1px solid var(--line); padding:.3rem .5rem; }
.rt-content .cf-embed { display:grid; gap:.5rem; margin:1.2rem 0; padding:.8rem; border:1px solid var(--line); border-radius:8px; background:var(--card); font-size:.9rem; }
.rt-content .cf-embed iframe { display:block; width:100%; aspect-ratio:16/9; border:0; border-radius:6px; background:#000; }
.rt-content .cf-embed p { margin:0; }
.cf-embed-row { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem; }
.cf-embed-row input { flex:1 1 14rem; width:auto; min-width:0; }
.cf-embed-address { flex:1 1 14rem; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--muted); }
.rt-content .cf-legacy { padding:.6rem; border:1px dashed var(--line); border-radius:6px; font-size:.9rem; }
.rt-content .cf-footnotes { border-top:1px solid var(--line); margin-top:1.5rem; font-size:.9rem; }
.rt-content [data-cf-footnote-body]::before { content:"[" attr(data-label) "] "; font-weight:600; }
.rt-content .cf-footnote-ref { color:var(--accent); }
.stats { display:grid; grid-template-columns:repeat(auto-fit, minmax(10.5rem, 1fr)); gap:1rem; margin-bottom:1.25rem; }
.stat { display:flex; flex-direction:column; gap:.2rem; padding:1rem 1.15rem; background:var(--card); border:1px solid var(--line); border-radius:var(--radius); color:inherit; text-decoration:none; box-shadow:0 1px 2px rgba(40,30,20,.04); }
.stat:hover { border-color:var(--line-strong); }
.stat-label { font-size:.8rem; text-transform:uppercase; letter-spacing:.05em; font-weight:650; color:var(--muted); }
.stat strong { font-size:1.7rem; line-height:1.15; font-weight:700; }
.stat .muted { font-size:.85rem; }
.stat.wide strong { font-size:1.2rem; padding:.25rem 0 .2rem; }
@media (max-width: 50rem) { .stats { grid-template-columns:1fr 1fr; gap:.7rem; } .stat strong { font-size:1.4rem; } .stat.wide { grid-column:1 / -1; } .stat.wide strong { font-size:1.15rem; } }
.attention li { align-items:center; flex-wrap:nowrap; } .attention li > div { flex:1; }
.error-entry h2 { margin-bottom:.25rem; }
.error-entry .error-text { font-weight:500; overflow-wrap:anywhere; }
.error-entry code { overflow-wrap:anywhere; }
.error-entry pre { max-height:24rem; margin:.6rem 0 0; padding:.8rem; overflow:auto; border:1px solid var(--line); border-radius:8px; background:var(--soft); font-size:.8rem; line-height:1.55; }
.facts { display:grid; grid-template-columns:max-content 1fr; gap:.35rem 1rem; margin:0; }
.facts dt { font-weight:600; }
.facts dd { margin:0; }
/* Plugin admin pages: charts core draws from what a plugin describes. */
.plugin-page { display:flex; flex-direction:column; gap:1.25rem; }
.plugin-page section { display:flex; flex-direction:column; gap:1.25rem; background:var(--card); border:1px solid var(--line); border-radius:var(--radius); padding:1.1rem 1.25rem; box-shadow:var(--shadow-sm); }
.plugin-page h2 { font-size:1.05rem; margin:0; }
.plugin-page table { width:100%; border-collapse:collapse; font-size:.92rem; }
.plugin-page th, .plugin-page td { padding:.45rem .5rem; border-bottom:1px solid var(--line); text-align:left; }
.plugin-page td { font-variant-numeric:tabular-nums; }
.plugin-page td:first-child { min-width:7rem; overflow-wrap:anywhere; }
.plugin-page h2 { overflow-wrap:anywhere; }
@media (max-width: 40rem) { .plugin-page table { display:block; overflow-x:auto; } }
.plugin-page .cf-card { gap:1rem; }
.cf-card-head { display:flex; align-items:baseline; justify-content:space-between; gap:1rem; }
.cf-card-head a { font-size:.88rem; white-space:nowrap; }
.cf-columns { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap:1.25rem; align-items:start; }
.cf-choices { display:inline-flex; max-width:100%; overflow-x:auto; gap:.2rem; padding:.2rem; align-self:flex-start; background:var(--soft); border:1px solid var(--line); border-radius:999px; }
.cf-choice { flex:none; padding:.3rem .85rem; border-radius:999px; font-size:.88rem; color:var(--muted); text-decoration:none; }
.cf-choice:hover { color:var(--text); }
.cf-choice[aria-current] { background:var(--card); color:var(--text); font-weight:600; box-shadow:var(--shadow-sm); }
.plugin-page .cf-table th { font-size:.78rem; font-weight:600; color:var(--muted); text-transform:uppercase; letter-spacing:.04em; }
.plugin-page .cf-table tbody tr:hover { background:var(--soft); }
.plugin-page .cf-table tbody tr:last-child td { border-bottom:0; }
.plugin-page .cf-table td a { text-decoration:none; font-weight:550; }
.plugin-page .cf-table td a:hover { text-decoration:underline; }
.plugin-page .cf-table .cf-num { text-align:right; }
.cf-meter { display:inline-flex; align-items:center; justify-content:flex-end; gap:.5rem; width:100%; }
.cf-meter svg { width:4.5rem; height:.4rem; flex:none; }
.cf-meter span { min-width:2.5rem; }
.cf-track { fill:var(--soft); }
.cf-chart svg.cf-split, svg.cf-split { display:block; width:100%; height:.75rem; border-radius:999px; overflow:hidden; }
.cf-split rect:not(.cf-track) { stroke:var(--card); stroke-width:2px; vector-effect:non-scaling-stroke; }
svg.cf-split-small { height:.5rem; min-width:6rem; }
.cf-key.cf-split-key { margin:.6rem 0 0; gap:.4rem 1.25rem; color:var(--text); }
.cf-split-key small { color:var(--muted); }
.cf-dot { display:inline-block; width:.6rem; height:.6rem; border-radius:50%; margin-right:.4rem; vertical-align:baseline; background:var(--c); }
.cf-stats { display:grid; grid-template-columns:repeat(auto-fill, minmax(11rem, 1fr)); gap:.75rem; }
.cf-stat { display:flex; flex-direction:column; gap:.15rem; padding:.9rem 1.1rem; background:var(--card); border:1px solid var(--line); border-radius:var(--radius); box-shadow:var(--shadow-sm); }
.cf-stat-label { font-size:.82rem; font-weight:550; color:var(--muted); }
.cf-stat strong { font-size:1.7rem; letter-spacing:-.02em; font-variant-numeric:tabular-nums; overflow-wrap:break-word; }
.cf-change { font-size:.82rem; color:var(--muted); }
.cf-stat-note { font-size:.82rem; color:var(--muted); }
.cf-stat-words strong { font-size:1.25rem; line-height:1.3; padding-top:.3rem; overflow-wrap:break-word; }
.cf-change.cf-up { color:var(--ok); }
.cf-change.cf-down { color:var(--danger); }
.cf-spark { width:100%; height:1.8rem; margin-top:.25rem; }
.cf-chart { margin:0; }
.cf-chart figcaption { font-weight:650; margin-bottom:.5rem; }
.cf-chart svg { display:block; width:100%; height:auto; overflow:visible; }
.cf-grid { stroke:var(--line); stroke-width:1; }
.cf-axis { fill:var(--muted); font-size:11px; font-variant-numeric:tabular-nums; }
.cf-line { fill:none; stroke-width:2; stroke-linejoin:round; stroke-linecap:round; vector-effect:non-scaling-stroke; }
.cf-s1 { --c:var(--accent); } .cf-s2 { --c:#3d7fc1; } .cf-s3 { --c:#c98a2b; } .cf-s4 { --c:#8a6fd1; } .cf-s5 { --c:#c4577a; } .cf-s6 { --c:#7d8791; }
.cf-line.cf-s1, .cf-line.cf-s2, .cf-line.cf-s3, .cf-line.cf-s4, .cf-line.cf-s5, .cf-line.cf-s6 { stroke:var(--c); }
circle.cf-s1, circle.cf-s2, circle.cf-s3, circle.cf-s4, circle.cf-s5, circle.cf-s6, rect.cf-s1, rect.cf-s2, rect.cf-s3, rect.cf-s4, rect.cf-s5, rect.cf-s6 { fill:var(--c); }
.cf-key { display:flex; flex-wrap:wrap; gap:.4rem 1rem; list-style:none; margin:0 0 .5rem; padding:0; font-size:.85rem; color:var(--muted); }
.cf-swatch { display:inline-block; width:.75rem; height:.2rem; border-radius:2px; margin-right:.35rem; vertical-align:middle; background:var(--c); }
.cf-bars { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:minmax(6rem, 14rem) 1fr auto; gap:.45rem .75rem; align-items:center; font-size:.92rem; }
.cf-bars li { display:contents; }
.cf-bars svg { height:.6rem; }
.cf-bar-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.cf-bar-value { font-variant-numeric:tabular-nums; text-align:right; }
.cf-bar-value small { display:inline-block; min-width:2.6rem; color:var(--muted); }
.cf-chart-numbers { margin-top:.5rem; font-size:.85rem; }
.cf-chart-numbers summary { cursor:pointer; color:var(--muted); }
@media (max-width:40rem) {
  .cf-axis { font-size:20px; }
  .cf-stats { grid-template-columns:1fr 1fr; }
  .cf-bars { grid-template-columns:1fr; gap:.75rem; }
  .cf-bars li { display:grid; grid-template-columns:1fr auto; gap:.25rem .75rem; }
  .cf-bars svg { grid-row:2; grid-column:1 / -1; width:100%; }
  .cf-meter svg { display:none; }
}
.money { display:flex; align-items:center; gap:.5rem; }
.money > input { flex:1; min-width:0; }
.visually-hidden { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
.page-head { display:flex; align-items:flex-end; justify-content:space-between; gap:1rem; margin-bottom:1.25rem; }
.page-head h1 { margin:0; }
.access-pick { display:grid; gap:1rem; }
.access-pick form { display:flex; flex-wrap:wrap; gap:.6rem; align-items:flex-end; }
.access-pick label { flex:1 1 16rem; max-width:26rem; }
.access-pick p { margin:.2rem 0; }
.access-item > p { display:flex; flex-wrap:wrap; gap:.5rem; align-items:center; }
.access-found { margin:0; padding:0; list-style:none; display:grid; gap:.3rem; }
.some-form { display:grid; gap:1rem; }
.some-form details > summary { cursor:pointer; font-weight:600; }
/* A row that wraps, so it never grows past a narrow column. */
.condition { display:flex; flex-wrap:wrap; gap:.4rem .75rem; align-items:center; padding:.5rem 0; border-top:1px solid var(--line); }
.condition > .label { flex:0 0 10rem; }
.condition > select { flex:0 1 11rem; width:auto; min-width:0; }
.condition > .values { flex:1 1 15rem; min-width:0; }
.condition .values { display:flex; flex-wrap:wrap; gap:.4rem; align-items:center; }
.condition:has([name*=op_] option:is([value=""],[value=empty],[value=filled]):checked) .values,
.condition:not(:has(option[value=between]:checked)) .to,
.condition:not(:has(option[value=oneOf]:checked)) .one-of { display:none; }
.some-form details { margin-top:1rem; }
.condition .values .fixed, .condition .values .count, .condition .values .than { display:contents; }
.condition:has(option:is([value=atLeast],[value=atMost]):checked) .fixed,
.condition:not(:has(option:is([value=atLeast],[value=atMost]):checked)) .count,
.condition:has(.than option:not([value=""]):checked) .fixed,
.condition:not(:has([name*=op_] option:is([value=is],[value=more],[value=less],[value=before],[value=after]):checked)) .than,
.condition:not(:has(option[value=looks]:checked)) .pattern { display:none; }
.condition .values input { width:auto; flex:0 1 15rem; }
.condition .to { display:flex; gap:.4rem; align-items:center; }
.condition .values > select { min-width:min(15rem, 100%); }
.condition .values .picker { flex:1 1 15rem; min-width:0; }
.field-grid:has([name=every][value=all]:checked) .levels,
/* Fields are about seeing and writing, and "published" is one to write. */
.some-form:not(:has([name=can]:is([value=see],[value=write]):checked)) .field-grid,
.some-form:not(:has([name=can][value=write]:checked)) .published,
.import-type .kind-name {
  margin-top: 12px;
}
.import-type:not(:has(option:is([value=new],[value=link]):checked)) .kind-name,
.whose:not(:has(option[value=teams]:checked)) .whose-teams { display:none; }
.field-kinds { display:grid; grid-template-columns:repeat(auto-fill, minmax(15rem, 1fr)); gap:.5rem; }
.field-kinds label { display:flex; gap:.6rem; align-items:flex-start; margin:0; padding:.6rem .75rem; border:1px solid var(--line); border-radius:var(--radius-sm); cursor:pointer; }
.field-kinds label:has(:checked) { border-color:var(--accent); background:var(--accent-soft); }
.field-kinds small { display:block; font-weight:400; }
.field-form:not(:has([name=kind][value=choice]:is(:checked,[type=hidden]))) .for-choice,
.field-form:not(:has([name=kind][value=reference]:checked)) .for-reference,
.field-form:not(:has([name=kind][value=money]:checked)) .for-money,
.field-form:not(:has([name=kind]:is([value=choice],[value=reference]):checked)) .for-many { display:none; }
.read-only > div { white-space:pre-wrap; overflow-wrap:anywhere; }
@media (max-width: 50rem) { .condition > * { flex-basis:100%; } .condition > select { flex:1 1 100%; } }
.access-list { margin:0; padding:0; list-style:none; }
.access-list li { display:grid; grid-template-columns:4rem 13rem 1fr; gap:.75rem; align-items:center; padding:.6rem 0; border-top:1px solid var(--line); }
.access-list .badge { justify-self:start; }
@media (max-width: 50rem) { .access-list li { grid-template-columns:4rem 1fr; row-gap:.1rem; } .access-list li .muted { grid-column:2; } }
.lede { margin:.2rem 0 0; color:var(--muted); }
.toolbar { display:flex; flex-wrap:wrap; gap:.6rem; align-items:center; margin-bottom:.75rem; }
.toolbar .search { display:flex; align-items:center; gap:.5rem; flex:1 1 16rem; max-width:24rem; padding:0 .7rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); background:var(--card); color:var(--muted); }
.toolbar .search input { border:0 !important; padding:.5rem 0 !important; background:transparent !important; outline:none; }
.toolbar .search:focus-within { outline:3px solid var(--accent); outline-offset:1px; }
.toolbar .sort select { width:auto; max-width:14rem; }
.toolbar .clear { font-size:.9rem; }
.chips { display:flex; flex-wrap:wrap; gap:.3rem; margin-bottom:1rem; }
.chips a { padding:.3rem .75rem; border-radius:999px; text-decoration:none; color:var(--muted); font-weight:550; font-size:.9rem; border:1px solid transparent; }
.chips a b { font-weight:400; margin-left:.15rem; }
.chips a:hover { color:var(--text); }
.chips a[aria-current] { background:var(--card); color:var(--text); border-color:var(--line-strong); }
.card.flush { padding:0; overflow:hidden; }
.table { width:100%; border-collapse:collapse; }
.table th { text-align:left; font-size:.78rem; font-weight:600; color:var(--muted); padding:.65rem .9rem; background:var(--soft); border-bottom:1px solid var(--line); }
.table td { padding:.7rem .9rem; border-bottom:1px solid var(--line); vertical-align:middle; }
.table tbody tr:hover td { background:var(--soft); }
.table tbody tr:has(input:checked) td { background:var(--accent-soft); }
.table .pick { width:2.6rem; padding-right:0; }
.table .title a { display:block; font-weight:600; color:var(--text); text-decoration:none; }
.table .title a:hover { color:var(--accent); text-decoration:underline; }
.table .title .muted { font-size:.8rem; }
.table .title .quick-link { display:inline-block; margin-left:.6rem; font-size:.8rem; font-weight:500; color:var(--accent); }
.table tr.quick, .table tr.quick td { background:var(--soft); }
.table tr.quick td { flex:1 1 100%; padding:1rem .9rem 1.1rem; }
.quick .actions { align-items:center; }
.quick-fields { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap:.25rem 1.25rem; }
@media (hover: hover) and (min-width: 50.01rem) { .quick-link:not(:focus-visible) { opacity:0; } tr:hover .quick-link { opacity:1; } }
.by-claude { color:var(--accent); font-weight:600; }
.nowrap { white-space:nowrap; }
.card.flush .bulk { margin:0; padding:.75rem .9rem; border-top:0; background:var(--soft); align-items:center; }
.card.flush .bulk label { flex-direction:row; align-items:center; gap:.5rem; }
.card.flush .bulk select { width:auto; }
.card.flush .bulk [role=status] { margin-left:auto; }
.table .filed { font-size:.88rem; max-width:14rem; overflow-wrap:anywhere; }
.table .filed a { color:var(--text); text-decoration:none; }
.table .filed a:hover { color:var(--accent); text-decoration:underline; }
.empty { text-align:center; padding:2.5rem 1rem; }
.empty p { margin:.2rem 0; }
.empty .button { margin-top:.75rem; }
@media (max-width: 50rem) {
  .table thead { display:none; }
  .table tr { display:flex; flex-wrap:wrap; align-items:center; padding:.5rem .4rem; border-bottom:1px solid var(--line); }
  .table td { border:0; padding:.15rem .35rem; font-size:.88rem; }
  .table td.pick { width:2.2rem; }
  .table td.title { flex:1 1 calc(100% - 2.6rem); font-size:inherit; }
  .table td.title + td { margin-left:2.2rem; }
  .page-head { align-items:flex-start; }
}
.edit-head { display:flex; justify-content:space-between; align-items:flex-end; gap:1rem; margin-bottom:1.25rem; flex-wrap:wrap; }
.edit-head h1 { margin:.15rem 0 .4rem; }
.back { font-size:.88rem; color:var(--muted); text-decoration:none; }
.back:hover { color:var(--accent); }
.meta { margin:0; display:flex; flex-wrap:wrap; gap:.6rem; align-items:center; color:var(--muted); font-size:.9rem; }
.page-menu { position:relative; }
.page-menu summary { list-style:none; display:grid; place-items:center; width:2.75rem; height:2.75rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); background:var(--card); cursor:pointer; }
.page-menu summary::-webkit-details-marker { display:none; }
.page-menu summary:focus-visible { outline:3px solid var(--accent); }
.burger, .burger::before, .burger::after { display:block; width:1.1rem; height:2px; border-radius:2px; background:var(--text); position:relative; }
.burger::before, .burger::after { content:""; position:absolute; left:0; }
.burger::before { top:-6px; } .burger::after { top:6px; }
.page-menu-items { position:absolute; right:0; top:calc(100% + .35rem); z-index:20; min-width:13rem; display:flex; flex-direction:column; padding:.3rem; background:var(--card); border:1px solid var(--line-strong); border-radius:var(--radius-sm); box-shadow:0 8px 24px rgb(0 0 0 / .12); }
.page-menu-items > a, .page-menu-items > button, .page-menu-items > label { display:block; width:100%; text-align:left; padding:.7rem .75rem; border:0; border-radius:6px; background:none; color:var(--text); font:inherit; font-weight:550; text-decoration:none; cursor:pointer; }
.page-menu-items > :hover { background:var(--soft); }
.editor { display:grid; grid-template-columns:minmax(0,1fr) 20rem; grid-template-rows:auto auto 1fr; gap:1.25rem; align-items:start; }
.editor > .doc-form { display:contents; }
.editor .main-fields { grid-column:1; grid-row:1 / span 3; }
.editor .form-actions { grid-column:2; grid-row:1; margin:0; }
.editor .side-fields { grid-column:2; grid-row:2; }
.editor > .status-panel { grid-column:2; grid-row:3; }
.editor .form-actions button { flex:1; }
.editor .side-fields { display:flex; flex-direction:column; gap:1rem; }
.side-group, .history-group { padding-top:.9rem; padding-bottom:.9rem; margin:0; }
.side-group > summary, .history-group > summary { cursor:pointer; list-style:none; display:flex; justify-content:space-between; font-size:.8rem; text-transform:uppercase; letter-spacing:.05em; font-weight:650; color:var(--muted); }
.side-group > summary::-webkit-details-marker, .history-group > summary::-webkit-details-marker { display:none; }
.side-group > summary::after, .history-group > summary::after { content:"+"; font-size:1rem; line-height:1; }
.side-group[open] > summary::after, .history-group[open] > summary::after { content:"–"; }
.side-group[open] > summary { margin-bottom:.8rem; }
.history-group { padding:0; margin-top:1rem; }
.history-group[open] > summary { margin-bottom:.6rem; }
.editor .status-panel h2 { font-size:.8rem; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); margin:0 0 .75rem; }
.editor .side-group .field { margin-bottom:.9rem; }
.editor .side-group .field:last-child { margin-bottom:0; }
.main-fields .field:first-child input { font-size:1.35rem; font-weight:650; padding:.6rem .75rem; }
.main-fields textarea[rows="18"] { min-height:28rem; }
@media (max-width: 62rem) {
  .editor { grid-template-columns:minmax(0,1fr); }
  .editor .main-fields, .editor .form-actions, .editor .side-fields, .editor > .status-panel { grid-column:1; grid-row:auto; }
  .editor .main-fields { order:1; } .editor .form-actions { order:2; } .editor .side-fields { order:3; } .editor > .status-panel { order:4; }
}
/* Focus: only the body, centered. A checkbox, so no script is needed. */
.field-head { display:flex; align-items:center; justify-content:space-between; gap:.5rem; margin-bottom:.35rem; }
.field-head > label:first-child { margin:0; }
.button.small { padding:.3rem .7rem; font-size:.85rem; }
.focus-toggle input { position:absolute; opacity:0; width:1px; height:1px; }
.focus-toggle:has(input:focus-visible) { outline:3px solid var(--accent); }
.focus-exit, .focus-save { display:none; }
body:has(#focus:checked) { padding-left:0; padding-bottom:0; }
body:has(#focus:checked) .bar, body:has(#focus:checked) .edit-head, body:has(#focus:checked) .side-fields,
body:has(#focus:checked) .status-panel, body:has(#focus:checked) .form-actions,
body:has(#focus:checked) .main-fields > .field:not(.rich), body:has(#focus:checked) .rich .muted,
body:has(#focus:checked) .rich .field-head > label:first-child, body:has(#focus:checked) .focus-toggle { display:none; }
body:has(#focus:checked) main { max-width:none; }
body:has(#focus:checked) .editor { grid-template-columns:minmax(0,44rem); justify-content:center; padding-top:1rem; }
body:has(#focus:checked) .editor .main-fields { grid-column:1; grid-row:auto; background:transparent; border:0; box-shadow:none; padding:0; }
body:has(#focus:checked) .rich .field-head { position:sticky; top:0; z-index:6; justify-content:flex-end; padding:.5rem 0; background:var(--bg); }
body:has(#focus:checked) .focus-exit, body:has(#focus:checked) .focus-save { display:inline-flex; }
body:has(#focus:checked) .rich .field-head { gap:.5rem; }
body:has(#focus:checked) .rt-bars { top:3rem; }
body:has(#focus:checked) .rt-content { font-size:1.12rem; line-height:1.75; min-height:75vh; }
/* Writing layout, after Ghost: a wide, calm column for the title, excerpt and text, a slim bar of
   plain buttons, and settings in a panel that slides in from the right. Checkbox, so no script. */
.sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
main:has(> .writer) { max-width:none; padding-top:0; }
/* One column width for the bar and every tab, so buttons, tabs and text share the same edges. */
.writer { --col:46rem; --ctl:2.5rem; }
.writer-bar { position:sticky; top:0; z-index:8; margin:0 -2.5rem 2rem; padding:.9rem 2.5rem; background:color-mix(in srgb, var(--bg) 92%, transparent); backdrop-filter:blur(6px); border-bottom:1px solid var(--line); }
.writer-bar-inner { max-width:var(--col); margin:0 auto; display:grid; grid-template-columns:1fr auto; grid-template-areas:"back status" "tabs actions"; align-items:center; row-gap:.6rem; column-gap:1rem; }
.writer-bar .back { grid-area:back; justify-self:start; color:var(--muted); text-decoration:none; font-weight:550; font-size:.9rem; }
.writer-bar .back:hover { color:var(--text); }
.writer-actions { grid-area:actions; display:flex; align-items:center; gap:.5rem; }
.writer-actions .button, .writer-actions button { display:inline-flex; align-items:center; justify-content:center; height:var(--ctl); padding:0 1rem; margin:0; }
.tab-radio { position:absolute; opacity:0; width:1px; height:1px; }
.writer-tabs { grid-area:tabs; justify-self:start; display:flex; gap:.2rem; height:var(--ctl); padding:.2rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); background:var(--card); }
.writer-tabs label { display:inline-flex; align-items:center; gap:.4rem; padding:0 .95rem; border-radius:6px; font-weight:600; color:var(--muted); cursor:pointer; white-space:nowrap; }
.writer-tabs label:hover { color:var(--text); }
.writer-tabs .badge { font-size:.72rem; }
#tab-write:checked ~ .writer-bar label[for="tab-write"], #tab-details:checked ~ .writer-bar label[for="tab-details"], #tab-publish:checked ~ .writer-bar label[for="tab-publish"] { background:var(--accent-soft); color:var(--accent); }
#tab-write:focus-visible ~ .writer-bar label[for="tab-write"], #tab-details:focus-visible ~ .writer-bar label[for="tab-details"], #tab-publish:focus-visible ~ .writer-bar label[for="tab-publish"] { outline:3px solid var(--accent); }
.pane { display:none; max-width:var(--col); margin:0 auto; }
#tab-write:checked ~ .pane-write, #tab-details:checked ~ .pane-details, #tab-publish:checked ~ .pane-publish { display:block; }
.pane .settings-section:first-child { border-top:0; padding-top:0; }
.excerpt-input { width:100%; }
.publish-state { font-size:1.05rem; line-height:1.55; }
.button.big, button.big { padding:.8rem 1.4rem; font-size:1.05rem; }
.schedule-row { display:flex; align-items:flex-end; gap:.6rem; flex-wrap:wrap; }
.title-input { display:block; width:100%; border:0; background:transparent; padding:0; resize:none; field-sizing:content; color:var(--text); font-family:inherit; }
.title-input:focus { outline:none; box-shadow:none; }
.title-input { font-size:2.5rem; line-height:1.15; font-weight:750; letter-spacing:-.02em; min-height:3rem; margin-bottom:.6rem; }
.address-line { display:flex; align-items:center; gap:.6rem; margin:0 0 1.2rem; font-size:.95rem; }
.address-line label { color:var(--muted); font-weight:600; font-size:.85rem; margin:0; }
.address { display:flex; align-items:center; min-width:0; margin:0; }
.address-line .address { flex:1; }
.address > .muted { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
/* One box with a shaded start: what always comes first, then the part to type. */
.address-box { flex:1; display:flex; min-width:0; border:1px solid var(--line-strong); border-radius:var(--radius-sm); background:var(--card); overflow:hidden; transition:border-color .15s, box-shadow .15s; }
.address-box:hover { border-color:var(--muted); }
.address-box:focus-within { border-color:var(--accent); box-shadow:var(--ring); }
.address-box > span { display:flex; align-items:center; max-width:50%; padding:0 .7rem; border-right:1px solid var(--line-strong); background:var(--side); color:var(--muted); white-space:nowrap; }
.address-box > input:not([type=checkbox]):not([type=radio]):not([type=color]):is(input, :hover, :focus) { flex:1; min-width:0; border:0; border-radius:0; background:transparent; box-shadow:none; }
.address strong { overflow-wrap:anywhere; }
.address-shown { display:flex; align-items:center; justify-content:space-between; gap:1rem; font-size:1.05rem; }
#tab-publish:checked ~ .writer-bar .to-publish { display:none; }
.writing .rich .field-head > label:first-child { color:var(--muted); font-size:.85rem; font-weight:600; }
.writing .rt-content { font-size:1.1rem; line-height:1.75; min-height:60vh; }
.field-group { margin:1.8rem 0 .9rem; padding-top:1.4rem; border-top:1px solid var(--line); font-size:1.05rem; }
.checks { list-style:none; margin:0; padding:0; border:1px solid var(--line); border-radius:8px; }
.checks > li { display:flex; flex-wrap:wrap; align-items:center; gap:.6rem 1rem; padding:.85rem 1rem; }
.checks > li + li { border-top:1px solid var(--line); }
.checks .grow { flex:1 1 16rem; min-width:0; overflow-wrap:anywhere; }
.checks .grow > strong, .checks .grow > span { display:block; }
.check-picture { align-items:flex-start !important; }
.check-picture img { width:5.5rem; height:4rem; object-fit:cover; border-radius:6px; background:var(--soft); }
.check-picture label { display:block; margin:.6rem 0 .25rem; }
.check-picture input { width:100%; }
.fixes { margin:.35rem 0; padding-left:1.1rem; color:var(--muted); font-size:.95rem; }
.checks.card { padding:0; }
.checks-fine { display:flex; align-items:center; gap:.5rem; }
.checks-more { margin:.75rem 0; }
.checks-more .checks { margin-top:.5rem; }
.settings-section { padding:1rem 0; border-top:1px solid var(--line); }
.settings-section h3 { margin:0 0 .7rem; font-size:.8rem; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); }
.settings-section .field { margin-bottom:.9rem; }
.settings-section .field:last-child { margin-bottom:0; }
.settings-section .stack { display:flex; flex-direction:column; gap:.6rem; align-items:flex-start; }
body:has(#focus:checked) .writer-bar, body:has(#focus:checked) .title-input, body:has(#focus:checked) .address-line, body:has(#focus:checked) .sr-only { display:none; }
/* Beside the menu there's no room for the tabs and three buttons in one row. */
@media (min-width: 50.01rem) and (max-width: 60rem) {
  .writer-bar-inner { grid-template-areas:"back actions" "tabs tabs"; }
  .writer-bar .autosave-status { grid-area:tabs; max-width:8.5rem; white-space:normal; text-align:right; }
}
@media (max-width: 50rem) {
  .writer-bar { margin:0 -.9rem 1.1rem; padding:.6rem .9rem; }
  .writer-bar-inner { grid-template-columns:minmax(0, 1fr) auto; column-gap:.5rem; grid-template-areas:"back actions" "tabs tabs" "status status"; row-gap:.45rem; }
  .writer-bar .back { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .writer-bar .autosave-status { min-height:1.3em; font-size:.8rem; }
  .writer-actions { justify-self:end; }
  .writer-actions { gap:.4rem; }
  .writer-actions .button, .writer-actions button { padding:0 .55rem; }
  .writer-tabs { justify-self:stretch; }
  .writer-tabs label { flex:1; justify-content:center; padding:.55rem .5rem; }
  .writer-tabs .badge { display:none; }
  .title-input { font-size:1.75rem; }
  /* iOS zooms into any field under 16px when you tap it, and stays zoomed, which leaves the
     page wider than the screen. Phone fields are 16px or more, and nothing may scroll sideways. */
  input:not([type=checkbox]):not([type=radio]):not([type=color]), textarea, select, .rt-content { font-size:max(16px, 1em); }
  body { overflow-x:clip; }
  body:has(.writer) .bar { position:relative; }
}
/* Phones: writing comes first. No tab bar on edit pages, a toolbar that stays at the top while
   you scroll, bigger buttons spaced apart, and saving at the top and after the text, never over it. */
@media (max-width: 50rem) {
  body:has(.editor) .bar { position:relative; }
  .edit-head { align-items:flex-start; flex-wrap:nowrap; margin-bottom:.9rem; }
  .edit-head h1 { font-size:1.45rem; }
  .editor { gap:.9rem; }
  .editor .card { padding:.9rem .8rem; border-radius:12px; }
  .main-fields .field:first-child input { font-size:1.1rem; }
  .main-fields textarea { field-sizing:content; min-height:4.5rem; }
  .rt-toolbar { flex-wrap:nowrap; overflow-x:auto; gap:.45rem; padding:.45rem; scrollbar-width:none; }
  .rt-toolbar button { min-width:2.75rem; min-height:2.75rem; padding:.3rem .7rem; font-size:1rem; flex:none; }
  .rt-content { padding:.8rem .7rem; font-size:17px; min-height:60vh; }
  .editor .form-actions { flex-direction:column; gap:.75rem; }
  .editor .form-actions button { width:100%; min-height:3rem; }
}

/* ---------- Refresh: motion, depth and controls. Visual only; layout stays above. ---------- */
@view-transition { navigation:auto; }
.bar { view-transition-name:sidebar; }
::view-transition-old(root), ::view-transition-new(root) { animation-duration:.16s; }
@media (prefers-reduced-motion: reduce) { @view-transition { navigation:none; } *, *::before, *::after { animation-duration:.01ms !important; transition-duration:.01ms !important; } }
::selection { background:color-mix(in srgb, var(--accent) 24%, transparent); }
h1 { font-weight:720; letter-spacing:-.025em; }
.lede, .muted { font-variant-numeric:tabular-nums; }
.card, .stat { border-color:var(--line); box-shadow:var(--shadow); }
.stat { transition:transform .18s var(--ease), box-shadow .18s var(--ease), border-color .18s; }
.stat:hover { transform:translateY(-2px); box-shadow:var(--shadow-lg); border-color:var(--line-strong); }
/* Sidebar */
.bar nav a { position:relative; transition:background .15s, color .15s, opacity .15s; }
.bar nav a[aria-current]:not(.subnav a)::before { content:""; position:absolute; left:-.85rem; top:.45rem; bottom:.45rem; width:3px; border-radius:0 3px 3px 0; background:var(--accent); }
.bar nav a[aria-current] { background:var(--card); box-shadow:var(--shadow-sm); color:var(--text); }
.bar nav a[aria-current] .icon { color:var(--accent); }
.palette-open { display:flex; flex:none; align-items:center; gap:.55rem; width:100%; margin:0 0 .8rem; padding:.5rem .65rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); background:var(--card); color:var(--muted); font-weight:500; box-shadow:var(--shadow-sm); }
@media (scripting: none) { .palette-open { display:none; } }
.palette-open:hover { color:var(--text); border-color:var(--muted); }
.palette-open span { flex:1; text-align:left; }
@media (max-width: 50rem) { .palette-open { width:auto; margin:0; padding:.5rem; border-color:transparent; box-shadow:none; background:transparent; } .palette-open kbd { display:none; } .palette-open span { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); } }
kbd { font:600 .72rem/1 ui-monospace,"SF Mono",Menlo,monospace; padding:.2rem .38rem; border:1px solid var(--line-strong); border-bottom-width:2px; border-radius:6px; background:var(--soft); color:var(--muted); }
/* Controls */
button, .button { min-height:2.35rem; border-radius:var(--radius-sm); box-shadow:var(--shadow-sm); transition:background .15s, border-color .15s, box-shadow .15s, transform .08s, filter .15s; }
button:active, .button:active { transform:scale(.97); }
.primary { background:linear-gradient(180deg, var(--accent-2), var(--accent)); border-color:var(--accent); box-shadow:inset 0 1px 0 rgb(255 255 255 / .18), 0 1px 2px rgb(0 0 0 / .12); }
.danger:hover { background:var(--danger-soft); border-color:var(--danger); }
.danger-solid { background:var(--danger); border-color:var(--danger); color:#fff; }
@media (prefers-color-scheme: dark) { .danger-solid { color:#2a0d0b; } }
:focus-visible { outline:none; box-shadow:var(--ring); }
input:not([type=checkbox]):not([type=radio]):not([type=color]), textarea, select { min-height:2.35rem; transition:border-color .15s, box-shadow .15s, background .15s; }
input:not([type=checkbox]):not([type=radio]):not([type=color]):hover, textarea:hover, select:hover { border-color:var(--muted); }
input:not([type=checkbox]):not([type=radio]):not([type=color]):focus, textarea:focus, select:focus { outline:none; border-color:var(--accent); box-shadow:var(--ring); }
select { appearance:none; padding-right:2rem; background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23857f75' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E"); background-repeat:no-repeat; background-position:right .6rem center; background-size:1rem; }
select[multiple] { background-image:none; padding-right:.65rem; }
.toolbar .search:focus-within { outline:none; border-color:var(--accent); box-shadow:var(--ring); }
.toolbar .search { min-height:2.35rem; background:var(--card); box-shadow:var(--shadow-sm); }
.toolbar .search input { box-shadow:none !important; min-height:0 !important; }
/* A checkbox drawn as a switch. */
label.toggle { display:inline-flex; align-items:center; gap:.55rem; cursor:pointer; color:var(--muted); font-size:.92rem; }
label.toggle input { appearance:none; width:2.2rem; height:1.3rem; margin:0; border-radius:999px; background:var(--line-strong); position:relative; cursor:pointer; transition:background .18s; }
label.toggle input::after { content:""; position:absolute; top:2px; left:2px; width:calc(1.3rem - 4px); height:calc(1.3rem - 4px); border-radius:50%; background:#fff; box-shadow:0 1px 2px rgb(0 0 0 / .25); transition:transform .18s var(--ease); }
label.toggle input:checked { background:var(--accent); }
label.toggle input:checked::after { transform:translateX(.9rem); }
label.toggle:has(input:checked) { color:var(--text); }
/* With the page script, filters apply as you type: no Apply buttons. */
.js .apply, .js [data-autosubmit-button] { display:none; }
[data-results] { transition:opacity .15s; }
[data-results][aria-busy="true"] { opacity:.55; }
/* Status chips as a segmented control. */
.chips { display:inline-flex; padding:3px; gap:2px; background:var(--soft); border:1px solid var(--line); border-radius:999px; }
.chips a { border:0; transition:background .15s, color .15s; }
.chips a[aria-current] { background:var(--card); box-shadow:var(--shadow-sm); }
/* Lists */
.table th { position:sticky; top:0; z-index:1; text-transform:uppercase; letter-spacing:.05em; font-size:.72rem; }
.table tbody tr { transition:background .12s; }
.table tbody tr td { transition:background .12s; }
.table .title a { font-weight:620; }
.table td.pick input, .table th.pick input { width:1.05rem; height:1.05rem; }
/* Select all needs the script. On a wide screen the column heading is just the box. */
.selectable th.pick label { display:none; }
.js .selectable th.pick label { display:flex; align-items:center; gap:.6rem; cursor:pointer; text-transform:none; letter-spacing:0; }
@media (min-width: 50.01rem) { .selectable th.pick label span { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; } }
@media (max-width: 50rem) {
  .js .table.selectable thead { display:block; }
  .table.selectable thead th:not(.pick) { display:none; }
  .table.selectable thead tr { padding:0; }
  .table.selectable thead th.pick { width:100%; padding:.65rem .75rem; font-size:.88rem; border:0; }
  .bulk-count { display:inline !important; }
  .table.selectable tbody tr:has(input:checked) { background:var(--accent-soft); }
}
/* Lists with categories and tags need more room, so they stack like a phone's list sooner. */
@media (max-width: 70rem) {
  .table.has-filed thead th:not(.pick) { display:none; }
  .table.has-filed thead tr { padding:0; }
  .table.has-filed thead { display:none; }
  .js .table.has-filed thead { display:block; }
  .table.has-filed thead th.pick { width:100%; padding:.65rem .75rem; font-size:.88rem; border:0; }
  .table.has-filed th.pick label span { position:static; width:auto; height:auto; clip-path:none; }
  .table.has-filed tr { display:flex; flex-wrap:wrap; align-items:center; padding:.5rem .4rem; border-bottom:1px solid var(--line); }
  .table.has-filed td { border:0; padding:.15rem .35rem; font-size:.88rem; }
  .table.has-filed td.pick { width:2.2rem; }
  .table.has-filed td.title { flex:1 1 calc(100% - 2.6rem); font-size:inherit; }
  .table.has-filed td.title + td { margin-left:2.2rem; }
  .table.has-filed tbody tr:hover, .table.has-filed tbody tr:hover td { background:var(--soft); }
  .table.has-filed tbody tr:has(input:checked), .table.has-filed tbody tr:has(input:checked) td { background:var(--accent-soft); }
  .table.has-filed td.filed { order:1; flex:1 0 100%; max-width:none; padding-left:2.55rem; }
  .table.has-filed td.filed::before { content:attr(data-label) ": "; color:var(--muted); }
  .table.has-filed td.filed.none { display:none; }
}
/* The bulk bar floats up from the bottom once something is ticked. */
.card.flush .bulk { position:fixed; left:50%; bottom:1.25rem; z-index:30; transform:translate(-50%, 160%); opacity:0; pointer-events:none; width:auto; max-width:calc(100vw - 2rem); padding:.55rem .6rem .55rem 1rem; border:1px solid var(--line-strong); border-radius:999px; background:var(--card); box-shadow:var(--shadow-lg); transition:transform .25s var(--ease), opacity .2s; }
body:has(> .bar) .card.flush .bulk { left:calc(50% + 7.5rem); }
.card.flush:has(tbody input:checked) .bulk { transform:translate(-50%, 0); opacity:1; pointer-events:auto; }
.card.flush .bulk [role=status] { display:none; }
.card.flush { counter-reset:picked; }
.card.flush tbody input:checked { counter-increment:picked; }
.card.flush .bulk { flex-wrap:nowrap; white-space:nowrap; gap:.6rem; }
.card.flush .bulk label { font-size:0; gap:0; }
.card.flush .bulk label select { font-size:.92rem; }
.bulk-count::before { content:counter(picked) " selected"; font-weight:650; padding-right:.2rem; }
.badge { white-space:nowrap; }
.card.flush .bulk select { min-height:2.1rem; border-radius:999px; }
.card.flush .bulk button { border-radius:999px; }
.js .bulk-target:not(.on) { display:none; }
.bulk-target select { max-width:14rem; }
@media (max-width: 50rem) { .card.flush .bulk:has(.bulk-target.on) { flex-wrap:wrap; justify-content:center; border-radius:1.25rem; width:calc(100vw - 2rem); } .bulk-target select { max-width:11rem; } }
@media (max-width: 50rem) { body:has(> .bar) .card.flush .bulk { left:50%; } .bulk-count { display:none; } }
/* Images */
/* Toasts */
.toasts { position:fixed; left:50%; top:1.25rem; z-index:100; display:flex; flex-direction:column; align-items:center; gap:.5rem; transform:translateX(-50%); pointer-events:none; }
body:has(> .bar) .toasts { left:calc(50% + 7.5rem); }
.toast { display:flex; align-items:center; gap:.55rem; padding:.65rem 1.1rem .65rem .85rem; border-radius:999px; background:#1f1d1a; color:#f5f3ef; font-weight:560; font-size:.92rem; box-shadow:var(--shadow-lg); animation:toast-in .3s var(--ease); }
.toast::before { content:""; width:1.15rem; height:1.15rem; border-radius:50%; background:#5fbf8f url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23102018' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m5 12 5 5 9-10'/%3E%3C/svg%3E") center / .7rem no-repeat; }
.toast.error::before { background:#f08a80; }
.toast.leaving { animation:toast-out .25s ease forwards; }
@media (prefers-color-scheme: dark) { .toast { background:#f2f0eb; color:#1f1d1a; } }
@media (max-width: 50rem) { body:has(> .bar) .toasts { left:50%; } }
@keyframes toast-in { from { opacity:0; transform:translateY(-12px) scale(.96); } }
@keyframes toast-out { to { opacity:0; transform:translateY(-8px) scale(.98); } }
/* Dialogs: confirm and the command palette */
dialog.confirm, dialog.palette { border:1px solid var(--line-strong); border-radius:18px; background:var(--card); color:var(--text); box-shadow:var(--shadow-lg); padding:0; }
dialog.confirm::backdrop, dialog.palette::backdrop { background:rgb(20 18 15 / .35); backdrop-filter:blur(3px); }
dialog[open].confirm, dialog[open].palette { animation:pop .2s var(--ease); }
@keyframes pop { from { opacity:0; transform:translateY(8px) scale(.97); } }
dialog.confirm { width:min(26rem, calc(100vw - 2rem)); padding:1.4rem 1.4rem 1.1rem; }
dialog.confirm p { margin:0 0 1.2rem; font-size:1rem; line-height:1.5; }
.confirm-actions { display:flex; justify-content:flex-end; gap:.5rem; }
dialog.palette { width:min(38rem, calc(100vw - 2rem)); margin-top:12vh; overflow:hidden; }
.palette-search { display:flex; align-items:center; gap:.6rem; padding:.85rem 1rem; border-bottom:1px solid var(--line); color:var(--muted); }
.palette-search input { flex:1; border:0 !important; box-shadow:none !important; background:transparent !important; padding:0 !important; font-size:1.05rem; min-height:1.6rem !important; color:var(--text); }
.palette ul { list-style:none; margin:0; padding:.4rem; max-height:min(60vh, 26rem); overflow:auto; }
.palette-group { padding:.6rem .7rem .3rem; font-size:.72rem; font-weight:650; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); }
.palette [role=option] { display:flex; align-items:baseline; justify-content:space-between; gap:1rem; padding:.55rem .7rem; border-radius:10px; cursor:pointer; }
.palette [role=option] small { color:var(--muted); font-size:.8rem; }
.palette [role=option][aria-selected="true"] { background:var(--accent-soft); color:var(--accent); }
.palette-empty { padding:1.2rem .7rem; color:var(--muted); text-align:center; }
.palette-foot { display:flex; gap:1rem; margin:0; padding:.55rem 1rem; border-top:1px solid var(--line); background:var(--soft); font-size:.78rem; color:var(--muted); }
.palette-foot kbd { margin-right:.2rem; }
/* Menu drag and drop */
.drag-handle { display:grid; place-items:center; box-shadow:none; min-height:0; }
.drag-handle svg { width:1.1rem; height:1.1rem; fill:currentColor; }
.menu tr.dragging td { opacity:.35; }
.menu tr.dragging td:first-child { opacity:1; }
.menu tr.dragging { background:repeating-linear-gradient(135deg, var(--accent-soft) 0 8px, transparent 8px 16px); }
.menu tr.child td:nth-child(3) { transition:padding .18s var(--ease); }
body.is-dragging, body.is-dragging * { cursor:grabbing !important; user-select:none; }
.drag-ghost { position:fixed; z-index:90; pointer-events:none; display:flex; align-items:center; gap:.5rem; padding:.7rem 1rem; border:1px solid var(--accent); border-radius:12px; background:var(--card); color:var(--text); font-weight:620; box-shadow:var(--shadow-lg); transition:padding-left .18s var(--ease); }
.drag-ghost::before { content:""; width:.55rem; height:.55rem; border-radius:50%; background:var(--accent); }
.drag-ghost.nested { padding-left:2.2rem; }
.drag-ghost small { color:var(--muted); font-weight:500; }
/* Edit page */
.writer-tabs label { transition:background .15s, color .15s; }
.rt-toolbar { box-shadow:var(--shadow-sm); }
.rt-toolbar button { box-shadow:none; min-height:2rem; border-color:transparent; background:transparent; }
.rt-toolbar button:hover { background:var(--soft); border-color:var(--line); }
/* Style: the choices on the left, the preview beside them and in view while you scroll. */
main:has(.design-grid) { max-width:none; }
.design-grid { grid-template-columns:minmax(20rem, 26rem) minmax(0, 1fr); grid-template-areas:"form preview" "status preview"; }
.design-grid > form { grid-area:form; }
.design-grid > .status-panel { grid-area:status; }
.design-grid > .design-preview { grid-area:preview; grid-column:auto; position:sticky; top:1rem; display:flex; flex-direction:column; max-height:calc(100vh - 2rem); }
.design-grid .design-preview iframe { flex:1; height:auto; min-height:28rem; }
.design-grid .contrast { grid-template-columns:repeat(auto-fill, minmax(15rem, 1fr)); gap:.35rem 1rem; font-size:.9rem; }
.js .js-hide { display:none; }
@media (max-width: 60rem) {
  .design-grid { grid-template-columns:1fr; grid-template-areas:"form" "preview" "status"; }
  .design-grid > .design-preview { position:static; max-height:none; }
  .design-grid .design-preview iframe { height:70vh; }
}
.places-grid { display:grid; grid-template-columns:minmax(0, 1fr) minmax(20rem, 1fr); gap:1.25rem; align-items:start; }
.places-preview { position:sticky; top:1rem; }
.places-preview iframe { width:100%; height:34rem; border:1px solid var(--line); border-radius:8px; background:#fff; }
.place li { display:block; position:relative; transition:opacity .15s; }
.place li:has(> .drag-handle) { padding-left:2.6rem; }
.place .drag-handle { position:absolute; left:0; top:.25rem; }
.place ul:has(li) + p, .place ul:empty { display:none; }
.place li.dragging { opacity:.45; background:repeating-linear-gradient(135deg, var(--accent-soft) 0 8px, transparent 8px 16px); }
.place { transition:opacity .15s, border-color .15s; }
.is-dragging .place:not(.no-fit) { border-color:var(--accent); border-style:dashed; }
.is-dragging .place.no-fit { opacity:.4; }
.place form { display:flex; flex-wrap:nowrap; align-items:center; gap:.5rem; margin-top:.5rem; }
.place select { flex:1 1 auto; min-width:0; width:auto; }
.place button:disabled { opacity:.35; cursor:default; }
.place .just-moved strong { color:var(--ok); }
@media (max-width: 75rem) { .places-grid { grid-template-columns:minmax(0, 1fr); } .places-preview { position:static; } }
/* Theme gallery: each theme drawn small, live, on your own home page. */
.theme-gallery { list-style:none; margin:0 0 1.25rem; padding:0; display:grid; grid-template-columns:repeat(auto-fill, minmax(19rem, 1fr)); gap:1.1rem; }
.theme-card { padding:0; margin:0; overflow:hidden; display:flex; flex-direction:column; transition:transform .18s var(--ease), box-shadow .18s; }
.theme-card:hover { transform:translateY(-2px); box-shadow:var(--shadow-lg); }
.theme-card.in-use { border-color:var(--accent); box-shadow:0 0 0 1px var(--accent), var(--shadow); }
.theme-shot { display:block; position:relative; aspect-ratio:16 / 10; overflow:hidden; background:var(--soft); border-bottom:1px solid var(--line); }
.theme-shot iframe { position:absolute; top:0; left:0; width:400%; height:400%; border:0; transform:scale(.25); transform-origin:0 0; pointer-events:none; background:#fff; }
.theme-info { padding:1rem 1.15rem 1.15rem; display:flex; flex-direction:column; gap:.4rem; flex:1; }
.theme-info h2 { margin:0; display:flex; align-items:center; gap:.5rem; }
.theme-info p { margin:0 0 .4rem; }
.theme-info .actions { margin-top:auto; }
.theme-info h3 { margin:0; font-size:1.05rem; }
.current-theme { padding:0; overflow:hidden; display:grid; grid-template-columns:minmax(0, 1.35fr) minmax(16rem, 1fr); margin-bottom:1.75rem; }
.current-theme .theme-shot { aspect-ratio:16 / 10; border-bottom:0; border-right:1px solid var(--line); }
.current-theme .theme-info { padding:1.5rem 1.6rem; justify-content:center; }
.current-theme h2 { font-size:1.5rem; letter-spacing:-.01em; }
.current-theme .actions { margin-top:.6rem; }
.welcome { max-width:34rem; margin:1rem auto 0; }
.welcome-mark { display:flex; align-items:center; gap:.5rem; margin:0 0 1.5rem; font-weight:650; }
.welcome-steps { display:flex; gap:.5rem; list-style:none; margin:0 0 1.25rem; padding:0; }
.welcome-steps li { flex:1; padding-top:.5rem; border-top:3px solid var(--line-strong); font-size:.85rem; color:var(--muted); }
.welcome-steps li.done { border-color:var(--accent); }
.welcome-steps li[aria-current] { border-color:var(--accent); color:var(--text); font-weight:600; }
.welcome h1 { font-size:1.45rem; text-wrap:balance; }
.welcome .check { margin:.9rem 0 1.1rem; }
.welcome-skip { margin:1rem 0 0; }
.busy { margin:.9rem 0 0; color:var(--muted); }
.eyebrow { margin:0; font-size:.75rem; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:var(--accent); }
.section-head { margin:0 0 .85rem; font-size:1.1rem; }
.saved-note { display:flex; flex-wrap:wrap; align-items:center; gap:.4rem; font-size:.88rem; color:var(--muted); }
button.quiet { background:transparent; border-color:transparent; box-shadow:none; color:var(--muted); }
button.quiet:hover { color:var(--danger); border-color:transparent; background:var(--danger-soft); }
@media (max-width: 50rem) { .current-theme { grid-template-columns:1fr; } .current-theme .theme-shot { border-right:0; border-bottom:1px solid var(--line); } }
.grow { flex:1; min-width:0; overflow-wrap:anywhere; }
/* Style kits: each card drawn in its own colors; the picked one is ringed. */
.kits { border:0; padding:0; margin:0 0 1rem; min-width:0; }
.kits legend { font-weight:600; padding:0; margin-bottom:.25rem; }
.kit-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(7rem, 1fr)); gap:.7rem; margin-top:.75rem; }
.kit { position:relative; display:flex; flex-direction:column; gap:.45rem; padding:.5rem; border:1px solid var(--line); border-radius:var(--radius-sm); background:var(--card); cursor:pointer; transition:border-color .15s, box-shadow .15s, transform .15s var(--ease); }
.kit:hover { transform:translateY(-1px); box-shadow:var(--shadow-sm); }
.kit input { position:absolute; opacity:0; inset:0; margin:0; cursor:pointer; }
.kit svg { display:block; width:100%; height:auto; border-radius:6px; border:1px solid var(--line); }
.kit-name { font-weight:600; font-size:.92rem; padding:0 .15rem .1rem; display:flex; align-items:center; justify-content:space-between; }
.kit:has(input:checked) { border-color:var(--accent); box-shadow:0 0 0 2px var(--accent); }
.kit:has(input:checked) .kit-name::after { content:"✓"; color:var(--accent); }
.kit:has(input:focus-visible) { box-shadow:var(--ring); }
/* Theme options, and choices shown side by side in any form. */
.theme-options { border:0; padding:0; margin:1.5rem 0 1.25rem; min-width:0; }
.theme-options legend { font-weight:600; padding:0; margin-bottom:.25rem; }
.theme-options .field { margin:.75rem 0 0; }
.field > .label { display:block; font-weight:550; margin-bottom:.35rem; }
.field .segmented { display:inline-flex; flex-wrap:wrap; gap:.25rem; padding:.25rem; border-radius:999px; background:var(--soft); border:1px solid var(--line); }
.field .segmented label { position:relative; cursor:pointer; }
.field .segmented input { position:absolute; opacity:0; inset:0; margin:0; cursor:pointer; }
.field .segmented span { display:block; padding:.35rem .85rem; border-radius:999px; font-size:.9rem; color:var(--muted); transition:background .15s, color .15s; }
.field .segmented input:checked + span { background:var(--card); color:var(--text); box-shadow:var(--shadow-sm); font-weight:600; }
.field .segmented input:focus-visible + span { box-shadow:var(--ring); }
.notice { border:1px solid color-mix(in srgb, var(--accent) 25%, transparent); }
.table-wrap { overflow-x:auto; }
.activity td { vertical-align:top; }
.activity .nowrap { white-space:nowrap; }
.role-form .filters .grow { flex:1 1 16rem; }
/* What roles add up to: one line for each thing that's open. */
.can-all { margin:.25rem 0 .75rem; }
.can-also { margin:.75rem 0 0; font-size:.92rem; color:var(--muted); }
.can-do { margin:.3rem 0 0; padding-left:1.1rem; }
.can-do li + li { margin-top:.4rem; }
/* A form with what it adds up to beside it, which stays in view while choosing. On narrower screens
   it comes after the choices and before Save, so it's read on the way there. */
.with-preview { display:grid; grid-template-columns:minmax(0, 1fr); gap:1rem; align-items:start; }
.with-preview > .card { margin:0; }
.can-preview h2 { font-size:1.05rem; }
[data-access-preview] { transition:opacity .15s; }
[data-access-preview][aria-busy] { opacity:.55; }
@media (min-width: 72rem) {
  .with-preview { grid-template-columns:minmax(0, 1fr) minmax(0, 1fr); }
  .can-preview { grid-column:2; grid-row:1 / span 2; position:sticky; top:1rem; }
}
/* Rows that open something: the whole row is the link. */
.rows { list-style:none; margin:0 -.75rem; padding:0; }
.rows li + li { border-top:1px solid var(--line); }
.hook-form .card > label + label { display:block; margin-top:.9rem; }
.hook-form label:not(.check) + p { margin-top:.35rem; }
.hook-form h3 { margin:1rem 0 .25rem; font-size:.85rem; color:var(--muted); }
.hook-form + .card { margin-top:1.5rem; }
.card > .hook-form .actions { margin-top:1rem; }
.provider-list { list-style:none; margin:0; padding:0; display:grid; gap:.75rem; grid-template-columns:repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); }
.provider-list a { display:grid; gap:.25rem; align-content:start; height:100%; padding:1.1rem 1.25rem; border:1px solid var(--line); border-radius:var(--radius); background:var(--card); color:inherit; text-decoration:none; transition:border-color .15s, box-shadow .15s; }
.provider-list a:hover { border-color:var(--accent); }
.provider-list a:focus-visible { outline:none; border-color:var(--accent); box-shadow:var(--ring); }
.provider-list a > span { color:var(--muted); font-size:.92rem; }
.setup-step h2 { display:flex; align-items:center; gap:.6rem; }
.setup-step h2 > span { display:grid; place-items:center; flex:none; width:1.6rem; height:1.6rem; border-radius:50%; background:var(--accent-soft); color:var(--accent); font-size:.85rem; }
.setup-step ol { margin:.75rem 0; padding-left:1.25rem; }
.setup-step ol li { margin:.4rem 0; padding-left:.2rem; }
.setup-step .copy-row { margin:.6rem 0; align-items:start; }
.setup-step .copy-row textarea { flex:1; min-width:0; font-size:.8rem; }
.step-lost { display:block; font-size:.88rem; }
.setup-step .field { margin-top:1.1rem; }
.setup-step .field p { margin:.35rem 0 0; font-size:.9rem; }
.setup-step .field.wrong input[aria-invalid="true"] { border-color:var(--danger); }
.trash-table .kind::first-letter { text-transform:uppercase; }
.trash-do { text-align:right; }
@media (min-width:60rem) { .trash-do { white-space:nowrap; } }
@media (max-width:60rem) { .trash-do button { margin:.15rem 0; } }
.trash-do button { white-space:nowrap; }
.storage-problem { margin-bottom:1rem; border-color:var(--danger); background:var(--danger-soft); }
.storage-problem h2 { color:var(--danger); }
.problem-list { margin:.5rem 0; padding-left:1.1rem; }
.storage-form .setup-step { margin-bottom:1rem; }
.setup-step .field .field-problem { color:var(--danger); font-weight:500; }
.field-length[data-ok="true"] { color:var(--accent); }
.field-length[data-ok="false"] { color:var(--warn); }
/* Only what the chosen provider needs is shown. */
.mail-form .mail-other, .mail-form .mail-hint { display:none; margin:.9rem 0; }
.mail-form:has(option[value="other"]:checked) .mail-other { display:block; }
${["gmail", "icloud", "fastmail", "hostinger"].map((id) => `.mail-form:has(option[value="${id}"]:checked) .mail-hint[data-for="${id}"]`).join(", ")} { display:block; }
.mail-hint { padding:.7rem .9rem; border-radius:8px; background:var(--accent-soft, rgb(47 111 94 / .1)); }
.mail-other label + label, .mail-other p + label, .mail-form .card > * + label { display:block; margin-top:.9rem; }
label.spaced { display:block; margin-top:.9rem; }
.mail-link { display:flex; gap:.5rem; align-items:end; flex-wrap:wrap; margin-top:1rem; }
.mail-link label { flex:1; min-width:14rem; }
.mail-facts dd { overflow-wrap:anywhere; }
.mail-facts ul { margin:0; padding-left:1.1rem; }
@media (max-width:540px) { .mail-facts { grid-template-columns:1fr; gap:.1rem; } .mail-facts dd { margin-bottom:.6rem; } }
.tools-head { display:flex; justify-content:space-between; align-items:center; gap:1rem; margin:1.75rem 0 .75rem; }
.tools-head h2 { margin:0; }
.key-rows li { display:flex; gap:.5rem 1rem; align-items:center; flex-wrap:wrap; padding:.8rem .75rem; }
.key-rows .grow { flex:1 1 16rem; min-width:0; }
.key-rows p { margin:.2rem 0 0; }
.rows a { display:flex; gap:.85rem; align-items:center; min-height:3.25rem; padding:.65rem .75rem; border-radius:var(--radius-sm); color:var(--text); text-decoration:none; transition:background .15s; }
.rows a:hover { background:var(--soft); }
.rows a:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
.rows a::after { content:""; flex:none; width:.5rem; height:.5rem; border:solid var(--muted); border-width:1.5px 1.5px 0 0; transform:rotate(45deg); }
.rows .grow { display:flex; flex-direction:column; gap:.1rem; overflow-wrap:anywhere; }
.key-rows .grow { display:block; }
.key-rows .badge { margin-inline-start:.35rem; }
.rows .avatar { width:2.25rem; height:2.25rem; }
.people-rows .grow { flex-direction:row; flex-wrap:wrap; gap:.25rem .6rem; align-items:center; }
.nowrap { white-space:nowrap; }
.card-head { display:flex; flex-wrap:wrap; gap:.6rem 1rem; align-items:center; justify-content:space-between; margin-bottom:.9rem; }
.card-head h2 { margin:0; }
@media (max-width:640px) { .member-rows .seen { display:none; } }
.person-head { align-items:center; justify-content:flex-start; }
.person-head > div { flex:1; min-width:0; }
.person-head .lede { display:flex; flex-wrap:wrap; gap:.3rem .5rem; align-items:center; margin-top:.35rem; }
.person-head .badge { background:var(--card); }
.avatar.big { width:3.25rem; height:3.25rem; font-size:1.1rem; }
.comment-rows { list-style:none; margin:0; padding:0; }
.comment-row { padding:1.1rem 0; border-top:1px solid var(--line); overflow-wrap:anywhere; scroll-margin-top:5rem; }
.comment-row:first-child { border-top:0; padding-top:0; }
.comment-row:last-child { padding-bottom:0; }
.comment-who { display:flex; flex-wrap:wrap; gap:.2rem .6rem; align-items:center; margin:0; }
.comment-to { margin:.35rem 0 0; }
.comment-said { margin:.5rem 0 .8rem; max-width:65ch; white-space:pre-line; }
.comment-answer > summary { display:inline-flex; align-items:center; min-height:2.5rem; cursor:pointer; color:var(--accent); font-weight:600; }
.comment-answer form { max-width:40rem; }
.comment-answer .actions { margin-top:.75rem; }
.devices { margin:0 0 .5rem; padding:0; list-style:none; }
.choices-list { list-style:none; margin:0; padding:0; }
.choices-list li { display:flex; gap:1rem; align-items:center; justify-content:space-between; padding:.75rem 0; border-top:1px solid var(--line); }
.choices-list li:first-child { border-top:0; }
.choices-list li > div { max-width:34rem; }
.choices-list .muted { display:block; }
.removed > summary, .rule > summary { cursor:pointer; padding:.35rem 0; }
.rule { padding:.3rem 0 .6rem; border-bottom:1px solid var(--line); }
.rule .list { margin-top:.4rem; }
.must-tick { display:flex; gap:.75rem; align-items:flex-start; margin-top:1rem; padding:.9rem 1rem; border:2px solid var(--warn); border-radius:var(--radius-sm); background:var(--warn-soft); cursor:pointer; }
.must-tick input { flex:none; width:1.25rem; height:1.25rem; margin:.1rem 0 0; }
.must-tick:has(:checked) { border-color:var(--accent); background:var(--accent-soft); }
.tick-first { align-self:center; color:var(--warn); font-weight:600; }
.restore-form:has(#away-sure:checked) .tick-first { display:none; }
.theme-update { display:flex; flex-wrap:wrap; align-items:center; gap:1rem; border:2px solid var(--accent); }
.theme-update .grow { flex:1 1 18rem; }
.theme-update :is(h2, p) { margin:0; }
.theme-update p { margin-top:.35rem; }
.update-steps { padding-left:1.25rem; }
.update-steps li + li { margin-top:.85rem; }
.update-manual { margin-top:1rem; }
.update-progress { list-style:none; padding:0; margin:1rem 0 0; display:grid; gap:.6rem; }
.update-progress li { display:flex; gap:.6rem; align-items:center; color:var(--muted); }
.update-progress li::before { content:"○"; width:1.2em; text-align:center; }
.update-progress li.done::before { content:"✓"; color:var(--ok); }
.update-progress li.now { color:var(--text); font-weight:600; }
.update-progress li.now::before { content:"●"; color:var(--ok); }
.update-steps .copy-row { margin-top:.5rem; }
.theme-updated { border:2px solid var(--ok); background:var(--ok-soft); }
.theme-updated :is(h2, p) { margin:0; }
.theme-updated p { margin-top:.35rem; }
.theme-info .theme-undo { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:.5rem; margin:.75rem 0 0; padding-top:.75rem; border-top:1px solid var(--line); }
.collected { list-style:none; margin:0; padding:0; }
.collected li { display:flex; gap:.5rem; padding:.9rem 1.1rem; border-bottom:1px solid var(--line); }
.collected .pick { display:grid; place-items:center; width:1.75rem; height:1.75rem; flex:none; }
.collected .grow { min-width:0; overflow-wrap:anywhere; }
.collected-head { display:flex; flex-wrap:wrap; gap:.2rem .75rem; justify-content:space-between; margin:.15rem 0 0; }
.collected dl { margin:.5rem 0 0; }
.collected dt { font-size:.8rem; color:var(--muted); }
.collected dd { margin:0 0 .5rem; white-space:pre-wrap; max-width:44rem; }
.collected-foot { padding:.9rem 1.1rem; }
.plugin-versions { margin-bottom:1rem; }
.risk { display:inline-flex; align-items:center; gap:.4rem; font-size:.8rem; font-weight:650; white-space:nowrap; color:var(--muted); }
.risk.medium { color:var(--warn); }
.risk.high { color:var(--danger); }
.risk-bars { display:inline-flex; align-items:flex-end; gap:2px; }
.risk-bars i { width:4px; height:6px; border-radius:1px; background:currentColor; }
.risk-bars i + i { height:9px; }
.risk-bars i + i + i { height:12px; }
.risk.low i + i, .risk.medium i + i + i { opacity:.25; }
.risk-summary { display:flex; flex-wrap:wrap; align-items:baseline; gap:.35rem 1rem; margin:1rem 0; padding:.85rem 1rem; border-radius:8px; background:var(--soft); }
.risk-summary.medium { background:var(--warn-soft); }
.risk-summary.high { background:var(--danger-soft); }
.risk-summary .risk { font-size:.95rem; }
.risk-summary p { flex:1 1 18rem; margin:0; }
.asks { list-style:none; margin:.5rem 0 1rem; padding:0; }
.asks li { display:grid; grid-template-columns:7.5rem minmax(0, 1fr); gap:.2rem 1rem; align-items:baseline; padding:.6rem 0; border-top:1px solid var(--line); }
.asks li:first-child { border-top:0; }
.asks summary { display:inline-block; padding:.15rem 0; cursor:pointer; color:var(--accent); font-size:.88rem; }
.ask-why { margin:.2rem 0 0; color:var(--muted); font-size:.92rem; }
@media (max-width: 40rem) { .asks li { grid-template-columns:minmax(0, 1fr); } }
.hook-form:has(input[name="when"][value="soon"]:checked) .only-daily { display:none; }
.attention-head { margin:1.25rem 0 0; font-size:.85rem; color:var(--muted); }
.card > h2 + .attention-head { margin-top:0; }
.plugin-asks { margin:1rem 0; }
.plugin-asks > summary { padding:.3rem 0; cursor:pointer; }
.plugin-asks > summary .risk { margin-left:.5rem; }
.attention form.inline button + button { margin-left:.5rem; }
@media (max-width: 40rem) { .attention li:has(button + button) { flex-wrap:wrap; } .attention li:has(button + button) > div { flex-basis:100%; } }
.plugin-versions > summary { padding:.3rem 0; cursor:pointer; }
.plugin-role { margin:0 0 .75rem; } .plugin-role > form { margin:.75rem 0 1rem; }
.plugin-ready { display:flex; flex-wrap:wrap; align-items:center; gap:.75rem 1rem; margin:1rem 0; padding:.85rem 1rem; border:1px solid var(--line); border-radius:8px; background:var(--soft); }
.plugin-ready .grow { flex:1 1 14rem; min-width:0; }
.plugin-offer { display:flex; flex-direction:column; margin:0; }
.plugin-offer .actions { margin-top:auto; }
.plugin-offer h3 { margin-top:0; }
.must-choose { border:2px solid var(--warn); }
.restored { padding:2rem; border:2px solid var(--ok); background:var(--ok-soft); text-align:center; }
.restored-mark { display:grid; place-items:center; width:3.5rem; height:3.5rem; margin:0 auto 1rem; border-radius:50%; background:var(--ok); color:var(--card); font-size:1.9rem; font-weight:700; }
.restored .actions { justify-content:center; margin-top:1.25rem; }
.copy-row { display:flex; gap:.5rem; }
.copy-row input { flex:1; min-width:0; }
/* Roles and teams to tick: each is a target as wide as the form. */
.choices .check { position:relative; gap:.7rem; margin:.45rem 0; padding:.7rem .85rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); cursor:pointer; transition:border-color .15s, background .15s; }
.choices .check:hover { border-color:var(--muted); }
.choices .check:has(input:checked) { border-color:var(--accent); background:var(--accent-soft); }
.choices .check:has(input:focus-visible) { box-shadow:var(--ring); }
.choices .check strong { display:block; }
.choices .check .muted { font-size:.9rem; }
.choices .check:has(input:checked) .muted { color:color-mix(in srgb, var(--text) 78%, var(--accent)); }
.people-checks { display:flex; flex-wrap:wrap; gap:.2rem 1.4rem; }
.people-checks legend { margin-bottom:.35rem; }
/* A role: a list of permissions that read as sentences. */
.role-lines .row-actions { display:flex; gap:.4rem; }
.rows .row-fixed { display:flex; gap:.85rem; align-items:center; min-height:3.25rem; padding:.65rem .75rem; }
.kinds, fieldset.levels { display:flex; flex-wrap:wrap; gap:.4rem 1.25rem; }
.whose label.field, .whose + label.field { display:block; margin:.9rem 0 0; }
.kind-links .button { margin:0 .25rem .4rem 0; }
button.small { padding:.3rem .7rem; font-size:.85rem; }
.some-parts { display:grid; gap:1rem; min-width:0; }
.some-parts > .card { margin:0; }
.field-grid .every { border:0; padding:0; margin:0 0 .75rem; }
.own-rules { margin-bottom:1rem; }
.own-rules .actions { flex-wrap:nowrap; }
.own-rules select { width:auto; }
.some-form + .card { margin-top:1.5rem; }
.conditions h3 { margin:1.25rem 0 .2rem; font-size:1rem; }
.conditions .add-condition { max-width:18rem; margin-top:.75rem; }
.conditions .condition[hidden] { display:none; }
.sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
@media (max-width: 50rem) {
  .people-rows a { align-items:flex-start; }
  .people-rows a::after { align-self:center; }
  .people-rows .grow { flex-direction:column; align-items:flex-start; gap:.2rem; }
  .people-rows .seen { font-size:.85rem; text-align:right; max-width:6rem; }
  .choices-list li { flex-wrap:wrap; }
  .page-head:has(> .button) { flex-wrap:wrap; }
}
.views { display:flex; flex-wrap:wrap; gap:.4rem .8rem; align-items:center; margin-bottom:.75rem; }
.views nav { display:flex; flex-wrap:wrap; gap:.4rem; }
.view { padding:.28rem .8rem; border:1px solid var(--line-strong); border-radius:999px; color:var(--text); font-size:.88rem; font-weight:550; text-decoration:none; }
.view:hover { background:var(--soft); }
.view[aria-current] { border-color:var(--accent); background:var(--accent); color:var(--accent-text); }
.views form { margin:0; }
.view-save summary { cursor:pointer; color:var(--muted); font-size:.9rem; }
.view-save form { display:flex; flex-wrap:wrap; gap:.6rem 1rem; align-items:center; margin:.6rem 0 .3rem; padding:.8rem; border:1px solid var(--line); border-radius:var(--radius); background:var(--card); }
/* The image library: a wall of rows that fill the width, whatever shape the pictures are. */
.library { --row:12rem; position:relative; }
.library[data-size="small"] { --row:7.5rem; }
.library[data-size="large"] { --row:18rem; }
.library-bar { display:flex; flex-wrap:wrap; gap:.6rem 1rem; align-items:center; justify-content:space-between; margin-bottom:1rem; }
.library-bar .toolbar { flex:1 1 24rem; margin:0; }
.tile-size { display:inline-flex; gap:2px; margin:0; padding:3px; border:1px solid var(--line); border-radius:999px; background:var(--soft); }
.tile-size[hidden] { display:none; }
.tile-size label { position:relative; cursor:pointer; }
.tile-size input { position:absolute; inset:0; margin:0; opacity:0; cursor:pointer; }
.tile-size span { display:block; padding:.3rem .8rem; border-radius:999px; font-size:.85rem; color:var(--muted); }
.tile-size input:checked + span { background:var(--card); color:var(--text); box-shadow:var(--shadow-sm); }
.tile-size input:focus-visible + span { box-shadow:var(--ring); }
.upload { display:flex; flex-wrap:wrap; gap:.5rem; align-items:center; margin:0; }
.upload-pick { position:relative; display:inline-flex; align-items:center; gap:.4rem; cursor:pointer; overflow:hidden; }
.upload-pick[hidden] { display:none; }
.upload-pick .icon { width:1.1rem; height:1.1rem; }
.upload.instant .upload-pick input, .chooser .upload-pick input { position:absolute; inset:0; opacity:0; cursor:pointer; font-size:0; }
.upload-pick:has(input:focus-visible) { box-shadow:var(--ring); }
.upload.instant .upload-send { display:none; }
.month { margin-bottom:1.75rem; }
.month h2 { margin:0 0 .6rem; font-size:1rem; }
.wall { list-style:none; margin:0; padding:0; display:flex; flex-wrap:wrap; gap:6px; }
.wall li { flex:1 1 auto; height:var(--row); max-width:100%; min-width:calc(var(--row) * .6); }
/* The last row keeps its shape instead of stretching. */
.wall::after { content:""; flex:1000 1 0; }
.tile { position:relative; display:block; height:100%; overflow:hidden; border-radius:8px; background:var(--soft); color:#fff; text-decoration:none; }
.tile img { display:block; width:auto; height:100%; min-width:100%; max-width:100%; object-fit:cover; transition:transform .5s var(--ease); }
.tile:hover img { transform:scale(1.035); }
.tile-name { position:absolute; inset:auto 0 0; padding:2rem .7rem .55rem; font-size:.82rem; line-height:1.3; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; background:linear-gradient(transparent, rgb(0 0 0 / .78)); opacity:0; transition:opacity .2s; }
.tile:hover .tile-name, .tile:focus-visible .tile-name, .tile.on .tile-name { opacity:1; }
.tile-flag { position:absolute; top:.45rem; left:.45rem; padding:.12rem .5rem; border-radius:999px; background:rgb(20 20 18 / .82); font-size:.72rem; white-space:nowrap; }
.tile:focus-visible { outline:3px solid var(--accent); outline-offset:2px; }
.tile.on { outline:3px solid var(--accent); outline-offset:2px; }
.wall li { position:relative; }
.tile-pick { position:absolute; top:0; right:0; display:grid; place-items:center; width:2.75rem; height:2.75rem; cursor:pointer; opacity:0; transition:opacity .15s; }
.tile-pick input { width:1.35rem; height:1.35rem; margin:0; box-shadow:0 0 0 2px rgb(255 255 255 / .85), 0 1px 6px rgb(0 0 0 / .5); border-radius:4px; }
.wall li:hover .tile-pick, .tile-pick:focus-within, form:has(.tile-pick :checked) .tile-pick, html:not(.js) .tile-pick { opacity:1; }
.wall li:has(.tile-pick :checked) .tile { outline:3px solid var(--accent); outline-offset:-3px; }
.wall li:has(.tile-pick :checked) .tile img { opacity:.75; }
.folders { display:flex; width:fit-content; max-width:100%; border-radius:1.2rem; }
.folder-name { margin:-.25rem 0 1rem; }
.folder-name summary { width:fit-content; cursor:pointer; color:var(--muted); font-size:.9rem; }
.folder-name form { margin-top:.5rem; }
.pick-bar { position:sticky; top:.75rem; z-index:5; display:flex; flex-wrap:wrap; align-items:center; gap:.5rem .6rem; margin-bottom:1rem; padding:.6rem .8rem; border:1px solid var(--line-strong); border-radius:var(--radius); background:var(--card); box-shadow:var(--shadow); }
.pick-bar input { width:13rem; max-width:100%; }
.js form:not(:has(.tile-pick :checked)) .pick-bar { display:none; }
.library-empty { display:grid; justify-items:center; align-content:center; min-height:20rem; padding:2rem; border:2px dashed var(--line-strong); border-radius:var(--radius); text-align:center; }
.library-empty h2 { margin:0 0 .35rem; }
.library-empty p { margin:0; color:var(--muted); }
.with-details { --row:9rem; }
.library.with-details[data-size="large"] { --row:13rem; }
.library-details[hidden] { display:none; }
.library-details { outline:none; }
.with-details .library-main { display:grid; grid-template-columns:minmax(0, 1fr) 23rem; gap:1.25rem; align-items:start; }
.library-details { position:sticky; top:1rem; max-height:calc(100vh - 2rem); overflow:auto; padding:.75rem 1rem 1.25rem; border:1px solid var(--line); border-radius:var(--radius); background:var(--card); box-shadow:var(--shadow); }
.panel-bar { display:flex; gap:.25rem; margin-bottom:.6rem; }
.panel-bar > :last-child { margin-left:auto; }
.icon-button { display:grid; place-items:center; width:2.25rem; height:2.25rem; padding:0; border:0; border-radius:999px; background:transparent; box-shadow:none; color:var(--text); }
.icon-button:hover:not(:disabled) { background:var(--soft); }
.icon-button:disabled { opacity:.35; }
.image-page { display:grid; gap:1.5rem; }
.image-stage { display:grid; place-items:center; overflow:hidden; border-radius:12px; background:var(--soft); }
.image-stage img { display:block; max-width:100%; width:auto; height:auto; max-height:75vh; }
.image-info { min-width:0; }
.focus { display:grid; gap:.6rem; margin:0 0 1rem; padding:0; border:0; }
.focus legend { padding:0; margin-bottom:.3rem; font-weight:600; }
.focus [hidden] { display:none; }
.focus label { display:grid; grid-template-columns:7rem 1fr; align-items:center; gap:.5rem; font-size:.88rem; }
.focus input { width:100%; accent-color:var(--accent); }
.focus-pad { position:relative; justify-self:start; line-height:0; cursor:crosshair; touch-action:manipulation; }
.focus-pad img { max-width:100%; max-height:18rem; border-radius:8px; }
.focus-dot { position:absolute; width:1.6rem; height:1.6rem; margin:-.8rem 0 0 -.8rem; border:3px solid #fff; border-radius:50%; box-shadow:0 0 0 2px #000, inset 0 0 0 1px #000; pointer-events:none; }
.focus-crops { display:flex; gap:.75rem; align-items:flex-end; }
.focus-crops figure { margin:0; font-size:.78rem; color:var(--muted); }
.focus-crops img { display:block; height:4.5rem; object-fit:cover; border-radius:6px; margin-bottom:.2rem; }
.focus-crops .wide { width:8rem; }
.focus-crops .square { width:4.5rem; }
.focus-crops .tall { width:3.2rem; }
.image-info h1, .panel-title { margin:0 0 .2rem; font-size:1.2rem; overflow-wrap:anywhere; }
.image-info h2:not(.panel-title) { margin:1.4rem 0 .3rem; font-size:.95rem; }
.library-details .image-page { gap:1rem; }
.library-details .image-stage img { max-height:15rem; }
@media (min-width: 62rem) { main > .image-page { grid-template-columns:minmax(0, 1fr) 23rem; align-items:start; } }
.uploads { list-style:none; margin:0 0 1rem; padding:0; display:grid; grid-template-columns:repeat(auto-fill, minmax(min(22rem, 100%), 1fr)); gap:.6rem; }
.uploads[hidden] { display:none; }
.uploading { display:flex; gap:.75rem; align-items:center; padding:.6rem; border:1px solid var(--line); border-radius:var(--radius-sm); background:var(--card); font-size:.88rem; }
.uploading canvas { width:3.5rem; height:3.5rem; flex:none; object-fit:cover; border-radius:6px; background:var(--soft); }
.upload-words { display:grid; gap:.15rem; flex:1; min-width:0; overflow-wrap:anywhere; }
.uploading progress { width:100%; height:.35rem; accent-color:var(--accent); }
.uploading.failed { border-color:var(--danger); }
.uploading.failed canvas { display:none; }
.uploading.failed .muted { color:var(--danger); }
.dropping::after { content:"Drop to add"; position:fixed; inset:1rem; z-index:60; display:grid; place-items:center; border:3px dashed var(--accent); border-radius:var(--radius); background:color-mix(in srgb, var(--bg) 88%, transparent); color:var(--text); font-size:1.6rem; font-weight:650; pointer-events:none; }
.chooser { --row:8.5rem; width:min(66rem, calc(100vw - 2rem)); height:min(46rem, calc(100vh - 2rem)); max-height:none; padding:0; border:1px solid var(--line-strong); border-radius:var(--radius); background:var(--card); color:var(--text); box-shadow:var(--shadow-lg); overflow:hidden; }
.chooser[open] { display:flex; flex-direction:column; }
.chooser::backdrop { background:rgb(20 18 15 / .45); }
.chooser-head { display:flex; flex-wrap:wrap; gap:.75rem; align-items:center; padding:.8rem 1rem; border-bottom:1px solid var(--line); }
.chooser-head .search { display:flex; align-items:center; gap:.5rem; flex:1 1 12rem; padding:0 .7rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); color:var(--muted); }
.chooser-head .search:focus-within { border-color:var(--accent); box-shadow:var(--ring); }
.chooser-head .search input { width:100%; border:0 !important; padding:.5rem 0 !important; background:transparent !important; box-shadow:none !important; outline:none; }
.chooser .uploads { margin:1rem 1rem 0; }
.chooser-body { flex:1; overflow:auto; padding:1rem; outline:none; }
.chooser-body[aria-busy] { opacity:.6; }
.media-do { display:flex; gap:.5rem; }
.media-do [hidden] { display:none; }
::view-transition-group(picked) { animation-duration:.32s; animation-timing-function:cubic-bezier(.2,.8,.2,1); }
.image-do { margin:1rem 0 0; }
.change-head { display:flex; gap:1.25rem; align-items:center; margin-bottom:1.25rem; }
.change-head img { width:8rem; max-height:8rem; object-fit:contain; border-radius:10px; background:var(--soft); }
.change-head h1 { margin:0; overflow-wrap:anywhere; }
.change-head .lede { margin:.25rem 0 0; }
.trash-pic { width:3rem; height:2.25rem; margin-right:.6rem; object-fit:cover; border-radius:5px; vertical-align:middle; }
/* Only when the window is made narrower with details open: they cover the wall. */
@media (max-width: 61.99rem) { .with-details .library-main { display:block; } .library-details { position:fixed; inset:0; z-index:50; max-height:none; border:0; border-radius:0; } }
@media (hover: none) { .tile-name, .tile-pick { opacity:1; } }
@media (max-width: 50rem) { .library { --row:8.5rem; } .tile-size { display:none; } .library-bar .toolbar { flex-basis:100%; } .chooser { width:100vw; max-width:none; height:100dvh; border:0; border-radius:0; margin:0; } }
.api-list { overflow-wrap:anywhere; list-style:none; margin:0; padding:0; display:grid; gap:.45rem; }
.api-list a { text-underline-offset:.2em; }
.api-method { display:inline-block; min-width:3.6rem; text-align:center; font:650 .72rem/1.7 ui-monospace, "SF Mono", Menlo, monospace; border-radius:6px; background:var(--soft); color:var(--muted); border:1px solid var(--line); }
.api-method.get { background:var(--ok-soft); color:var(--ok); border-color:transparent; }
.api-method.post, .api-method.patch { background:var(--warn-soft); color:var(--warn); border-color:transparent; }
.api-groups { display:flex; flex-wrap:wrap; gap:.4rem; margin-bottom:1rem; }
.api-groups a { padding:.3rem .75rem; border:1px solid var(--line); border-radius:999px; text-decoration:none; color:var(--text); background:var(--card); }
.api-groups a[aria-current] { background:var(--accent-soft); border-color:var(--accent); font-weight:600; }
.api-endpoint, .api-answer { scroll-margin-top:4.5rem; }
:is(.api-list, .api-endpoint, .api-fields) code { font-family:ui-monospace, "SF Mono", Menlo, monospace; font-size:.88em; }
.api-more { margin-bottom:.9rem; }
.api-more > summary { cursor:pointer; color:var(--muted); margin-bottom:.7rem; }
.api-inputs p { margin:.3rem 0 0; font-size:.88rem; }
.api-endpoint { overflow-wrap:anywhere; }
.api-endpoint > summary { cursor:pointer; }
.api-endpoint[open] > summary { margin-bottom:.9rem; }
.api-endpoint form label { display:block; margin:0 0 .25rem; font-weight:600; }
.api-inputs { display:grid; grid-template-columns:repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); gap:.8rem 1rem; margin-bottom:.8rem; }
.api-inputs :is(input, select) { width:100%; }
.api-endpoint textarea { width:100%; }
.api-answer { margin-top:1.1rem; padding-top:.9rem; border-top:1px solid var(--line); }
.api-answer pre { max-height:28rem; }
.api-code { margin-top:.9rem; }
.api-code > summary { cursor:pointer; color:var(--muted); }
.api-fields { overflow-x:auto; }
.code-comment { color:var(--muted); }
.code-keyword { color:light-dark(#8a3c7c, #dd9fd2); }
.code-string, .code-number { color:light-dark(#24603f, #9bd1a8); }
.code-property { color:light-dark(#7e4018, #e5b48c); }
.code-function, .code-tag { color:light-dark(#23599a, #9cc3f0); }
`;
