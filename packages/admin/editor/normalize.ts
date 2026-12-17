// Editors add attributes with default values (null, or 1 for a table cell's span) that the stored
// format leaves out. Normalizing both sides makes "the editor kept everything" a plain comparison,
// and keeps saved documents in the same shape as imported and Markdown ones.

interface Json {
  type?: string;
  attrs?: Record<string, unknown>;
  marks?: Json[];
  content?: Json[];
  [key: string]: unknown;
}

const defaults: Record<string, Record<string, unknown>> = {
  orderedList: { start: 1 },
  tableCell: { colspan: 1, rowspan: 1 },
  tableHeader: { colspan: 1, rowspan: 1 },
};

export function normalizeDoc<T>(node: T): T {
  const n = node as Json;
  if (!n || typeof n !== "object") return node;
  const out: Json = { ...n };
  if (n.attrs) {
    const attrs = Object.fromEntries(
      Object.entries(n.attrs).filter(
        ([k, v]) => v !== null && v !== undefined && defaults[String(n.type)]?.[k] !== v,
      ),
    );
    if (Object.keys(attrs).length) out.attrs = attrs;
    else delete out.attrs;
  }
  if (n.marks) {
    if (n.marks.length) out.marks = n.marks.map((m) => normalizeDoc(m));
    else delete out.marks;
  }
  if (n.content) {
    // Same text, same meaning: drop empty text and join neighbours with the same marks, as editors do.
    const merged: Json[] = [];
    for (const child of n.content.map((c) => normalizeDoc(c))) {
      if (child.type === "text" && !child.text) continue;
      // A video block still waiting for its address.
      if (child.type === "embed" && !child.attrs?.url) continue;
      const prev = merged.at(-1);
      if (
        prev?.type === "text" &&
        child.type === "text" &&
        JSON.stringify(prev.marks ?? []) === JSON.stringify(child.marks ?? [])
      ) {
        merged[merged.length - 1] = { ...prev, text: String(prev.text) + String(child.text) };
      } else merged.push(child);
    }
    if (merged.length) out.content = merged;
    else delete out.content;
  }
  return out as T;
}
