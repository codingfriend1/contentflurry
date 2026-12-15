// "Select all" for lists with checkboxes: it ticks every item shown, and shows a dash when only
// some are. Listening on the document keeps it working after the results are swapped.
const boxes = (form: Element) => [
  ...form.querySelectorAll<HTMLInputElement>('tbody input[name="ids"]'),
];

const refresh = (form: Element) => {
  const all = form.querySelector<HTMLInputElement>("input[data-select-all]");
  if (!all) return;
  const list = boxes(form);
  const picked = list.filter((b) => b.checked).length;
  all.checked = picked > 0 && picked === list.length;
  all.indeterminate = picked > 0 && picked < list.length;
};

// Show the list of categories (or tags) only for the action that needs it.
const showTarget = (form: Element) => {
  const field = form.querySelector<HTMLSelectElement>('select[name="action"]')?.value.split(":")[1];
  for (const target of form.querySelectorAll<HTMLElement>(".bulk-target"))
    target.classList.toggle("on", target.dataset.field === field);
};

const refreshAll = () => {
  for (const all of document.querySelectorAll("input[data-select-all]")) {
    const form = all.closest("form");
    if (form) {
      refresh(form);
      showTarget(form);
    }
  }
};

export const setupSelect = () => {
  document.addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    const form = input.closest?.("form");
    if (!form?.querySelector("input[data-select-all]")) return;
    if ("selectAll" in input.dataset) for (const box of boxes(form)) box.checked = input.checked;
    refresh(form);
    showTarget(form);
  });
  document.addEventListener("cf:results", refreshAll);
  // Going back to the page can bring ticks back without a change event.
  window.addEventListener("pageshow", refreshAll);
};
