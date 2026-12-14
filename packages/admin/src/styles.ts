// Served as a file so the admin's CSP can forbid inline styles and scripts.
export const adminCss = `
:root { --bg:#f6f6f7; --card:#fff; --text:#1d1d1f; --muted:#62646a; --line:#e2e2e6; --accent:#1f5fbf; --danger:#b3261e; --ok:#1e7a3c; --warn:#8a5a00; }
@media (prefers-color-scheme: dark) { :root { --bg:#121214; --card:#1c1c1f; --text:#ececef; --muted:#a3a5ab; --line:#2e2e33; --accent:#8ab4f8; --danger:#f2b8b5; --ok:#7fd89a; --warn:#f5c26b; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
a { color:var(--accent); }
.bar { display:flex; flex-wrap:wrap; gap:1rem; align-items:center; padding:.75rem 1.25rem; background:var(--card); border-bottom:1px solid var(--line); }
.bar nav { display:flex; flex-wrap:wrap; gap:1rem; }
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
`;
