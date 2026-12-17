// Drag and drop for the menu editor. Without this script the Order numbers keep working; with it,
// each row gets a handle. Dragging shows a lifted card that follows the pointer while the other
// links slide out of the way; drag right to put a link in the dropdown of the one above, left to
// take it out. The keyboard does the same with the arrow keys. The numbers and "Where" choices
// are rewritten to match, so the server sees the same form either way. A top-level link moves
// together with the dropdown links under it. The posts of a category are put in order the same way,
// without dropdowns.

const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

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

  // Moves rows and animates every row that shifted, from where it was to where it is now.
  const flip = (change: () => void, except: HTMLTableRowElement[] = []) => {
    const before = new Map(rows().map((r) => [r, r.getBoundingClientRect().top]));
    change();
    if (reduceMotion()) return;
    for (const r of rows()) {
      if (except.includes(r)) continue;
      const dy = (before.get(r) ?? 0) - r.getBoundingClientRect().top;
      if (!dy) continue;
      r.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }], {
        duration: 180,
        easing: "cubic-bezier(.2,.8,.2,1)",
      });
    }
  };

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
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "drag-handle";
    handle.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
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
      e.preventDefault();
      const group = block(row);
      const startX = e.clientX;
      const box = row.getBoundingClientRect();
      const offsetY = e.clientY - box.top;
      const wasChild = isChild(row);
      const wasAt = rows().indexOf(row);

      const ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      ghost.style.width = `${Math.min(box.width, 560)}px`;
      ghost.style.left = `${box.left}px`;
      ghost.style.top = `${box.top}px`;
      const extra = group.length - 1;
      ghost.textContent = labelOf(row);
      if (extra)
        ghost.append(
          Object.assign(document.createElement("small"), {
            textContent: ` + ${extra} in its dropdown`,
          }),
        );
      document.body.append(ghost);
      for (const r of group) r.classList.add("dragging");
      document.body.classList.add("is-dragging");

      let lastY = e.clientY;
      let scroller = 0;
      const autoscroll = () => {
        const edge = 70;
        const speed =
          lastY < edge
            ? -(edge - lastY) / 4
            : lastY > innerHeight - edge
              ? (lastY - (innerHeight - edge)) / 4
              : 0;
        if (speed) {
          scrollBy(0, speed);
          reorder(lastY);
        }
        scroller = requestAnimationFrame(autoscroll);
      };
      scroller = requestAnimationFrame(autoscroll);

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

      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        lastY = ev.clientY;
        const dx = ev.clientX - startX;
        ghost.style.transform = `translate(${Math.max(-40, Math.min(dx, 60))}px, ${ev.clientY - offsetY - box.top}px) rotate(.6deg)`;
        reorder(ev.clientY);
        // Sideways: in or out of a dropdown (only a single link, not one with its own dropdown).
        if (levelOf(row) && group.length === 1 && rows()[0] !== row) {
          if (dx > 36 && !isChild(row)) setLevel(row, true);
          else if (dx < -36 && isChild(row)) setLevel(row, false);
          else if (Math.abs(dx) < 12 && isChild(row) !== wasChild) setLevel(row, wasChild);
        }
        ghost.classList.toggle("nested", isChild(row));
      };
      const done = () => {
        cancelAnimationFrame(scroller);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", done);
        window.removeEventListener("pointercancel", done);
        const target = row.getBoundingClientRect();
        const finish = () => {
          ghost.remove();
          for (const r of group) r.classList.remove("dragging");
          document.body.classList.remove("is-dragging");
          renumber();
          if (rows().indexOf(row) !== wasAt) choose();
          live.textContent = `${labelOf(row)} dropped at position ${rows().indexOf(row) + 1}.`;
        };
        if (reduceMotion()) return finish();
        ghost
          .animate(
            [
              { transform: ghost.style.transform },
              { transform: `translate(${target.left - box.left}px, ${target.top - box.top}px)` },
            ],
            { duration: 160, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" },
          )
          .finished.then(finish, finish);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", done);
      window.addEventListener("pointercancel", done);
    });
  }
  body.addEventListener("input", renumber);
  renumber();
};

export const setupMenus = (root: ParentNode) => {
  for (const table of root.querySelectorAll<HTMLTableElement>("fieldset.menu table")) setup(table);
};
