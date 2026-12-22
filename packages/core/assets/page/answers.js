// Draws again only the plugin's piece that answered, not the page (D-167).
(() => {
  const kept = "cf-answered";
  const pieces = "[data-answers^='/_p/']";
  const list = () => {
    try {
      const all = JSON.parse(localStorage.getItem(kept) || "[]");
      return Array.isArray(all) ? all : [];
    } catch {
      return [];
    }
  };
  const remember = (piece) => {
    try {
      const all = [piece, ...list().filter((x) => x !== piece)].slice(0, 500);
      localStorage.setItem(kept, JSON.stringify(all));
    } catch {
      // A browser that keeps nothing still gets the answer, only not on its next visit.
    }
  };
  const ask = async (address, body) => {
    const r = await fetch(address, {
      method: body ? "POST" : "GET",
      headers: { Accept: "application/json" },
      ...(body ? { body } : {}),
    });
    return r.json();
  };
  addEventListener("submit", async (e) => {
    // Not form.action: a field called "action" would take its place.
    const form = e.target;
    const to = form.getAttribute("action") || "";
    const box = form.closest(pieces);
    const pressed = e.submitter;
    if (!box || e.defaultPrevented || !to.startsWith("/_p/")) return;
    e.preventDefault();
    if (box.ariaBusy === "true") return;
    box.ariaBusy = "true";
    const body = new URLSearchParams(new FormData(form, pressed));
    let a;
    try {
      a = await ask(to, body);
    } catch {
      a = {};
    }
    box.ariaBusy = "false";
    if (a.go) {
      location.href = a.go;
      return;
    }
    if (typeof a.html !== "string") {
      let says = box.querySelector("[role=alert]");
      if (!says) {
        says = document.createElement("p");
        says.setAttribute("role", "alert");
        box.append(says);
      }
      says.textContent = a.problem || box.dataset.problem;
      return;
    }
    const within = box.contains(document.activeElement);
    box.innerHTML = a.html;
    if (a.mine) remember(box.dataset.answers);
    if (within) {
      const same = pressed?.id && document.getElementById(pressed.id);
      if (!same) box.tabIndex = -1;
      (same || box).focus({ preventScroll: true });
    }
  });
  addEventListener("DOMContentLoaded", () => {
    const mine = list();
    for (const box of document.querySelectorAll(pieces))
      if (mine.includes(box.dataset.answers))
        ask(box.dataset.answers).then(
          (a) => {
            if (a.html && !box.contains(document.activeElement)) box.innerHTML = a.html;
          },
          () => {},
        );
  });
})();
