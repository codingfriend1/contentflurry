/**
 * Asks before a page is left while something typed in a form isn't saved. The editor saves by itself
 * and the image library has a question of its own, so those look after themselves.
 */
export const setupLeave = () => {
  const edited = new Set<HTMLFormElement>();
  const note = (e: Event) => {
    const field = e.target as HTMLInputElement;
    const form = field.form;
    // A script filling something in, such as the time zone, is nobody's work.
    if (!e.isTrusted || !form || form.method !== "post") return;
    if (
      form.closest(".library, .places-list") ||
      form.querySelector("[data-autosave], [data-bulk]")
    )
      return;
    if (form.querySelector("button.primary")) edited.add(form);
  };
  document.addEventListener("input", note);
  document.addEventListener("change", note);
  let sent: HTMLFormElement | null = null;
  document.addEventListener(
    "submit",
    (e) => {
      const form = e.target as HTMLFormElement;
      sent = edited.delete(form) ? form : null;
    },
    true,
  );
  // Someone chose Cancel when asked whether they're sure, so it's still not saved.
  document.addEventListener("cf:kept", () => {
    if (sent) edited.add(sent);
  });
  window.addEventListener("beforeunload", (e) => {
    if ([...edited].some((form) => form.isConnected)) e.preventDefault();
  });
};
