// Choosing a picture or a PDF without leaving the page you're writing: the same wall as Content →
// Media, in a window, with search and uploading. Opened by the editor's Image and PDF buttons (through
// the `cf:choose-file` event, since the editor is its own script) and by image fields.
import { type LibraryImage, takeDrops, uploadAll } from "./upload.ts";

interface ChooseFile {
  accept?: string[] | undefined;
  done: (file: LibraryImage) => void;
}

const fits = (mime: string, accept?: string[]) =>
  !accept?.length ||
  accept.some((a) => a === mime || (a.endsWith("/*") && mime.startsWith(a.slice(0, -1))));

const pdfType = "application/pdf";
const imageTypes = "image/png,image/jpeg,image/gif,image/webp,image/avif";
const isPdf = (accept?: string[]) => Boolean(accept?.includes(pdfType));

const choose = ({ accept, done }: ChooseFile) => {
  const pdf = isPdf(accept);
  const [one, several] = pdf ? ["a PDF", "PDFs"] : ["an image", "images"];
  const dialog = document.createElement("dialog");
  dialog.className = "chooser";
  dialog.setAttribute("aria-label", `Choose ${one}`);
  dialog.innerHTML = `<div class="chooser-head"><strong>Choose ${one}</strong>
      <label class="search"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><span class="visually-hidden">Search ${several}</span><input type="search" placeholder="Search your ${several}" /></label>
      <label class="button upload-pick" hidden><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Add ${several}</span><input type="file" accept="${pdf ? pdfType : imageTypes}" multiple /></label>
      <button type="button" class="icon-button" aria-label="Close"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div>
    <ul class="uploads" hidden></ul><div class="chooser-body" tabindex="-1"></div>`;
  const get = <T extends Element>(selector: string) => dialog.querySelector(selector) as T;
  const body = get<HTMLElement>(".chooser-body");
  const search = get<HTMLInputElement>('input[type="search"]');
  const add = get<HTMLElement>(".upload-pick");
  const file = get<HTMLInputElement>('input[type="file"]');
  const list = get<HTMLElement>(".uploads");
  let token = "";
  let loaded: Promise<void> | undefined;
  let controller: AbortController | undefined;

  const load = async (address: string) => {
    controller?.abort();
    const mine = new AbortController();
    controller = mine;
    body.setAttribute("aria-busy", "true");
    try {
      const res = await fetch(address, { signal: mine.signal, headers: { Accept: "text/html" } });
      const doc = new DOMParser().parseFromString(await res.text(), "text/html");
      const results = doc.querySelector("[data-results]");
      if (!res.ok || !results) throw new Error("refused");
      token = doc.querySelector<HTMLInputElement>('[data-upload] input[name="_csrf"]')?.value ?? "";
      add.hidden = !token;
      for (const tile of results.querySelectorAll<HTMLAnchorElement>("a.tile")) {
        const { mime } = JSON.parse(tile.dataset.image ?? "{}") as LibraryImage;
        if (!fits(mime, accept)) tile.closest("li")?.remove();
      }
      // Here a click chooses one, so there's nothing to do with several.
      for (const part of results.querySelectorAll(".tile-pick, .pick-bar, .folder-name"))
        part.remove();
      for (const month of results.querySelectorAll(".month"))
        if (!month.querySelector("li")) month.remove();
      body.replaceChildren(...results.childNodes);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      body.textContent =
        "Your media couldn't be opened. Check your connection, or reload the page to see if you're signed out.";
    }
    body.removeAttribute("aria-busy");
  };
  const found = () =>
    load(
      `/admin/media?${new URLSearchParams({ kind: pdf ? "pdf" : "image", ...(search.value.trim() ? { q: search.value.trim() } : {}) })}`,
    );
  const pick = (image: LibraryImage) => {
    dialog.close();
    done(image);
  };
  const take = async (files: File[]) => {
    // A file dropped the moment the window opens waits for it to load.
    await loaded;
    if (!token) {
      // Said in the window, since a toast would be behind it.
      const why = document.createElement("li");
      why.className = "uploading failed";
      why.setAttribute("role", "alert");
      why.textContent = "It wasn't added. Your role can't add files, or your media didn't load.";
      list.replaceChildren(why);
      list.hidden = false;
      return;
    }
    const added = (await uploadAll(files, token, list)).filter((a) => fits(a.mime, accept));
    const [only] = added;
    if (!dialog.open || !only) return;
    // One picture added here is the one you wanted.
    if (added.length === 1 && files.length === 1) pick(only);
    else await found();
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => void found(), 180);
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
  });
  file.addEventListener("change", () => {
    const files = [...(file.files ?? [])];
    file.value = "";
    if (files.length) void take(files);
  });
  get<HTMLButtonElement>(".chooser-head .icon-button").addEventListener("click", () =>
    dialog.close(),
  );
  dialog.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (target === dialog) return dialog.close();
    const link = target.closest("a");
    if (!link || !body.contains(link)) return;
    e.preventDefault();
    if (link.dataset.image) pick(JSON.parse(link.dataset.image) as LibraryImage);
    else void load(link.getAttribute("href") ?? "/admin/media");
  });
  takeDrops(dialog, dialog, (files) => void take(files));
  dialog.addEventListener("close", () => {
    controller?.abort();
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  search.focus();
  loaded = found();
};

/** An image or PDF field: a button that opens the chooser, in place of the list of recent pictures. */
const enhance = (field: HTMLElement) => {
  const details = field.querySelector<HTMLDetailsElement>("details.media-choose");
  const current = field.querySelector<HTMLElement>(".media-current");
  const name = field.dataset.name;
  if (!details || !current || !name) return;
  const accept = field.dataset.accept?.split(",").filter(Boolean);
  const pdf = isPdf(accept);
  const what = pdf ? "PDF" : "image";
  const value = document.createElement("input");
  value.type = "hidden";
  value.name = name;
  value.value =
    field.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.value ??
    field.querySelector<HTMLInputElement>('input[type="hidden"]')?.value ??
    "";
  for (const old of field.querySelectorAll('input[type="hidden"]')) old.remove();
  const row = Object.assign(document.createElement("div"), { className: "media-do" });
  const button = (text: string, run: () => void) => {
    const b = Object.assign(document.createElement("button"), {
      type: "button",
      className: "small",
      textContent: text,
    });
    b.addEventListener("click", run);
    return b;
  };
  const changed = () => {
    value.dispatchEvent(new Event("input", { bubbles: true }));
    value.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const put = (image: LibraryImage | null) => {
    value.value = image?.id ?? "";
    if (image) {
      const words = document.createElement("div");
      const link = Object.assign(document.createElement("a"), {
        href: `/admin/media/${image.id}`,
        textContent: "Edit its details",
      });
      words.append(
        Object.assign(document.createElement("strong"), { textContent: image.filename }),
        Object.assign(document.createElement("span"), {
          className: "muted",
          textContent: image.alt || "No description yet",
        }),
        link,
      );
      current.replaceChildren(
        ...(pdf ? [] : [Object.assign(document.createElement("img"), { src: image.url, alt: "" })]),
        words,
      );
    } else {
      current.replaceChildren(
        Object.assign(document.createElement("p"), {
          className: "muted",
          textContent: `No ${what} chosen.`,
        }),
      );
    }
    pickButton.textContent = `${image ? "Change" : "Choose"} ${what}`;
    remove.hidden = !image || "required" in field.dataset;
    changed();
  };
  const pickButton = button(`${value.value ? "Change" : "Choose"} ${what}`, () =>
    choose({ accept, done: put }),
  );
  const remove = button("Remove", () => {
    put(null);
    pickButton.focus();
  });
  remove.classList.add("quiet");
  remove.hidden = !value.value || "required" in field.dataset;
  row.append(pickButton, remove);
  details.replaceWith(row);
  field.append(value);
};

export const setupChooser = () => {
  for (const field of document.querySelectorAll<HTMLElement>(".media-field")) enhance(field);
  document.addEventListener("cf:choose-file", (e) => choose((e as CustomEvent<ChooseFile>).detail));
};
