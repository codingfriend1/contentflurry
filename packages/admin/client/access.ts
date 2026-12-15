// The People pages' small helpers. Ticking a role or group asks the server what the choice adds up to
// and shows it beside the form, so the answer always comes from the same rules that apply once it's
// saved. Without the script, the panel shows what's saved now.
export const setupAccess = () => {
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-access-form]")) {
    let controller: AbortController | undefined;
    form.addEventListener("change", async (e) => {
      const name = (e.target as HTMLInputElement).name;
      if (name !== "role" && name !== "group") return;
      const panel = document.querySelector<HTMLElement>("[data-access-preview]");
      if (!panel) return;
      controller?.abort();
      controller = new AbortController();
      const body = new URLSearchParams();
      for (const [key, value] of new FormData(form))
        if (["role", "group", "_csrf"].includes(key)) body.append(key, String(value));
      panel.setAttribute("aria-busy", "true");
      try {
        const res = await fetch("/admin/people/preview", {
          method: "POST",
          body,
          signal: controller.signal,
        });
        const doc = new DOMParser().parseFromString(await res.text(), "text/html");
        const next = res.ok ? doc.querySelector("[data-access-preview]") : null;
        if (!next) throw new Error("no preview");
        panel.replaceChildren(...next.childNodes);
        panel.removeAttribute("aria-busy");
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        // An old answer beside a new choice would mislead, so it goes.
        panel.textContent = "This couldn't be worked out just now. You can still save.";
        panel.removeAttribute("aria-busy");
      }
    });
  }

  // Choosing "Set each one myself" starts from the step that was chosen before it.
  for (const row of document.querySelectorAll<HTMLElement>(".step")) {
    const [step, reach, ...each] = row.querySelectorAll("select");
    if (!step || !reach) continue;
    const order = ["none", "see", "write", "publish", "delete"];
    row.addEventListener("change", (e) => {
      if ((e.target !== step && e.target !== reach) || step.value === "custom") return;
      const n = order.indexOf(step.value);
      for (const [i, select] of each.entries())
        select.value = i >= n ? "" : i === 3 && reach.value === "shared" ? "own" : reach.value;
    });
  }

  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
    const input = button.parentElement?.querySelector("input");
    if (!input || !navigator.clipboard) continue;
    button.hidden = false;
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(input.value);
        button.textContent = "Copied";
      } catch {
        input.select();
      }
    });
  }
};
