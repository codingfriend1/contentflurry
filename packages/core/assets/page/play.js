// A video's player loads only when someone presses play (D-201).
addEventListener("click", (e) => {
  // The same as `videoPlayers` in @contentflurry/schema, which a test checks.
  const players = ["https://www.youtube-nocookie.com", "https://player.vimeo.com"];
  const link = e.target.closest?.("a[data-play]");
  const to = link?.dataset.play || "";
  if (!link || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    return;
  if (!players.some((at) => to.startsWith(`${at}/`))) return;
  e.preventDefault();
  const frame = document.createElement("iframe");
  frame.src = to;
  frame.title = link.dataset.title || link.textContent.trim();
  frame.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
  frame.allowFullscreen = true;
  frame.referrerPolicy = "strict-origin-when-cross-origin";
  link.replaceWith(frame);
  frame.focus();
});
