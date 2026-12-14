// Drag and drop for the menu editor. Without this script the Order numbers keep working; with it,
// each row gets a handle you can drag (mouse or touch) or move with the arrow keys, and the
// numbers are rewritten to match, so the server sees the same form either way. A top-level link
// moves together with the dropdown links under it.

const setup = (table: HTMLTableElement) => {
  const body = table.tBodies[0];
  if (!body) return;
  table.classList.add("draggable");
  const head = table.tHead?.rows[0];
  head
    ?.insertCell(0)
    .append(
      Object.assign(document.createElement("span"), { className: "sr-only", textContent: "Move" }),
    );

  const rows = () => [...body.rows];
  const isChild = (row: Element | null): boolean =>
    row instanceof HTMLTableRowElement && row.classList.contains("child");
  const block = (row: HTMLTableRowElement) => {
    const out = [row];
    if (isChild(row)) return out;
    for (let next = row.nextElementSibling; next; next = next.nextElementSibling) {
      if (!isChild(next)) break;
      out.push(next as HTMLTableRowElement);
    }
    return out;
  };
  const place = (group: HTMLTableRowElement[], before: Element | null) => {
    for (const r of group) body.insertBefore(r, before);
  };
  const after = (row: HTMLTableRowElement, moving: HTMLTableRowElement) => {
    const group = isChild(moving) ? [row] : block(row);
    return group[group.length - 1]?.nextElementSibling ?? null;
  };
  const renumber = () => {
    rows().forEach((row, i) => {
      const order = row.querySelector<HTMLInputElement>('input[name="menu_order"]');
      if (order) order.value = String(i + 1);
      const handle = row.querySelector<HTMLButtonElement>(".drag-handle");
      const label = row.querySelector<HTMLInputElement>('input[name="menu_label"]')?.value.trim();
      handle?.setAttribute("aria-label", `Move ${label || `link ${i + 1}`}. Use the arrow keys.`);
    });
  };

  for (const row of rows()) {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "drag-handle";
    handle.textContent = "⠿";
    row.insertCell(0).append(handle);
    const level = row.querySelector<HTMLSelectElement>('select[name="menu_level"]');
    level?.addEventListener("change", () => row.classList.toggle("child", level.value === "1"));

    handle.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const group = block(row);
      if (e.key === "ArrowUp") {
        let prev: Element | null = row.previousElementSibling;
        // A top-level link jumps over the whole group above it; a dropdown link moves one row.
        while (prev && !isChild(row) && isChild(prev)) prev = prev.previousElementSibling;
        if (!prev) return;
        place(group, prev);
      } else {
        const next = group[group.length - 1]?.nextElementSibling;
        if (!(next instanceof HTMLTableRowElement)) return;
        place(group, after(next, row));
      }
      renumber();
      handle.focus();
    });

    handle.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try {
        handle.setPointerCapture(e.pointerId);
      } catch {}
      const group = block(row);
      for (const r of group) r.classList.add("dragging");
      const move = (ev: PointerEvent) => {
        const target = rows().find((r) => {
          if (group.includes(r) || (!isChild(row) && isChild(r))) return false;
          const box = r.getBoundingClientRect();
          return ev.clientY >= box.top && ev.clientY <= box.bottom;
        });
        if (!target) return;
        const box = target.getBoundingClientRect();
        place(group, ev.clientY < box.top + box.height / 2 ? target : after(target, row));
      };
      const done = () => {
        for (const r of group) r.classList.remove("dragging");
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", done);
        handle.removeEventListener("pointercancel", done);
        renumber();
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", done);
      handle.addEventListener("pointercancel", done);
    });
  }
  body.addEventListener("input", renumber);
  renumber();
};

for (const table of document.querySelectorAll<HTMLTableElement>("fieldset.menu table"))
  setup(table);
