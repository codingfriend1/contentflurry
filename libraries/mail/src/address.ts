/** One address, one account: capital letters don't make a different mailbox. */
export const cleanAddress = (text: string): string => text.trim().toLowerCase();

/** One plain address: no names, lists or line breaks, so it can't become more than one recipient. */
export const isMailAddress = (text: string): boolean =>
  text.length <= 254 &&
  /^[^\s@,;:<>()[\]\\"]+@[^\s@,;:<>()[\]\\"]+\.[^\s@,;:<>()[\]\\".]+$/.test(text);

/** A single line, for subjects and names. */
export const oneLine = (text: string, max: number): string =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what's removed
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .trim()
    .slice(0, max);
