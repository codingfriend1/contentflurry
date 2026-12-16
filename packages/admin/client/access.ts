// The People pages' small helpers. Ticking a role or group asks the server what the choice adds up to
// and shows it beside the form, so the answer always comes from the same rules that apply once it's
// saved. Without the script, the panel shows what's saved now.
const previewOn = (form: HTMLFormElement, address: string, only?: string[]) => {
  let controller: AbortController | undefined;
  form.addEventListener("change", async (e) => {
    if (only && !only.includes((e.target as HTMLInputElement).name)) return;
    const panel = document.querySelector<HTMLElement>("[data-access-preview]");
    if (!panel) return;
    controller?.abort();
    controller = new AbortController();
    const body = new URLSearchParams();
    for (const [key, value] of new FormData(form))
      if (!only || key === "_csrf" || only.includes(key)) body.append(key, String(value));
    panel.setAttribute("aria-busy", "true");
    try {
      const res = await fetch(address, { method: "POST", body, signal: controller.signal });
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
};

// Conditions start out of the way: a menu adds the one that's wanted. Without the script they're
// all listed, each set to "Anything".
const setupRule = (form: HTMLFormElement) => {
  for (const box of form.querySelectorAll<HTMLElement>("[data-conditions]")) {
    const rows = [...box.querySelectorAll<HTMLElement>(".condition")];
    if (!rows.length) continue;
    const label = Object.assign(document.createElement("label"), { className: "add-condition" });
    const add = document.createElement("select");
    label.append(box.dataset.conditions || "Add a condition ", add);
    box.append(label);
    const fill = () => {
      add.replaceChildren(
        new Option("Choose a field", ""),
        ...rows.flatMap((row, i) =>
          row.hidden ? [new Option(row.querySelector(".label")?.textContent ?? "", String(i))] : [],
        ),
      );
      label.hidden = rows.every((row) => !row.hidden);
    };
    for (const row of rows) row.hidden = !row.querySelector("select")?.value;
    fill();
    add.addEventListener("change", (e) => {
      // Choosing a field changes nothing yet, so the summary needn't be asked for again.
      const row = rows[Number(add.value)];
      if (!add.value || !row) return;
      e.stopPropagation();
      row.hidden = false;
      fill();
      const op = row.querySelector("select");
      if (!op) return;
      op.selectedIndex = 1;
      op.dispatchEvent(new Event("change", { bubbles: true }));
      op.focus();
    });
  }
};

export const setupAccess = () => {
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-access-form]"))
    previewOn(form, "/admin/people/preview", ["role", "group"]);
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-key-form]"))
    previewOn(form, "/admin/keys/preview", ["role", "publish"]);
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-rule-form]")) {
    previewOn(form, form.dataset.ruleForm ?? "");
    setupRule(form);
  }

  setupCopy();
};

export const setupCopy = (root: ParentNode = document) => {
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
    const input = button.parentElement?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      "input, textarea",
    );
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
