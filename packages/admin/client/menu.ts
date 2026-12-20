// Drag and drop for the menu editor. Without this script the Order numbers keep working; with it,
// each row gets a handle. Dragging shows a lifted card that follows the pointer while the other
// links slide out of the way; drag right to put a link in the dropdown of the one above, left to
// take it out. The keyboard does the same with the arrow keys. The numbers and "Where" choices
// are rewritten to match, so the server sees the same form either way. A top-level link moves
// together with the dropdown links under it. The posts of a category are put in order the same way,
// without dropdowns.

import { dragHandle, lift, slide } from "./drag.ts";

const setup = (table: HTMLTableElement) => {
  const body = table.tBodies[0];
  if (!body || table.classList.contains("draggable")) return;
  table.classList.add("draggable");
  table.tHead?.rows[0]
    ?.insertCell(0)
    .append(
      Object.assign(document.createElement("span"), { className: "sr-only", textContent: "Move" }),
    );
  const live = Object.assign(document.createElement("p"), { className: "sr-only" });
  live.setAttribute("aria-live", "polite");
  table.after(live);

  const rows = () => [...body.rows];
  const levelOf = (row: HTMLTableRowElement) =>
    row.querySelector<HTMLSelectElement>('select[name="menu_level"]');
  const isChild = (row: Element | null): boolean =>
    row instanceof HTMLTableRowElement && row.classList.contains("child");
  const labelOf = (row: HTMLTableRowElement) =>
    row.querySelector("[data-label]")?.textContent?.trim() ||
    row.querySelector<HTMLInputElement>('input[name="menu_label"]')?.value.trim() ||
    "Empty link";
  // Moving a post says that the owner wants an order of their own.
  const choose = () => {
    const on = table.closest("fieldset")?.querySelector<HTMLInputElement>('[name="order_on"]');
    if (on) on.checked = true;
  };
  const block = (row: HTMLTableRowElement) => {
    const out = [row];
    if (isChild(row)) return out;
    for (let next = row.nextElementSibling; next; next = next.nextElementSibling) {
      if (!isChild(next)) break;
      out.push(next as HTMLTableRowElement);
    }
    return out;
  };
  const setLevel = (row: HTMLTableRowElement, child: boolean) => {
    const select = levelOf(row);
    if (select) select.value = child ? "1" : "0";
    row.classList.toggle("child", child);
  };
  // A link can only sit in a dropdown under a top-level link above it.
  const tidy = () => {
    const first = rows()[0];
    if (first && isChild(first)) setLevel(first, false);
  };
  const renumber = () => {
    tidy();
    rows().forEach((row, i) => {
      const order = row.querySelector<HTMLInputElement>("input[data-place]");
      if (order) order.value = String(i + 1);
      row
        .querySelector(".drag-handle")
        ?.setAttribute(
          "aria-label",
          `Move ${labelOf(row)}. Up and down arrows reorder${levelOf(row) ? ", right and left arrows put it in or out of a dropdown" : ""}.`,
        );
    });
  };

  const flip = (change: () => void, except: HTMLTableRowElement[] = []) =>
    slide(
      rows().filter((r) => !except.includes(r)),
      change,
    );

  const moveBy = (row: HTMLTableRowElement, dir: -1 | 1) => {
    const group = block(row);
    flip(() => {
      if (dir < 0) {
        let prev = row.previousElementSibling;
        while (prev && !isChild(row) && isChild(prev)) prev = prev.previousElementSibling;
        if (prev) for (const r of group) body.insertBefore(r, prev);
      } else {
        const last = group[group.length - 1];
        const next = last?.nextElementSibling as HTMLTableRowElement | null;
        if (!next) return;
        const span = isChild(row) ? [next] : block(next);
        const after = span[span.length - 1]?.nextElementSibling ?? null;
        for (const r of group) body.insertBefore(r, after);
      }
    });
    renumber();
  };

  for (const row of rows()) {
    const handle = dragHandle();
    row.insertCell(0).append(handle);
    levelOf(row)?.addEventListener("change", () => {
      row.classList.toggle("child", levelOf(row)?.value === "1");
      renumber();
    });

    handle.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        moveBy(row, e.key === "ArrowUp" ? -1 : 1);
        choose();
        live.textContent = `${labelOf(row)} moved to position ${rows().indexOf(row) + 1}.`;
      } else if (levelOf(row) && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
        e.preventDefault();
        const child = e.key === "ArrowRight";
        if (child && (rows()[0] === row || block(row).length > 1)) return;
        setLevel(row, child);
        renumber();
        live.textContent = `${labelOf(row)} ${child ? "is now in the dropdown" : "is now in the menu"}.`;
      } else return;
      handle.focus();
    });

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const group = block(row);
      const wasChild = isChild(row);
      const wasAt = rows().indexOf(row);
      const wasBefore = group[group.length - 1]?.nextElementSibling ?? null;
      const extra = group.length - 1;

      const reorder = (y: number) => {
        const others = rows().filter((r) => !group.includes(r));
        let before: Element | null = null;
        for (const r of others) {
          if (!isChild(row) && isChild(r)) continue;
          const b = r.getBoundingClientRect();
          if (y < b.top + b.height / 2) {
            before = r;
            break;
          }
        }
        // A top-level link never lands inside another link's dropdown group.
        if (before && !isChild(row) && isChild(before)) {
          while (before && isChild(before)) before = before.nextElementSibling;
        }
        const last = group[group.length - 1];
        if (before === group[0] || (last && last.nextElementSibling === before && before !== null))
          return;
        if (!before && !last?.nextElementSibling) return;
        flip(() => {
          for (const r of group) body.insertBefore(r, before);
        }, group);
      };

      lift(e, group, {
        label: labelOf(row),
        more: extra ? ` + ${extra} in its dropdown` : "",
        over: ({ y, dx, ghost }) => {
          reorder(y);
          // Sideways: in or out of a dropdown (only a single link, not one with its own dropdown).
          if (levelOf(row) && group.length === 1 && rows()[0] !== row) {
            if (dx > 36 && !isChild(row)) setLevel(row, true);
            else if (dx < -36 && isChild(row)) setLevel(row, false);
            else if (Math.abs(dx) < 12 && isChild(row) !== wasChild) setLevel(row, wasChild);
          }
          ghost.classList.toggle("nested", isChild(row));
        },
        drop: (cancelled) => {
          if (cancelled) {
            for (const r of group) body.insertBefore(r, wasBefore);
            if (isChild(row) !== wasChild) setLevel(row, wasChild);
          }
          renumber();
          if (rows().indexOf(row) !== wasAt) choose();
          live.textContent = `${labelOf(row)} dropped at position ${rows().indexOf(row) + 1}.`;
        },
      });
    });
  }
  body.addEventListener("input", renumber);
  renumber();
};

export const setupMenus = (root: ParentNode) => {
  for (const table of root.querySelectorAll<HTMLTableElement>("fieldset.menu table")) setup(table);
};
