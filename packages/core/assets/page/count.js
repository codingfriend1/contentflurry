// How long someone was really there and how far they read, told to the site when they leave (D-176).
(() => {
  // The same as `viewAfterSeconds` in the core, which a test checks.
  const after = 30;
  const asks = navigator;
  if (asks.globalPrivacyControl || asks.doNotTrack === "1") return;
  const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(15))))
    .replace(/[+]/g, "-")
    .replace(/[/]/g, "_");
  let seconds = 0;
  let depth = 0;
  let last = Date.now();
  let told = "";
  let text;
  const tell = () => {
    if (seconds < after) return;
    const says = JSON.stringify({
      id,
      path: location.pathname,
      seconds,
      depth,
      referrer: document.referrer,
      search: location.search,
      touch: asks.maxTouchPoints > 1,
      robot: !!asks.webdriver,
    });
    if (says !== told && asks.sendBeacon("/_read", says)) told = says;
  };
  for (const e of ["scroll", "pointermove", "pointerdown", "keydown", "touchmove"])
    addEventListener(
      e,
      () => {
        last = Date.now();
      },
      { passive: true },
    );
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") tell();
    else last = Date.now();
  });
  setInterval(() => {
    if (document.visibilityState === "hidden" || Date.now() - last > 45e3) return;
    // The longest text on the page, and not the comments or other articles under it.
    text ??=
      [...document.querySelectorAll(".rich-text")].sort(
        (a, b) => b.offsetHeight - a.offsetHeight,
      )[0] ||
      document.querySelector("main") ||
      document.body;
    const box = text.getBoundingClientRect();
    depth = Math.max(
      depth,
      Math.min(100, Math.round((100 * (innerHeight - box.top)) / (box.height || 1))),
    );
    seconds++;
    if (seconds === after) tell();
  }, 1e3);
})();
