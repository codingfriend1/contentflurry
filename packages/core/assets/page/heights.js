// Gives each interactive part the height it asks for (D-127).
addEventListener("message", (e) => {
  const h = e.data?.cfHeight;
  if (typeof h !== "number" || h < 0) return;
  for (const f of document.querySelectorAll("iframe.cf-interactive"))
    if (f.contentWindow === e.source) f.height = Math.min(Math.ceil(h), 5000);
});
