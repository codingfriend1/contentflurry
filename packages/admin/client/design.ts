// Theme settings: the preview beside the form follows every change, and a color's readability
// check updates as you pick it.
const channel = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
};
const ratio = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

export const setupDesign = () => {
  const form = document.querySelector<HTMLFormElement>("form[data-live-preview]");
  const frame = document.querySelector<HTMLIFrameElement>('iframe[name="design-preview"]');
  if (!form || !frame) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    const query = new URLSearchParams();
    for (const [k, v] of new FormData(form))
      if (typeof v === "string" && k.startsWith("opt_")) query.append(k, v);
    frame.src = `/admin/design/preview?${query.toString()}`;
    for (const note of form.querySelectorAll<HTMLElement>("[data-contrast]")) {
      const [a, b] = (note.dataset.contrast ?? "").split(",");
      const fa = form.querySelector<HTMLInputElement>(`input[type="color"][name="opt_${a}"]`);
      const fb = form.querySelector<HTMLInputElement>(`input[type="color"][name="opt_${b}"]`);
      if (!fa || !fb) continue;
      const r = ratio(fa.value, fb.value);
      note.classList.toggle("ok", r >= 4.5);
      note.classList.toggle("low", r < 4.5);
      const strong = note.querySelector("strong");
      const text = note.querySelector("span");
      if (strong) strong.textContent = `${r.toFixed(1)} to 1`;
      if (text)
        text.textContent =
          r >= 4.5 ? "Easy to read." : "Too faint for many readers. Aim for at least 4.5 to 1.";
    }
  };
  const soon = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(refresh, ms);
  };
  form.addEventListener("input", () => soon(250));
  form.addEventListener("change", () => soon(80));
};
