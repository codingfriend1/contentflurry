// ContentFlurry's logo: a prompt, where you type, and a sparkle, where AI helps.
const prompt = "M10 18 L22.75 33 L10 48";
const spark = "M50 7 Q52.8 14.2 60 17 Q52.8 19.8 50 27 Q47.2 19.8 40 17 Q47.2 14.2 50 7Z";

const logo = (attributes: string, main: string, light: string) =>
  `<svg ${attributes} viewBox="0 0 64 64"><path d="${prompt}" fill="none" stroke="${main}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/><rect x="29" y="41" width="17" height="7.5" rx="3.75" fill="${main}"/><path d="${spark}" fill="${light}"/></svg>`;

/** Inside a page, in that page's own colors, so it follows dark mode. */
export const logoMark = logo(
  'class="mark" aria-hidden="true" focusable="false"',
  "var(--accent)",
  "var(--accent-2)",
);

/** On its own, as a browser's icon. */
export const logoIcon = logo('xmlns="http://www.w3.org/2000/svg"', "#2f6f5e", "#5fae90");
