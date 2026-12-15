// The command palette: Cmd+K (Ctrl+K) or the Search button in the sidebar. Type to jump to any
// screen, start something new, or open a post or page by its title. Arrow keys move, Enter opens.
interface Item {
  label: string;
  hint?: string;
  url: string;
  group: string;
}

let open = false;

const screens = (): Item[] =>
  [...document.querySelectorAll<HTMLAnchorElement>(".bar nav a")].map((a) => ({
    label: a.textContent?.trim() ?? "",
    url: a.href,
    group: "Go to",
  }));

const score = (label: string, q: string) => {
  const l = label.toLowerCase();
  if (!q) return 1;
  if (l.startsWith(q)) return 3;
  if (l.includes(q)) return 2;
  // Letters in order, like "nwp" for "New post".
  let i = 0;
  for (const ch of l) if (ch === q[i]) i++;
  return i === q.length ? 1 : 0;
};

export const openPalette = () => {
  if (open) return;
  open = true;
  const dialog = document.createElement("dialog");
  dialog.className = "palette";
  dialog.innerHTML = `<div class="palette-search"><svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-label="Search screens, actions and content" placeholder="Search screens, actions and content…" autocomplete="off" /><kbd>esc</kbd></div><ul id="palette-list" role="listbox"></ul><p class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span></p>`;
  document.body.append(dialog);
  const input = dialog.querySelector("input") as HTMLInputElement;
  const list = dialog.querySelector("ul") as HTMLUListElement;
  let items: Item[] = [];
  let remote: Item[] = [];
  let actions: Item[] = [];
  let active = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request = 0;

  const close = () => {
    dialog.close();
    dialog.remove();
    open = false;
  };
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const local = [...screens(), ...actions]
      .map((item) => ({ item, s: score(item.label, q) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.item);
    items = [...local.slice(0, q ? 6 : 12), ...remote];
    active = Math.min(active, Math.max(items.length - 1, 0));
    list.replaceChildren();
    let group = "";
    items.forEach((item, i) => {
      if (item.group !== group) {
        group = item.group;
        const head = Object.assign(document.createElement("li"), {
          className: "palette-group",
          textContent: group,
        });
        head.setAttribute("role", "presentation");
        list.append(head);
      }
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.id = `palette-${i}`;
      li.setAttribute("aria-selected", String(i === active));
      li.append(Object.assign(document.createElement("span"), { textContent: item.label }));
      if (item.hint)
        li.append(Object.assign(document.createElement("small"), { textContent: item.hint }));
      li.addEventListener("mousemove", () => {
        if (active === i) return;
        active = i;
        for (const o of list.querySelectorAll("[role=option]"))
          o.setAttribute("aria-selected", String(o.id === `palette-${i}`));
      });
      li.addEventListener("click", () => go(item));
      list.append(li);
    });
    if (!items.length)
      list.append(
        Object.assign(document.createElement("li"), {
          className: "palette-empty",
          textContent: "Nothing matches.",
        }),
      );
    input.setAttribute("aria-activedescendant", items.length ? `palette-${active}` : "");
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  const fetchRemote = async () => {
    const id = ++request;
    try {
      const res = await fetch(`/admin/find.json?q=${encodeURIComponent(input.value.trim())}`);
      if (!res.ok || id !== request) return;
      const data = (await res.json()) as { actions: Item[]; docs: Item[] };
      actions = data.actions;
      remote = data.docs;
      render();
    } catch {
      // Offline or signed out: screens still work.
    }
  };
  const go = (item: Item | undefined) => {
    if (!item) return;
    close();
    location.href = item.url;
  };

  input.addEventListener("input", () => {
    active = 0;
    render();
    clearTimeout(timer);
    timer = setTimeout(() => void fetchRemote(), 120);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(items[active]);
    }
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    open = false;
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) close();
  });
  dialog.showModal();
  render();
  void fetchRemote();
};

export const setupPalette = () => {
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openPalette();
    }
  });
  for (const button of document.querySelectorAll<HTMLElement>("[data-palette]")) {
    button.hidden = false;
    button.addEventListener("click", (e) => {
      e.preventDefault();
      openPalette();
    });
  }
};
