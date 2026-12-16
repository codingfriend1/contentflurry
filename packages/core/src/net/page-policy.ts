import { createHash } from "node:crypto";

/**
 * The one script a public page can run: it gives each interactive part the height it asks for. Parts
 * run in frames of their own, cut off from the site (D-127), so they can't do it themselves.
 */
export const pageScript =
  'addEventListener("message",e=>{let h=e.data&&e.data.cfHeight;if(typeof h=="number"&&h>=0)for(let f of document.querySelectorAll("iframe.cf-interactive"))if(f.contentWindow==e.source)f.height=Math.min(Math.ceil(h),5000)})';

/** How a page's policy names a script, so that one runs and no other. */
export const scriptHash = (script: string): string =>
  `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

/**
 * What a page made by a theme may load and do. No third-party requests by default (invariant 10). No
 * scripts but ours: a stranger's theme could otherwise act as whoever is signed in, with the admin at
 * the same address.
 */
export const pagePolicy = (forms: "'self'" | "'none'"): string =>
  `default-src 'self'; script-src ${scriptHash(pageScript)}; img-src 'self' https: data:; media-src 'self' https:; frame-src 'self' https:; object-src 'none'; base-uri 'self'; form-action ${forms}`;
