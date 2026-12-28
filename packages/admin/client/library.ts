// The Media page: details open beside the wall instead of on another page, and files can be
// dropped or pasted anywhere. Without this script each picture is a link to its own page and the
// upload button is a plain form. Phones keep the links, since there's no room for two columns.
import { setupCopy } from "./access.ts";
import { ask } from "./confirm.ts";
import { setupFocus } from "./focus.ts";
import { refresh } from "./instant.ts";
import { toast } from "./toast.ts";
import { type LibraryImage, takeDrops, uploadAll } from "./upload.ts";

const arrows = {
  previous: '<path d="m15 6-6 6 6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};
const iconButton = (name: keyof typeof arrows, label: string, run: () => void) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon-button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${arrows[name]}</svg>`;
  button.addEventListener("click", run);
  return button;
};
const count = (n: number) => (n === 1 ? "1 file" : `${n} files`);

export const setupLibrary = () => {
  const library = document.querySelector<HTMLElement>("[data-library]");
  const panel = library?.querySelector<HTMLElement>("[data-panel]");
  if (!library || !panel) return;
  const roomy = matchMedia("(min-width: 62rem)");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const tiles = () => [...library.querySelectorAll<HTMLAnchorElement>("a.tile")];
  let open = "";
  let asked = 0;

  const mark = () => {
    const list = tiles();
    for (const t of list) {
      const on = t.getAttribute("href") === open;
      t.classList.toggle("on", on);
      if (on) t.setAttribute("aria-current", "true");
      else t.removeAttribute("aria-current");
    }
    const at = list.findIndex((t) => t.getAttribute("href") === open);
    const [back, forward] = panel.querySelectorAll<HTMLButtonElement>(".panel-bar .icon-button");
    if (back) back.disabled = at <= 0;
    if (forward) forward.disabled = at < 0 || at === list.length - 1;
    return { list, at };
  };

  const form = () => panel.querySelector<HTMLFormElement>("[data-image-form]");
  const changed = (f: HTMLFormElement) =>
    [...f.elements].some((e) =>
      e instanceof HTMLSelectElement
        ? [...e.options].some((o) => o.selected !== o.defaultSelected)
        : (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) &&
          e.value !== e.defaultValue,
    );

  /** Save what's in the panel. Says why, and keeps the words, when it can't. */
  const save = (f: HTMLFormElement) => {
    saving = send(f);
    return saving;
  };
  let saving: Promise<boolean> | undefined;
  const send = async (f: HTMLFormElement) => {
    const sorting = [
      ...f.querySelectorAll<HTMLInputElement>('input[name="folder"], input[name="tags"]'),
    ].some((input) => input.value !== input.defaultValue);
    // What's being sent, since more can be typed before the answer arrives.
    const sent = new Map(
      [...f.elements].map((e) => [e, (e as HTMLInputElement | HTMLSelectElement).value]),
    );
    try {
      const res = await fetch(f.action, {
        method: "POST",
        body: new URLSearchParams([...new FormData(f)].map(([k, v]) => [k, String(v)])),
        headers: { Accept: "application/json" },
      });
      const answer = (await res.json()) as LibraryImage & { detail?: string; title?: string };
      if (!res.ok) throw new Error(answer.detail ?? answer.title);
      for (const e of f.elements) {
        if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement)
          e.defaultValue = sent.get(e) ?? e.value;
        if (e instanceof HTMLSelectElement)
          for (const o of e.options) o.defaultSelected = o.value === sent.get(e);
      }
      if (sorting) void refresh();
      const tile = tiles().find((t) => t.pathname === new URL(f.action).pathname);
      const name = tile?.querySelector(".tile-name, .sheet strong");
      if (name) name.textContent = answer.alt.trim() || answer.filename;
      if (answer.alt) tile?.querySelector(".tile-flag")?.remove();
      toast("Saved");
      return true;
    } catch (err) {
      const why =
        err instanceof SyntaxError || err instanceof TypeError ? "" : (err as Error).message;
      toast(
        why || "It wasn't saved. Check your connection, or reload to see if you're signed out.",
        "error",
      );
      return false;
    }
  };
  /** Changes are never dropped without asking. */
  const leave = async () => {
    // A save that's on its way isn't something to ask about.
    await saving;
    const f = form();
    if (!f || !changed(f)) return true;
    const answer = await ask("Save your changes to this file?", "Save", false, "Don't save");
    return answer === "other" || (answer && save(f));
  };

  const step = (by: number) => {
    const { list, at } = mark();
    const to = list[at + by];
    if (to) void show(to);
  };
  const close = async () => {
    if (!(await leave())) return;
    const from = tiles().find((t) => t.getAttribute("href") === open);
    open = "";
    asked++;
    panel.hidden = true;
    panel.replaceChildren();
    library.classList.remove("with-details");
    mark();
    from?.focus();
  };

  const show = async (tile: HTMLAnchorElement, describe = false) => {
    const address = tile.getAttribute("href") ?? "";
    if (address === open) return;
    if (!(await leave())) return;
    const mine = ++asked;
    const res = await fetch(address, { headers: { Accept: "text/html" } }).catch(() => null);
    const doc = new DOMParser().parseFromString((await res?.text()) ?? "", "text/html");
    const details = doc.querySelector("[data-details]");
    if (mine !== asked) return;
    if (!res?.ok || !details) {
      location.href = address;
      return;
    }
    const first = panel.hidden;
    const put = () => {
      open = address;
      const bar = Object.assign(document.createElement("div"), { className: "panel-bar" });
      bar.append(
        iconButton("previous", "Previous", () => step(-1)),
        iconButton("next", "Next", () => step(1)),
        iconButton("close", "Close details", () => void close()),
      );
      // The page already has its own main heading.
      const heading = details.querySelector("h1");
      if (heading) {
        const smaller = document.createElement("h2");
        smaller.className = "panel-title";
        smaller.textContent = heading.textContent;
        heading.replaceWith(smaller);
      }
      panel.replaceChildren(bar, details);
      panel.hidden = false;
      panel.scrollTop = 0;
      library.classList.add("with-details");
      setupCopy(panel);
      setupFocus(panel);
      const { list, at } = mark();
      const more = panel.querySelector<HTMLButtonElement>("[data-save-next]");
      if (more) more.hidden = at === list.length - 1;
      tiles()[at]?.scrollIntoView({ block: "nearest" });
    };
    const picture = tile.querySelector("img");
    if (first && picture && !calm.matches && document.startViewTransition) {
      // The picture itself moves from the wall into the panel.
      picture.style.setProperty("view-transition-name", "picked");
      const moving = document.startViewTransition(() => {
        picture.style.removeProperty("view-transition-name");
        put();
        panel
          .querySelector<HTMLElement>(".image-stage img")
          ?.style.setProperty("view-transition-name", "picked");
      });
      await moving.updateCallbackDone;
      void moving.finished.then(() =>
        panel
          .querySelector<HTMLElement>(".image-stage img")
          ?.style.removeProperty("view-transition-name"),
      );
    } else put();
    if (describe) panel.querySelector<HTMLElement>("#alt")?.focus();
    else panel.focus({ preventScroll: true });
  };

  library.addEventListener("click", (e) => {
    const tile = (e.target as Element).closest<HTMLAnchorElement>("a.tile");
    if (!tile || !roomy.matches || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    void show(tile);
  });
  panel.addEventListener("submit", async (e) => {
    const f = e.target as HTMLFormElement;
    const next = ((e as SubmitEvent).submitter as HTMLElement | null)?.dataset.saveNext;
    e.preventDefault();
    if (!(await save(f)) || next === undefined) return;
    const { list, at } = mark();
    const to = list[at + 1];
    if (to) void show(to, true);
  });
  library.addEventListener("keydown", (e) => {
    if (!open || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      void close();
      return;
    }
    // In a box you type in, the arrows move the cursor.
    if ((e.target as Element).closest("input, textarea, select")) return;
    if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
    else return;
    e.preventDefault();
  });
  window.addEventListener("beforeunload", (e) => {
    const f = form();
    if (f && changed(f)) e.preventDefault();
  });
  document.addEventListener("cf:results", mark);

  // Choosing several: how many, none again, and everything between two with Shift.
  const picks = () => [...library.querySelectorAll<HTMLInputElement>('.wall input[name="ids"]')];
  const counted = () => {
    const n = picks().filter((b) => b.checked).length;
    const words = library.querySelector("[data-picked]");
    if (words) words.textContent = `${count(n)} chosen`;
    const none = library.querySelector<HTMLElement>("[data-pick-none]");
    if (none) none.hidden = false;
  };
  let last: HTMLInputElement | undefined;
  library.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (target.closest("[data-pick-none]")) {
      for (const box of picks()) box.checked = false;
      picks()[0]?.focus();
      counted();
    }
    if (!(target instanceof HTMLInputElement) || target.name !== "ids") return;
    const list = picks();
    const [from, to] = [last ? list.indexOf(last) : -1, list.indexOf(target)];
    if (e.shiftKey && from >= 0)
      for (const box of list.slice(Math.min(from, to), Math.max(from, to) + 1))
        box.checked = target.checked;
    last = target;
    counted();
  });
  document.addEventListener("cf:results", counted);
  window.addEventListener("pageshow", counted);

  // How big the pictures are is a taste, kept in this browser.
  const sizes = library.querySelector<HTMLElement>("[data-tile-size]");
  if (sizes) {
    const key = "cf-image-size";
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(key);
    } catch {}
    const chosen =
      sizes.querySelector<HTMLInputElement>(`input[value="${CSS.escape(saved ?? "medium")}"]`) ??
      sizes.querySelector<HTMLInputElement>("input:checked");
    if (chosen) chosen.checked = true;
    library.dataset.size = chosen?.value ?? "medium";
    sizes.hidden = false;
    sizes.addEventListener("change", (e) => {
      const { value } = e.target as HTMLInputElement;
      library.dataset.size = value;
      try {
        localStorage.setItem(key, value);
      } catch {}
    });
  }

  const upload = document.querySelector<HTMLFormElement>("[data-upload]");
  const list = library.querySelector<HTMLElement>("[data-uploads]");
  const picker = upload?.querySelector<HTMLInputElement>('input[type="file"]');
  if (!upload || !list || !picker) return;
  const token = upload.querySelector<HTMLInputElement>('input[name="_csrf"]')?.value ?? "";
  const take = async (files: File[]) => {
    // What's added while you look at a folder goes in it.
    const folder = new URL(location.href).searchParams.get("folder") ?? "";
    const added = await uploadAll(files, token, list, folder);
    if (!added.length) return;
    await refresh();
    const fresh = added.filter((a) => !a.already);
    const again = added.length - fresh.length;
    toast(
      [
        fresh.length ? `${count(fresh.length)} added` : "",
        again ? `${count(again)} ${again === 1 ? "was" : "were"} already here` : "",
      ]
        .filter(Boolean)
        .join(". "),
    );
    // New ones have no description yet, so start on the first one on the wall, and "Save and next"
    // goes through the rest. Not when you're in the middle of another.
    const ids = new Set((fresh.length ? fresh : added).map((a) => `/admin/media/${a.id}`));
    const f = form();
    const tile = tiles().find((t) => ids.has(t.getAttribute("href") ?? ""));
    if (tile && roomy.matches && !(f && changed(f))) void show(tile, true);
  };
  upload.classList.add("instant");
  picker.addEventListener("change", () => {
    const files = [...(picker.files ?? [])];
    picker.value = "";
    if (files.length) void take(files);
  });
  takeDrops(document.body, library, (files) => void take(files));
};
