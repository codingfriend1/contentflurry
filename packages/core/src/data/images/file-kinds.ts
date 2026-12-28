// What a file in the library is, told from its bytes, and the name it gets.

export const pdfType = "application/pdf";

/** Whether it's a picture, which pages can show, rather than a PDF, which they link to. */
export const isPicture = (m: { mime: string }): boolean => m.mime !== pdfType;

/** Identify an image by its bytes, never by name or claimed type. SVG is refused: it can carry scripts. */
export function sniffImage(b: Uint8Array): string | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...b.subarray(start, end));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(8, 12))) return "image/avif";
  return null;
}

/** Whether bytes are a PDF, which starts by saying so. */
export const isPdf = (b: Uint8Array): boolean =>
  String.fromCharCode(...b.subarray(0, 5)) === "%PDF-";

const extensions: Record<string, string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "image/avif": ["avif"],
  [pdfType]: ["pdf"],
};

/** A name that's safe in an address and on a disk. */
export function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const clean = base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+\./g, ".")
    .replace(/^[.-]+|-+$/g, "")
    .slice(-100);
  return clean || "file";
}

/** The served type comes from the extension, so it must match the sniffed type. */
export function withExtension(name: string, mime: string): string {
  const allowed = extensions[mime] as string[];
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  if (allowed.includes(ext)) return name;
  return `${dot > 0 ? name.slice(0, dot) : name}.${allowed[0]}`;
}
