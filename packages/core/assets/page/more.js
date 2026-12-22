// "Show more" puts the next items in the page (D-175).
addEventListener("click", async (e) => {
  const link = e.target.closest?.("a[data-more]");
  const name = link?.dataset.more;
  const list = name && document.getElementById(name);
  if (!list || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    return;
  e.preventDefault();
  if (link.ariaBusy === "true") return;
  link.ariaBusy = "true";
  try {
    const r = await fetch(link.href);
    const page = new DOMParser().parseFromString(await r.text(), "text/html");
    const items = [...page.getElementById(name).children].slice(list.children.length);
    if (!r.ok || !items.length) throw new Error("Nothing more");
    list.append(...items);
    const next = page.querySelector(`a[data-more="${name}"]`);
    if (next) link.replaceWith(next);
    else link.remove();
    items[0].tabIndex = -1;
    items[0].focus({ preventScroll: true });
  } catch {
    location.href = link.href;
  }
});
