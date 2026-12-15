// Instant search and filters. A GET form marked data-instant updates its results as you type or
// pick, with no Apply button: the script fetches the same page the form would load and swaps in
// its [data-results] part, so the server stays the one source of truth. Chip and "Load more" links
// inside the results swap the same way. Without the script, the Apply button does the job.
let controller: AbortController | undefined;

const swap = async (url: URL, push: boolean) => {
  const current = document.querySelector("[data-results]");
  if (!current) {
    location.href = url.href;
    return;
  }
  controller?.abort();
  controller = new AbortController();
  current.setAttribute("aria-busy", "true");
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: "text/html" } });
    if (!res.ok || res.redirected) {
      location.href = url.href;
      return;
    }
    const doc = new DOMParser().parseFromString(await res.text(), "text/html");
    const next = doc.querySelector("[data-results]");
    if (!next) {
      location.href = url.href;
      return;
    }
    // Items already ticked stay ticked when they're still in the list, such as after "Load more".
    const picked = new Set(
      [...current.querySelectorAll<HTMLInputElement>('input[name="ids"]:checked')].map(
        (b) => b.value,
      ),
    );
    for (const box of next.querySelectorAll<HTMLInputElement>('input[name="ids"]'))
      box.checked = picked.has(box.value);
    current.replaceWith(next);
    // Keep the form's hidden fields (like the chosen status) in step with the new page.
    for (const form of document.querySelectorAll<HTMLFormElement>("form[data-instant]")) {
      const fresh =
        doc.querySelector<HTMLFormElement>(
          `form[data-instant][action="${form.getAttribute("action") ?? ""}"]`,
        ) ?? doc.querySelector<HTMLFormElement>("form[data-instant]");
      for (const input of form.querySelectorAll<HTMLInputElement>('input[type="hidden"]')) {
        const match = fresh?.querySelector<HTMLInputElement>(
          `input[type="hidden"][name="${input.name}"]`,
        );
        if (match) input.value = match.value;
      }
      // Going back, or clearing, changes the menus too.
      for (const select of form.querySelectorAll("select")) {
        const match = fresh?.querySelector<HTMLSelectElement>(`select[name="${select.name}"]`);
        if (match) select.value = match.value;
      }
      const clear = form.querySelector(".clear");
      const freshClear = fresh?.querySelector(".clear");
      if (clear && !freshClear) clear.remove();
      else if (!clear && freshClear) form.append(freshClear.cloneNode(true));
    }
    const lede = document.querySelector(".lede");
    const freshLede = doc.querySelector(".lede");
    if (lede && freshLede) lede.textContent = freshLede.textContent;
    if (push) history.pushState({ instant: true }, "", url);
    else history.replaceState({ instant: true }, "", url);
    document.dispatchEvent(new CustomEvent("cf:results"));
  } catch (err) {
    if ((err as Error).name !== "AbortError") location.href = url.href;
  }
};

/** Show what changed on the server, where you are. */
export const refresh = () => swap(new URL(location.href), false);

const urlOf = (form: HTMLFormElement) => {
  const url = new URL(form.action || location.href, location.href);
  url.search = "";
  for (const [key, value] of new FormData(form)) {
    if (typeof value === "string" && value !== "") url.searchParams.append(key, value);
  }
  return url;
};

export const setupInstant = () => {
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-instant]")) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void swap(urlOf(form), false), delay);
    };
    form.addEventListener("input", (e) => {
      const target = e.target as HTMLInputElement;
      run(target.type === "search" || target.type === "text" ? 180 : 0);
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      run(0);
    });
    form.addEventListener("click", (e) => {
      const clear = (e.target as Element).closest<HTMLAnchorElement>("a.clear");
      if (!clear) return;
      e.preventDefault();
      form.reset();
      for (const input of form.querySelectorAll<HTMLInputElement>(
        'input[type="search"], input[type="hidden"]',
      ))
        input.value = "";
      void swap(new URL(clear.href), true);
    });
  }
  document.addEventListener("click", (e) => {
    const link = (e.target as Element).closest<HTMLAnchorElement>("[data-results] a[data-swap]");
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    void swap(new URL(link.href), true);
  });
  window.addEventListener("popstate", () => {
    if (document.querySelector("[data-results]")) void swap(new URL(location.href), false);
  });
};
