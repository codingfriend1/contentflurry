/**
 * Which part of a picture stays in view where a design crops it (D-131). Themes crop with
 * `object-fit: cover`, so core marks the pictures and no theme or plugin has to do anything. It's
 * attributes and a few rules, since pages may not have styles of their own (see `pagePolicy`).
 */
export interface Focus {
  x: number;
  y: number;
}

/** Takes up no specificity, so a theme that places a picture itself wins. */
export const focusCss = `\n:where(img[data-cf-x]) { object-position: var(--cf-x, 50%) var(--cf-y, 50%); }\n${[
  "x",
  "y",
]
  .flatMap((side) =>
    Array.from(
      { length: 11 },
      (_, i) => `:where(img[data-cf-${side}="${i * 10}"]) { --cf-${side}: ${i * 10}%; }`,
    ),
  )
  .join("\n")}\n`;

/** `focusOf` gives null for a picture that's gone, or that stays in the middle. */
export const focusImages = (html: string, focusOf: (id: string) => Focus | null): string =>
  html.replace(
    /<img(?=\s[^>]*?\ssrc="\/media\/([\w-]+)\/|\ssrc="\/media\/([\w-]+)\/)/gi,
    (tag, after?: string, first?: string) => {
      const focus = focusOf((after ?? first) as string);
      return focus ? `${tag} data-cf-x="${focus.x}" data-cf-y="${focus.y}"` : tag;
    },
  );
