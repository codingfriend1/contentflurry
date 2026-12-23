/** A message in plain parts. The same words make the text and the HTML version. */
export interface Letter {
  to: string;
  /** Where an answer goes, if not to the address it's sent from. */
  replyTo?: string;
  subject: string;
  paragraphs: string[];
  /** A button, with its address also written out for mail apps that show plain text. */
  link?: { label: string; url: string };
  /** Smaller, after the button: why they get this. */
  after?: string[];
  /** Where they stop emails like this one, without signing in. Mail apps show a button for it too. */
  stop?: { label: string; url: string };
  /** A look of its own for mail apps that show HTML, with the same words. */
  html?: string;
}

export const escapeHtml = (text: string) =>
  text.replace(
    /[&"<>]/g,
    (ch) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[ch] ?? ch,
  );

/**
 * Both versions of a message. No images, tracking or outside styles, unless it has a look of its own
 * (such as a newsletter's).
 */
export function letterBody(letter: Letter): { text: string; html: string } {
  const { paragraphs, link, after = [], stop } = letter;
  const written = (x: Letter["link"]) => (x ? [`${x.label}: ${x.url}`] : []);
  const text = [...paragraphs, ...written(link), ...after, ...written(stop)].join("\n\n");
  if (letter.html) return { text, html: letter.html };
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${escapeHtml(letter.subject)}</title></head><body style="font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;max-width:34rem;margin:0 auto;padding:24px">${paragraphs
    .map((p) => `<p>${escapeHtml(p).replaceAll("\n", "<br>")}</p>`)
    .join("")}${
    link
      ? `<p><a href="${escapeHtml(link.url)}" style="display:inline-block;padding:10px 18px;border-radius:6px;background:#2f6f5e;color:#ffffff;text-decoration:none">${escapeHtml(link.label)}</a></p><p style="font-size:14px">Or copy this address: ${escapeHtml(link.url)}</p>`
      : ""
  }${after.map((p) => `<p style="font-size:14px">${escapeHtml(p).replaceAll("\n", "<br>")}</p>`).join("")}${stop ? `<p style="font-size:14px"><a href="${escapeHtml(stop.url)}">${escapeHtml(stop.label)}</a></p>` : ""}</body></html>`;
  return { text, html };
}
