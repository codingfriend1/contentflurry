// Category, tag and other "pick from a list" fields: the plain <select> stays in the form as the
// value (so saving, autosave and no-script editing work as before) and is hidden behind a box of
// chips you can remove, with a search field that filters the choices as you type.
// Keys: ↑ ↓ move, Enter picks, Backspace in an empty field removes the last chip, Esc closes.
let count = 0;

const enhance = (select: HTMLSelectElement) => {
  if (select.dataset.picker === "on") return;
  select.dataset.picker = "on";
  const many = select.multiple;
  const n = ++count;
  const label = document.querySelector<HTMLLabelElement>(`label[for="${select.id}"]`);
  const box = document.createElement("div");
  box.className = "picker";
  box.innerHTML = `<ul class="picker-chips" aria-label="Chosen"></ul><input type="text" class="picker-input" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="picker-list-${n}" autocomplete="off" /><ul class="picker-list" id="picker-list-${n}" role="listbox" hidden></ul>`;
  const chips = box.querySelector(".picker-chips") as HTMLUListElement;
  const input = box.querySelector("input") as HTMLInputElement;
  const list = box.querySelector(".picker-list") as HTMLUListElement;
  input.id = `${select.id}-search`;
  if (label) label.htmlFor = input.id;
  select.hidden = true;
  select.tabIndex = -1;
  select.after(box);
  let active = 0;
  let shown: HTMLOptionElement[] = [];

  const options = () => [...select.options].filter((o) => o.value);
  const changed = () => {
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const drawChips = () => {
    chips.replaceChildren(
      ...options()
        .filter((o) => o.selected)
        .map((o) => {
          const li = document.createElement("li");
          li.className = "picker-chip";
          const text = document.createElement("span");
          text.textContent = o.text;
          const remove = document.createElement("button");
          remove.type = "button";
          remove.setAttribute("aria-label", `Remove ${o.text}`);
          remove.textContent = "×";
          remove.addEventListener("click", () => {
            o.selected = false;
            if (!many) select.value = "";
            drawChips();
            changed();
            input.focus();
          });
          li.append(text, remove);
          return li;
        }),
    );
    const any = options().some((o) => o.selected);
    input.placeholder = many || !any ? (any ? "Add more…" : "Search to add…") : "Search to change…";
  };
  const drawList = () => {
    const q = input.value.trim().toLowerCase();
    shown = options()
      .filter((o) => !o.selected && o.text.toLowerCase().includes(q))
      .slice(0, 50);
    active = Math.min(active, Math.max(shown.length - 1, 0));
    list.replaceChildren(
      ...(shown.length
        ? shown.map((o, i) => {
            const li = document.createElement("li");
            li.id = `picker-${n}-${i}`;
            li.setAttribute("role", "option");
            li.setAttribute("aria-selected", String(i === active));
            li.textContent = o.text;
            li.addEventListener("mousedown", (e) => {
              e.preventDefault();
              pick(o);
            });
            return li;
          })
        : [
            Object.assign(document.createElement("li"), {
              className: "picker-empty",
              textContent: options().length
                ? "Nothing else matches."
                : "There's nothing to pick yet.",
            }),
          ]),
    );
    input.setAttribute("aria-activedescendant", shown.length ? `picker-${n}-${active}` : "");
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  const open = (yes: boolean) => {
    list.hidden = !yes;
    input.setAttribute("aria-expanded", String(yes));
    box.classList.toggle("open", yes);
    if (yes) drawList();
  };
  const pick = (o: HTMLOptionElement) => {
    if (!many) for (const other of options()) other.selected = false;
    // Moving it to the end keeps the chips, and the saved list, in the order you picked them.
    select.append(o);
    o.selected = true;
    input.value = "";
    drawChips();
    changed();
    if (many) drawList();
    else open(false);
  };

  input.addEventListener("focus", () => open(true));
  input.addEventListener("blur", () => open(false));
  input.addEventListener("input", () => {
    active = 0;
    open(true);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.hidden) return open(true);
      if (!shown.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
      drawList();
    } else if (e.key === "Enter") {
      // Never submit the form from here.
      e.preventDefault();
      const o = shown[active];
      if (!list.hidden && o) pick(o);
    } else if (e.key === "Escape" && !list.hidden) {
      e.preventDefault();
      e.stopPropagation();
      open(false);
    } else if (e.key === "Backspace" && !input.value) {
      const last = options()
        .filter((o) => o.selected)
        .pop();
      if (last) {
        last.selected = false;
        if (!many) select.value = "";
        drawChips();
        changed();
        drawList();
      }
    }
  });
  box.addEventListener("mousedown", (e) => {
    if (e.target === box || e.target === chips) {
      e.preventDefault();
      input.focus();
    }
  });
  drawChips();
};

export const setupPickers = (root: ParentNode = document) => {
  for (const select of root.querySelectorAll<HTMLSelectElement>("select[data-picker]"))
    enhance(select);
};
