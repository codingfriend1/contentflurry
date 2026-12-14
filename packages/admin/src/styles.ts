// Served as a file so the admin's CSP can forbid inline styles and scripts.
export const adminCss = `
:root { --bg:#f6f6f7; --card:#fff; --text:#1d1d1f; --muted:#62646a; --line:#e2e2e6; --accent:#1f5fbf; --danger:#b3261e; --ok:#1e7a3c; --warn:#8a5a00; }
@media (prefers-color-scheme: dark) { :root { --bg:#121214; --card:#1c1c1f; --text:#ececef; --muted:#a3a5ab; --line:#2e2e33; --accent:#8ab4f8; --danger:#f2b8b5; --ok:#7fd89a; --warn:#f5c26b; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
a { color:var(--accent); }
.bar { display:flex; flex-wrap:wrap; gap:1rem; align-items:center; padding:.75rem 1.25rem; background:var(--card); border-bottom:1px solid var(--line); }
.bar nav { display:flex; flex-wrap:wrap; gap:.25rem 1rem; }
.bar nav a, .subnav a { text-decoration:none; padding:.2rem 0; border-bottom:2px solid transparent; }
.bar nav a[aria-current], .subnav a[aria-current] { border-bottom-color:var(--accent); font-weight:600; }
.subnav { display:flex; flex-wrap:wrap; gap:.25rem 1.25rem; padding:.5rem 1.25rem; border-bottom:1px solid var(--line); font-size:.95rem; }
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
.notice { padding:.6rem .9rem; border-left:4px solid var(--accent); background:var(--card); border-radius:4px; }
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
.bar .signout { margin-left:auto; display:flex; align-items:center; gap:.5rem; font-size:.9rem; }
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
@media (max-width: 40rem) {
  .bar { gap:.5rem; padding:.6rem .9rem; }
  .bar nav { gap:.15rem .8rem; font-size:.95rem; }
  .subnav { padding:.4rem .9rem; overflow-x:auto; flex-wrap:nowrap; white-space:nowrap; }
}
.logo { font-weight:700; color:inherit; text-decoration:none; }
main { max-width:72rem; margin:0 auto; padding:1.5rem 1.25rem 4rem; }
h1 { font-size:1.6rem; margin:.5rem 0 1rem; }
h2 { font-size:1.1rem; }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:1rem 1.25rem; margin-bottom:1rem; }
.error { border-color:var(--danger); }
.list { list-style:none; margin:0; padding:0; }
.list li { display:flex; flex-wrap:wrap; gap:.5rem 1rem; align-items:baseline; padding:.6rem 0; border-bottom:1px solid var(--line); }
.list li:last-child { border-bottom:0; }
.muted { color:var(--muted); font-size:.9rem; }
.badge { font-size:.8rem; padding:.1rem .5rem; border-radius:999px; border:1px solid var(--line); }
.badge.published { color:var(--ok); border-color:currentColor; }
.badge.draft, .badge.published_with_changes { color:var(--warn); border-color:currentColor; }
.badge.archived { color:var(--muted); }
.grid { display:grid; grid-template-columns: minmax(0,1fr) 20rem; gap:1rem; align-items:start; }
@media (max-width: 60rem) { .grid { grid-template-columns: 1fr; } }
.field { margin-bottom:1rem; }
.field > label { display:block; font-weight:600; margin-bottom:.25rem; }
input:not([type=checkbox]), textarea, select { width:100%; font:inherit; padding:.5rem .6rem; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:inherit; }
select[multiple] { min-height:8rem; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:.95rem; }
.check { display:flex; gap:.5rem; align-items:center; margin:.25rem 0; }
button, .button { font:inherit; padding:.5rem .9rem; border-radius:8px; border:1px solid var(--line); background:var(--card); color:inherit; cursor:pointer; text-decoration:none; display:inline-block; }
.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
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
.rt-toolbar { display:flex; flex-wrap:wrap; gap:.25rem; padding:.35rem; border:1px solid var(--line); border-bottom:0; border-radius:8px 8px 0 0; position:sticky; top:0; background:Canvas; z-index:1; }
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
.attention li { align-items:center; }
.facts { display:grid; grid-template-columns:max-content 1fr; gap:.35rem 1rem; margin:0; }
.facts dt { font-weight:600; }
.facts dd { margin:0; }
`;
