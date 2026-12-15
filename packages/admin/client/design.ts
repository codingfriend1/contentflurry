// Colors and fonts: the preview beside the form follows your changes as you make them, and the
// readability checks update with it. Picking a color also unticks "Theme's color" for it.
const channel = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((x) => x + x).join("") : h;
  const n = Number.parseInt(full, 16);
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
      if (typeof v === "string" && !["_csrf", "_id", "_version", "_then"].includes(k))
        query.append(k, v);
    frame.src = `/admin/design/preview?${query.toString()}`;
    for (const li of document.querySelectorAll<HTMLElement>(".contrast li[data-pair]")) {
      const [a, b] = (li.dataset.pair ?? "").split(",");
      const fa = form.querySelector<HTMLInputElement>(`input[type="color"][name="${a}"]`);
      const fb = form.querySelector<HTMLInputElement>(`input[type="color"][name="${b}"]`);
      if (!fa || !fb) continue;
      const r = ratio(fa.value, fb.value);
      const good = r >= 4.5;
      li.className = good ? "ok" : "low";
      const strong = li.querySelector("strong");
      const note = li.querySelector("span");
      if (strong) strong.textContent = `${r.toFixed(1)} to 1`;
      if (note)
        note.textContent = good
          ? "Easy to read."
          : "Too faint for many readers. Aim for at least 4.5 to 1.";
    }
  };
  form.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.type === "color") {
      const theme = form.querySelector<HTMLInputElement>(`input[name="${t.name}__theme"]`);
      if (theme) theme.checked = false;
    }
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
  });
  form.addEventListener("change", () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 100);
  });
};
