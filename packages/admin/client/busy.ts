// Forms that take a while (`data-busy`) say so, and can't be sent twice.
export const setupBusy = () => {
  document.addEventListener("submit", (e) => {
    const form = e.target as HTMLFormElement;
    const words = form.dataset.busy;
    if (!words || e.defaultPrevented) return;
    const button = form.querySelector<HTMLButtonElement>("button.primary");
    const status = document.createElement("p");
    status.className = "busy";
    status.setAttribute("role", "status");
    form.append(status);
    status.textContent = words;
    // After the form is sent, since a disabled button can stop that.
    setTimeout(() => {
      if (button) button.disabled = true;
    });
  });
  // Coming back with the Back button shows the page as it was left.
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    for (const form of document.querySelectorAll<HTMLFormElement>("form[data-busy]")) {
      form.querySelector(".busy")?.remove();
      const button = form.querySelector<HTMLButtonElement>("button.primary");
      if (button) button.disabled = false;
    }
  });
};

/** On a new site, start from the time zone of whoever is setting it up. */
export const guessZone = () => {
  const select = document.querySelector<HTMLSelectElement>("select[data-guess-zone]");
  if (!select || select.value) return;
  select.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (select.selectedIndex < 0) select.value = "";
};
