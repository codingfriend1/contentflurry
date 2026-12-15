// Styles: the preview beside the form shows the style you pick as soon as you pick it.
export const setupDesign = () => {
  const form = document.querySelector<HTMLFormElement>("form[data-live-preview]");
  const frame = document.querySelector<HTMLIFrameElement>('iframe[name="design-preview"]');
  if (!form || !frame) return;
  form.addEventListener("change", () => {
    const query = new URLSearchParams();
    for (const [k, v] of new FormData(form))
      if (typeof v === "string" && !["_csrf", "_id", "_version", "_then"].includes(k))
        query.append(k, v);
    frame.src = `/admin/design/preview?${query.toString()}`;
  });
};
