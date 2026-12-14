// Served as a file so the admin's CSP can forbid inline styles and scripts.
export const adminCss = `
:root { --bg:#f6f4f0; --card:#fff; --side:#fbfaf7; --text:#24221e; --muted:#6f6a62; --line:#ebe6df; --line-strong:#ddd6cc; --soft:#faf8f5; --accent:#2f6f5e; --accent-soft:#e4efe9; --accent-text:#fff; --danger:#b3261e; --ok:#2f7a4b; --ok-soft:#e5f2ea; --warn:#9a6212; --warn-soft:#f8eedd; --radius:14px; --radius-sm:9px; }
@media (prefers-color-scheme: dark) { :root { --bg:#161513; --card:#1f1e1b; --side:#1a1917; --text:#ecebe7; --muted:#a8a39b; --line:#2e2c28; --line-strong:#3a3833; --soft:#24231f; --accent:#7fc3a9; --accent-soft:#22342d; --accent-text:#10241d; --danger:#f2b8b5; --ok:#86d19e; --ok-soft:#1e3326; --warn:#f0c27a; --warn-soft:#3a2e1a; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif; -webkit-font-smoothing:antialiased; }
a { color:var(--accent); }
body:has(> .bar) { padding-left:15rem; }
.bar { position:fixed; inset:0 auto 0 0; width:15rem; display:flex; flex-direction:column; gap:.2rem; padding:1.1rem .85rem; background:var(--side); border-right:1px solid var(--line); overflow-y:auto; }
.logo { display:flex; align-items:center; gap:.55rem; padding:.2rem .5rem 1.1rem; font-weight:700; color:var(--text); text-decoration:none; letter-spacing:-.01em; }
.mark { width:22px; height:22px; border-radius:7px; background:linear-gradient(135deg,var(--accent),#7fb39f); }
.bar nav { display:flex; flex-direction:column; gap:.1rem; }
.bar nav a { display:flex; align-items:center; gap:.65rem; padding:.5rem .65rem; border-radius:var(--radius-sm); color:var(--text); text-decoration:none; font-weight:550; opacity:.85; }
.bar nav a:hover { background:var(--soft); opacity:1; }
.bar nav a[aria-current] { background:var(--accent-soft); color:var(--accent); opacity:1; }
.bar nav .viewsite { margin-top:.6rem; padding-top:.85rem; border-top:1px solid var(--line); border-radius:0 0 var(--radius-sm) var(--radius-sm); color:var(--muted); }
.icon { width:18px; height:18px; flex:none; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
/* The current area's pages, nested under it in the sidebar. */
.subnav { display:flex; flex-direction:column; gap:.05rem; margin:.1rem 0 .4rem 1.55rem; padding-left:.6rem; border-left:1px solid var(--line-strong); }
.bar .subnav a { padding:.32rem .6rem; font-weight:500; font-size:.9rem; color:var(--muted); opacity:1; }
.bar .subnav a:hover { color:var(--text); }
.bar .subnav a[aria-current] { background:transparent; color:var(--accent); font-weight:650; }
.filters { display:flex; flex-wrap:wrap; gap:.75rem 1rem; align-items:flex-end; }
.filters label { display:flex; flex-direction:column; gap:.2rem; font-size:.9rem; }
.filters input[type=search] { min-width:16rem; }
.selectable li { display:flex; flex-wrap:wrap; gap:.4rem .6rem; align-items:center; }
.selectable input[type=checkbox] { width:1.1rem; height:1.1rem; }
.bulk { display:flex; flex-wrap:wrap; gap:.75rem; align-items:flex-end; margin-top:1rem; padding-top:1rem; border-top:1px solid var(--line); }
.bulk label { display:flex; flex-direction:column; gap:.2rem; font-size:.9rem; }
.pager { display:flex; gap:1.25rem; align-items:center; justify-content:center; margin:1rem 0; }
.badge.scheduled { border-color:var(--accent); color:var(--accent); }
.upload input[type=file] { display:block; width:100%; padding:1.5rem; border:2px dashed var(--line); border-radius:8px; background:var(--bg); margin-top:.35rem; }
.media-grid { list-style:none; padding:0; display:grid; grid-template-columns:repeat(auto-fill, minmax(10rem, 1fr)); gap:.75rem; }
.media-grid a { display:flex; flex-direction:column; gap:.35rem; padding:.5rem; background:var(--card); border:1px solid var(--line); border-radius:8px; text-decoration:none; color:var(--text); font-size:.85rem; overflow-wrap:anywhere; }
.media-grid img { width:100%; aspect-ratio:4/3; object-fit:cover; border-radius:4px; background:var(--bg); }
.media-large { max-width:100%; max-height:24rem; display:block; margin:0 auto 1rem; border-radius:6px; }
.badge.low { background:transparent; color:var(--danger); border:1px solid currentColor; }
.notice { padding:.7rem 1rem; background:var(--accent-soft); color:var(--text); border-radius:var(--radius-sm); }
.media-picker { max-width:48rem; width:90vw; border:1px solid var(--line); border-radius:10px; background:var(--card); color:var(--text); }
.media-picker ul { list-style:none; padding:0; display:grid; grid-template-columns:repeat(auto-fill, minmax(8rem, 1fr)); gap:.5rem; max-height:60vh; overflow:auto; }
.media-picker button.pick { display:flex; flex-direction:column; gap:.25rem; width:100%; padding:.35rem; font-size:.8rem; text-align:left; }
.media-picker img { width:100%; aspect-ratio:4/3; object-fit:cover; }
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
.menu tr.child td:nth-child(2)::before { content:"↳"; position:absolute; margin-left:-1.2rem; margin-top:.45rem; color:var(--muted); }
@media (max-width: 40rem) { .menu thead { display:none; } .menu tr { display:grid; grid-template-columns:4.5rem 1fr; gap:.25rem; padding:.5rem 0; border-top:1px solid var(--line); } }
.tiles { list-style:none; padding:0; display:grid; grid-template-columns:repeat(auto-fill, minmax(15rem, 1fr)); gap:1rem; }
.tiles li { margin:0; }
.tiles p { margin:.35rem 0 0; }
main { max-width:66rem; padding:1.75rem 2.5rem 4rem; }
body:not(:has(> .bar)) main { margin:0 auto; }
h1 { font-size:1.75rem; letter-spacing:-.02em; margin:.25rem 0 1.25rem; }
h2 { font-size:1.02rem; margin:0 0 .75rem; }
.card { background:var(--card); border:1px solid var(--line); border-radius:var(--radius); padding:1.15rem 1.4rem; margin-bottom:1rem; box-shadow:0 1px 2px rgba(40,30,20,.04); }
/* Phones: a slim top bar, a section switcher, and a bottom tab bar within thumb reach. */
.sections, .tabbar, .me-link { display:none; }
@media (max-width: 50rem) {
  body:has(> .bar) { padding-left:0; padding-bottom:4.5rem; }
  .bar { position:sticky; top:0; z-index:10; width:auto; height:auto; flex-direction:row; align-items:center; gap:.5rem; padding:.55rem .9rem; border-right:0; border-bottom:1px solid var(--line); overflow:visible; }
  .logo { padding:0; margin-right:auto; }
  .bar nav { display:none; }
  .bar .user { display:none; }
  .me-link { display:block; text-decoration:none; border-radius:50%; }
  .me-link[aria-current] .avatar { box-shadow:0 0 0 2px var(--accent); }
  .sections { display:block; position:relative; margin:.75rem .9rem 0; }
  .sections summary { list-style:none; display:flex; align-items:center; gap:.4rem; padding:.55rem .8rem; background:var(--card); border:1px solid var(--line-strong); border-radius:var(--radius-sm); cursor:pointer; }
  .sections summary::-webkit-details-marker { display:none; }
  .sections summary::after { content:""; margin-left:auto; width:.5rem; height:.5rem; border-right:2px solid var(--muted); border-bottom:2px solid var(--muted); transform:rotate(45deg) translateY(-2px); }
  .sections[open] summary::after { transform:rotate(-135deg); }
  .sections-menu { position:absolute; left:0; right:0; top:calc(100% + .3rem); z-index:15; display:flex; flex-direction:column; padding:.3rem; background:var(--card); border:1px solid var(--line-strong); border-radius:var(--radius-sm); box-shadow:0 8px 24px rgb(0 0 0 / .12); }
  .sections-menu a { padding:.65rem .7rem; border-radius:6px; color:var(--text); text-decoration:none; }
  .sections-menu a[aria-current] { background:var(--accent-soft); color:var(--accent); font-weight:600; }
  .tabbar { display:flex; position:fixed; left:0; right:0; bottom:0; z-index:20; background:var(--bg-elevated, var(--card)); border-top:1px solid var(--line); padding:.3rem .3rem calc(.3rem + env(safe-area-inset-bottom)); }
  .tabbar > a, .tabbar .more > summary { flex:1; display:flex; flex-direction:column; align-items:center; gap:.15rem; padding:.35rem 0; font-size:.72rem; font-weight:600; color:var(--muted); text-decoration:none; border-radius:var(--radius-sm); list-style:none; cursor:pointer; }
  .tabbar .more { flex:1; display:flex; }
  .tabbar .more > summary::-webkit-details-marker { display:none; }
  .tabbar .icon { width:22px; height:22px; }
  .tabbar [aria-current] { color:var(--accent); }
  .tabbar .more[open] > summary { color:var(--text); }
  .sheet { position:fixed; left:.6rem; right:.6rem; bottom:calc(4.4rem + env(safe-area-inset-bottom)); display:flex; flex-direction:column; padding:.4rem; background:var(--card); border:1px solid var(--line-strong); border-radius:14px; box-shadow:0 -8px 30px rgb(0 0 0 / .15); }
  .sheet a { display:flex; align-items:center; gap:.7rem; padding:.8rem .8rem; border-radius:8px; color:var(--text); text-decoration:none; font-weight:550; }
  .sheet a[aria-current] { background:var(--accent-soft); color:var(--accent); }
  .sheet .sheet-viewsite { margin-top:.3rem; border-top:1px solid var(--line); border-radius:0 0 8px 8px; color:var(--muted); }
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
.badge.published_with_changes { background:var(--warn-soft); color:var(--warn); }
.badge.draft, .badge.archived { background:var(--soft); color:var(--muted); }
.grid { display:grid; grid-template-columns: minmax(0,1fr) 20rem; gap:1rem; align-items:start; }
@media (max-width: 60rem) { .grid { grid-template-columns: 1fr; } }
.field { margin-bottom:1rem; }
.field > label { display:block; font-weight:600; margin-bottom:.25rem; }
input:not([type=checkbox]):not([type=radio]):not([type=color]), textarea, select { width:100%; font:inherit; padding:.5rem .65rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); background:var(--card); color:inherit; }
input[type=checkbox], input[type=radio] { accent-color:var(--accent); }
select[multiple] { min-height:8rem; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:.95rem; }
.check { display:flex; gap:.5rem; align-items:center; margin:.25rem 0; }
button, .button { font:inherit; font-weight:550; font-size:.92rem; padding:.45rem .9rem; border-radius:var(--radius-sm); border:1px solid var(--line-strong); background:var(--card); color:var(--text); cursor:pointer; text-decoration:none; display:inline-flex; align-items:center; gap:.4rem; white-space:nowrap; }
button:hover, .button:hover { border-color:var(--muted); }
.primary { background:var(--accent); border-color:var(--accent); color:var(--accent-text); }
.primary:hover { border-color:var(--accent); filter:brightness(1.08); }
.danger { color:var(--danger); }
.actions, .stack { display:flex; flex-wrap:wrap; gap:.5rem; }
.stack { flex-direction:column; align-items:stretch; }
.stack button { width:100%; }
form.inline { display:inline; }
.history { padding-left:1.2rem; }
.history li { margin-bottom:.75rem; display:flex; flex-direction:column; gap:.25rem; }
.warning { color:var(--warn); }
fieldset { border:1px solid var(--line); border-radius:8px; }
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
.rt-toolbar { display:flex; flex-wrap:wrap; gap:.25rem; padding:.35rem; border:1px solid var(--line); border-bottom:0; border-radius:8px 8px 0 0; position:sticky; top:0; background:var(--card); z-index:1; }
.rt-toolbar button { padding:.25rem .6rem; font-size:.9rem; }
.rt-toolbar button[aria-pressed="true"] { background:var(--accent); color:#fff; border-color:var(--accent); }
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
.rt-content blockquote { border-left:3px solid var(--line); margin-left:0; padding-left:1rem; }
.rt-content table { border-collapse:collapse; }
.rt-content td, .rt-content th { border:1px solid var(--line); padding:.3rem .5rem; }
.rt-content .cf-embed, .rt-content .cf-legacy { padding:.6rem; border:1px dashed var(--line); border-radius:6px; font-size:.9rem; }
.rt-content .cf-footnotes { border-top:1px solid var(--line); margin-top:1.5rem; font-size:.9rem; }
.rt-content [data-cf-footnote-body]::before { content:"[" attr(data-label) "] "; font-weight:600; }
.rt-content .cf-footnote-ref { color:var(--accent); }
.attention li { align-items:center; flex-wrap:nowrap; } .attention li > div { flex:1; }
.facts { display:grid; grid-template-columns:max-content 1fr; gap:.35rem 1rem; margin:0; }
.facts dt { font-weight:600; }
.facts dd { margin:0; }
.visually-hidden { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
.page-head { display:flex; align-items:flex-end; justify-content:space-between; gap:1rem; margin-bottom:1.25rem; }
.page-head h1 { margin:0; }
.lede { margin:.2rem 0 0; color:var(--muted); }
.toolbar { display:flex; flex-wrap:wrap; gap:.6rem; align-items:center; margin-bottom:.75rem; }
.toolbar .search { display:flex; align-items:center; gap:.5rem; flex:1 1 16rem; max-width:24rem; padding:0 .7rem; border:1px solid var(--line-strong); border-radius:var(--radius-sm); background:var(--card); color:var(--muted); }
.toolbar .search input { border:0 !important; padding:.5rem 0 !important; background:transparent !important; outline:none; }
.toolbar .search:focus-within { outline:3px solid var(--accent); outline-offset:1px; }
.toolbar .sort select { width:auto; }
.toolbar .clear { font-size:.9rem; }
.chips { display:flex; flex-wrap:wrap; gap:.3rem; margin-bottom:1rem; }
.chips a { padding:.3rem .75rem; border-radius:999px; text-decoration:none; color:var(--muted); font-weight:550; font-size:.9rem; border:1px solid transparent; }
.chips a b { font-weight:600; margin-left:.15rem; opacity:.7; }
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
.by-claude { color:var(--accent); font-weight:600; }
.nowrap { white-space:nowrap; }
.card.flush .bulk { margin:0; padding:.75rem .9rem; border-top:0; background:var(--soft); align-items:center; }
.card.flush .bulk label { flex-direction:row; align-items:center; gap:.5rem; }
.card.flush .bulk select { width:auto; }
.card.flush .bulk [role=status] { margin-left:auto; }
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
.page-menu[open] .burger { background:transparent; }
.page-menu[open] .burger::before { top:0; transform:rotate(45deg); }
.page-menu[open] .burger::after { top:0; transform:rotate(-45deg); }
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
.editor .side-fields h2, .editor .status-panel h2 { font-size:.8rem; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); margin:0 0 .75rem; }
.editor .side-fields .field { margin-bottom:.9rem; }
.main-fields .field:first-child input { font-size:1.35rem; font-weight:650; padding:.6rem .75rem; }
.main-fields textarea[rows="18"] { min-height:28rem; }
@media (max-width: 62rem) {
  .editor { grid-template-columns:minmax(0,1fr); }
  .editor .main-fields, .editor .form-actions, .editor .side-fields, .editor > .status-panel { grid-column:1; grid-row:auto; }
  .editor .main-fields { order:1; } .editor .form-actions { order:2; } .editor .side-fields { order:3; } .editor > .status-panel { order:4; }
}
/* Focus: only the title and the text, centered. A checkbox, so no script is needed. */
.focus-toggle input { position:absolute; opacity:0; width:1px; height:1px; }
.focus-toggle:has(input:focus-visible) { outline:3px solid var(--accent); }
body:has(#focus:checked) .page-menu[open] .page-menu-items { display:none; }
.focus-exit { display:none; }
body:has(#focus:checked) { padding-left:0; padding-bottom:0; }
body:has(#focus:checked) .bar, body:has(#focus:checked) .tabbar, body:has(#focus:checked) .sections,
body:has(#focus:checked) .edit-head, body:has(#focus:checked) .side-fields, body:has(#focus:checked) .status-panel { display:none; }
body:has(#focus:checked) main { max-width:none; }
body:has(#focus:checked) .editor { grid-template-columns:minmax(0,44rem); justify-content:center; padding-top:2.5rem; }
body:has(#focus:checked) .editor .main-fields, body:has(#focus:checked) .editor .form-actions { grid-column:1; grid-row:auto; }
body:has(#focus:checked) .editor .main-fields { background:transparent; border:0; box-shadow:none; padding:0; }
body:has(#focus:checked) .editor .form-actions { justify-content:flex-end; background:transparent; border:0; box-shadow:none; padding:0; }
body:has(#focus:checked) .editor .form-actions button { flex:none; }
body:has(#focus:checked) .rt-content { font-size:1.12rem; line-height:1.75; min-height:60vh; }
body:has(#focus:checked) .focus-exit { display:inline-flex; position:fixed; top:.75rem; right:.75rem; z-index:30; }
/* Phones: writing comes first. No tab bar on edit pages, a toolbar that stays at the top while
   you scroll, bigger buttons spaced apart, and saving at the top and after the text, never over it. */
@media (max-width: 50rem) {
  body:has(.editor) { padding-bottom:0; }
  body:has(.editor) .tabbar { display:none; }
  body:has(.editor) .bar { position:static; }
  .edit-head { align-items:flex-start; flex-wrap:nowrap; margin-bottom:.9rem; }
  .edit-head h1 { font-size:1.45rem; }
  .editor { gap:.9rem; }
  .editor .card { padding:.9rem .8rem; border-radius:12px; }
  .main-fields .field:first-child input { font-size:1.1rem; }
  .main-fields textarea { field-sizing:content; min-height:4.5rem; }
  .rt-toolbar { flex-wrap:nowrap; overflow-x:auto; gap:.45rem; padding:.45rem; top:0; z-index:5; scrollbar-width:none; }
  .rt-toolbar button { min-width:2.75rem; min-height:2.75rem; padding:.3rem .7rem; font-size:1rem; flex:none; }
  .rt-content { padding:.8rem .7rem; font-size:1.05rem; min-height:60vh; }
  .editor .form-actions { flex-direction:column; gap:.75rem; }
  .editor .form-actions button { width:100%; min-height:3rem; }
}
`;
