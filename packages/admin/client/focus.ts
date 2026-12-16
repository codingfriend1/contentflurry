// Choosing which part of a picture stays in view: click it, and see how it looks cropped. The two
// sliders hold the choice, so the keyboard works too, and so does the page without this script.
export const setupFocus = (root: ParentNode) => {
  const box = root.querySelector<HTMLElement>("[data-focus]:not([data-ready])");
  const pad = box?.querySelector<HTMLElement>("[data-focus-pad]");
  const dot = pad?.querySelector<HTMLElement>(".focus-dot");
  const [x, y] = box?.querySelectorAll<HTMLInputElement>('input[type="range"]') ?? [];
  if (!box || !pad || !dot || !x || !y) return;
  box.dataset.ready = "";
  for (const part of box.querySelectorAll<HTMLElement>("[hidden]")) part.hidden = false;
  const show = () => {
    dot.style.setProperty("left", `${x.value}%`);
    dot.style.setProperty("top", `${y.value}%`);
    for (const img of box.querySelectorAll<HTMLElement>("[data-focus-crops] img"))
      img.style.setProperty("object-position", `${x.value}% ${y.value}%`);
  };
  pad.addEventListener("click", (e) => {
    const at = pad.getBoundingClientRect();
    x.value = String(((e.clientX - at.left) / at.width) * 100);
    y.value = String(((e.clientY - at.top) / at.height) * 100);
    show();
  });
  box.addEventListener("input", show);
  // "Start over" in a browser puts the sliders back without telling them.
  x.form?.addEventListener("reset", () => setTimeout(show));
  show();
};
