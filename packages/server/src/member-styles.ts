/**
 * The look of members' own pages: plain, with the site's own colors and fonts. They're drawn by core
 * and not by the theme, because a theme never sees who is signed in (invariant 4).
 */
const pageCss = `
*{box-sizing:border-box}
html{color-scheme:light;-webkit-text-size-adjust:100%}
body{--text:var(--cf-color-text,#1f2421);--page:var(--cf-color-background,#fff);--accent:var(--cf-color-accent,#2f6f5e);--soft:color-mix(in srgb,var(--text) 72%,var(--page));--line:color-mix(in srgb,var(--text) 16%,var(--page));--edge:color-mix(in srgb,var(--text) 52%,var(--page));--danger:#b3261e;
margin:0;min-height:100vh;display:flex;flex-direction:column;background:color-mix(in srgb,var(--text) 4%,var(--page));color:var(--text);font:1rem/1.55 var(--cf-font-ui,system-ui,-apple-system,"Segoe UI",sans-serif)}
a{color:var(--accent)}
:focus-visible{outline:3px solid color-mix(in srgb,var(--accent) 60%,transparent);outline-offset:2px}
.top{padding:1.25rem 1rem 0;text-align:center}
.top a{display:inline-block;padding:.5rem;color:inherit;font-weight:700;font-size:1.1rem;text-decoration:none;overflow-wrap:anywhere}
main{width:100%;max-width:27rem;margin:0 auto;padding:1.25rem 1rem 3rem}
main.wide{max-width:36rem}
.card{background:var(--page);border:1px solid var(--line);border-radius:14px;padding:1.75rem}
.card+.card{margin-top:1rem}
h1{margin:0 0 .5rem;font:700 1.5rem/1.25 var(--cf-font-heading,inherit);color:var(--cf-color-heading,inherit);text-wrap:balance}
.wide>h1{margin:0 0 1rem}
h2{margin:0 0 .25rem;font-size:1.05rem;line-height:1.35}
p{margin:0 0 1rem;text-wrap:pretty}
.soft{color:var(--soft);font-size:.94rem}
.who{font-weight:600;overflow-wrap:anywhere}
form{margin:0}
h1+form{margin-top:1rem}
label{display:block;font-weight:600;margin-bottom:.35rem}
input:not([type=hidden]){width:100%;min-height:48px;padding:.6rem .8rem;border:1px solid var(--edge);border-radius:10px;background:var(--page);color:inherit;font:inherit}
textarea{width:100%;padding:.6rem .8rem;border:1px solid var(--edge);border-radius:10px;background:var(--page);color:inherit;font:inherit;resize:vertical;margin-bottom:1rem}
label .soft{font-weight:400}
blockquote{margin:0 0 1rem;padding:.1rem 0 .1rem 1rem;border-left:3px solid var(--line);overflow-wrap:anywhere}
blockquote p,.said{margin:.25rem 0 0;white-space:pre-line}
:is(input,textarea)[aria-invalid=true]{border-color:var(--danger)}
input.code{font-size:1.5rem;letter-spacing:.18em;font-variant-numeric:tabular-nums;text-align:center}
.hint{margin:.35rem 0 0}
button,.button{display:flex;width:100%;min-height:48px;align-items:center;justify-content:center;padding:.6rem 1rem;border:1px solid var(--edge);border-radius:10px;background:var(--page);color:var(--text);font:inherit;font-weight:600;line-height:1.2;text-align:center;text-decoration:none;cursor:pointer}
button:hover,.button:hover{background:color-mix(in srgb,var(--text) 6%,var(--page))}
button.main,.button.main{margin-top:1rem;background:var(--accent);border-color:var(--accent);color:var(--page)}
button.main:hover,.button.main:hover{background:color-mix(in srgb,var(--accent) 88%,#000)}
button.danger,.button.danger{border-color:var(--danger);color:var(--danger)}
button.danger.main{background:var(--danger);color:#fff}
button.danger.main:hover{background:#8f1d17}
[hidden]{display:none!important}
input.cf-hp:not([type=hidden]){position:absolute;width:1px;height:1px;min-height:0;padding:0;border:0;clip-path:inset(50%)}
.or{display:flex;align-items:center;gap:.75rem;margin:1.25rem 0;color:var(--soft);font-size:.9rem}
.or::before,.or::after{content:"";flex:1;border-top:1px solid var(--line)}
.links{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.25rem 1rem;margin-top:1rem}
.links button,.links a{display:inline-flex;width:auto;min-height:44px;align-items:center;padding:0;border:0;background:none;color:var(--accent);font-weight:600;text-decoration:underline;text-underline-offset:3px}
.links button:hover{background:none}
.error,.done{border-radius:10px;padding:.75rem .9rem;margin:0 0 1rem}
.error{background:color-mix(in srgb,var(--danger) 9%,var(--page));border:1px solid color-mix(in srgb,var(--danger) 45%,var(--page))}
.done{background:color-mix(in srgb,var(--accent) 10%,var(--page));border:1px solid color-mix(in srgb,var(--accent) 35%,var(--page))}
.status:empty{display:none}
.status{margin:1rem 0 0}
.row{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}
.row>:first-child{flex:1 1 14rem;min-width:0;overflow-wrap:anywhere}
.row p:last-child{margin-bottom:0}
.row button,.row .button{width:auto;min-height:44px;flex:none}
ul{list-style:none;margin:1rem 0;padding:0;border-top:1px solid var(--line)}
li{padding:.75rem 0;border-bottom:1px solid var(--line)}
li strong{display:block;overflow-wrap:anywhere}
.acts{display:flex;gap:.5rem}
details{margin-top:.25rem}
summary{display:inline-flex;min-height:44px;align-items:center;color:var(--accent);font-weight:600;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
details form{display:flex;gap:.5rem;align-items:end;margin:.25rem 0 .5rem;flex-wrap:wrap}
details form>div{flex:1 1 12rem}
details button{width:auto}
.state{display:inline-block;margin-left:.4rem;padding:.1rem .5rem;border:1px solid var(--line);border-radius:99px;font-size:.82rem;font-weight:600;vertical-align:middle}
@media (max-width:26rem){.card{padding:1.35rem 1.1rem}}
`;

/** The theme's own colors and fonts: only its variables, so its other styles can't upset a form. */
export function memberCss(themeCss: string, chosen: string): string {
  const root = /:root\s*\{([^}]*)\}/.exec(themeCss)?.[1] ?? "";
  const vars = [...root.matchAll(/--cf-(?:color|font)-[\w-]+\s*:\s*[^;{}]+;/g)]
    .map((m) => m[0])
    // A theme may come from a stranger: where people sign in, it can't load anything from elsewhere.
    .filter((v) => !/url\(|image|src\(|\/\*|\\/i.test(v));
  return `${vars.length ? `:root{${vars.join("")}}\n` : ""}${chosen}${pageCss}`;
}
