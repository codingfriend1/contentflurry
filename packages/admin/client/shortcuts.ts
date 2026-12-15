// Keyboard shortcuts: Cmd+S (Ctrl+S) saves the draft on an edit page; "/" jumps to the search
// box on a list. Shortcuts never fire while you're typing in a field, except Cmd+S.
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

export const setupShortcuts = () => {
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      const save = document.querySelector<HTMLButtonElement>('button[name="_then"][value="save"]');
      if (!save) return;
      e.preventDefault();
      save.form?.requestSubmit(save);
      return;
    }
    if (e.key === "/" && !typing(e.target) && !e.metaKey && !e.ctrlKey) {
      const search = document.querySelector<HTMLInputElement>('main input[type="search"]');
      if (!search) return;
      e.preventDefault();
      search.focus();
      search.select();
    }
  });
  // Role pickers and similar save as soon as you choose.
  document.addEventListener("change", (e) => {
    const select = e.target as HTMLSelectElement;
    if (select.matches?.("select[data-autosubmit]")) select.form?.requestSubmit();
  });
  for (const button of document.querySelectorAll<HTMLElement>("[data-autosubmit-button]"))
    button.hidden = true;
};
