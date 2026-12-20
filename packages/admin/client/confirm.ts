// Styled confirm dialogs. A button or form with data-confirm="…" asks first; the text names what
// happens. Without the script, the server's own checks (like the backup checkbox) still apply.
/** `other` adds a second way on, such as "Don't save". Cancel and Escape always change nothing. */
export const ask = (message: string, action: string, danger: boolean, other?: string) =>
  new Promise<boolean | "other">((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "confirm";
    const p = Object.assign(document.createElement("p"), { textContent: message });
    const row = Object.assign(document.createElement("div"), { className: "confirm-actions" });
    const cancel = Object.assign(document.createElement("button"), {
      type: "button",
      textContent: "Cancel",
    });
    const ok = Object.assign(document.createElement("button"), {
      type: "button",
      textContent: action,
      className: danger ? "danger-solid" : "primary",
    });
    row.append(cancel);
    if (other) {
      const button = Object.assign(document.createElement("button"), {
        type: "button",
        textContent: other,
      });
      button.addEventListener("click", () => finish("other"));
      row.append(button);
    }
    row.append(ok);
    dialog.append(p, row);
    document.body.append(dialog);
    const finish = (answer: boolean | "other") => {
      dialog.close();
      dialog.remove();
      resolve(answer);
    };
    cancel.addEventListener("click", () => finish(false));
    ok.addEventListener("click", () => finish(true));
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(false);
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) finish(false);
    });
    dialog.showModal();
    ok.focus();
  });

export const setupConfirm = () => {
  // Checkboxes that exist only so a no-script page can't restore by accident.
  for (const box of document.querySelectorAll<HTMLInputElement>("input[data-confirm-box]")) {
    box.checked = true;
    box.closest("label")?.setAttribute("hidden", "");
  }
  document.addEventListener(
    "submit",
    async (e) => {
      const form = e.target as HTMLFormElement;
      const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null;
      const source = submitter?.dataset.confirm ? submitter : form;
      let message = source.dataset.confirm;
      if (!message || form.dataset.confirmed) return;
      e.preventDefault();
      // Adding or removing a category or tag needs one picked first.
      const target = form.querySelector<HTMLSelectElement>(".bulk-target.on select");
      if (target && !target.value) {
        target.focus();
        target.setCustomValidity("Choose one first.");
        target.reportValidity();
        target.setCustomValidity("");
        return;
      }
      let action = source.dataset.confirmAction ?? submitter?.textContent?.trim() ?? "Continue";
      let danger = "danger" in source.dataset || Boolean(submitter?.classList.contains("danger"));
      // A bulk action names what it does and to how many: "Move 3 items to the trash?"
      const pick = form.querySelector<HTMLSelectElement>('select[name="action"]');
      if (pick && "bulk" in source.dataset) {
        const n = form.querySelectorAll("tbody input:checked").length;
        const what = n === 1 ? "1 item" : `${n} items`;
        const verb = pick.selectedOptions[0]?.textContent?.trim() ?? "Apply";
        message =
          pick.value === "trash"
            ? `Move ${what} to the trash? You can restore them from the trash.`
            : pick.value === "give:author"
              ? `Make ${target?.selectedOptions[0]?.textContent?.trim()} the author of ${what}? Live items show the new name straight away.`
              : target
                ? `${pick.value.startsWith("add:") ? "Add" : "Remove"} “${target.selectedOptions[0]?.textContent?.trim()}” ${pick.value.startsWith("add:") ? "to" : "from"} ${what}? Live items change on the site straight away, unless they have unpublished changes or you can't publish them. Those are saved as drafts.`
                : `${verb} ${what}?`;
        action = pick.value === "trash" ? "Move to trash" : verb;
        danger = pick.value === "trash";
      }
      const yes = await ask(message, action, danger);
      if (!yes) {
        document.dispatchEvent(new CustomEvent("cf:kept"));
        return;
      }
      // Already asked here, so the server's own confirmation page isn't needed too.
      if (pick && "bulk" in source.dataset) {
        const answered = Object.assign(document.createElement("input"), {
          type: "hidden",
          name: "confirm",
          value: "yes",
        });
        form.append(answered);
      }
      form.dataset.confirmed = "1";
      form.requestSubmit(submitter ?? undefined);
      delete form.dataset.confirmed;
    },
    true,
  );
};
