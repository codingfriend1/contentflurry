// An item's address follows its title until someone types another one or it's live. The site makes
// the slug when the box is sent empty, and gives it a number when another item has it.
import { slugify } from "../../../libraries/collections/src/schema/slug.ts";

export const setupSlug = () => {
  // A tab opened by a button that isn't one of the tabs: the keyboard reaches it too.
  for (const opens of document.querySelectorAll<HTMLElement>(".writer label.button[for^='tab-']")) {
    opens.tabIndex = 0;
    opens.setAttribute("role", "button");
    opens.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      opens.click();
    });
    opens.addEventListener("click", () => {
      const then = opens.dataset.focus;
      setTimeout(() => {
        scrollTo({ top: 0 });
        if (then) document.getElementById(then)?.focus();
      });
    });
  }

  const input = document.querySelector<HTMLInputElement>("#doc-form input[name=slug]");
  const form = input?.form;
  if (!input || !form) return;
  const shown = document.querySelector<HTMLElement>("[data-slug]");
  const show = () => {
    if (shown) shown.textContent = input.value || input.placeholder;
  };
  input.addEventListener("input", show);

  const title = document.getElementById(input.dataset.follows ?? "") as HTMLInputElement | null;
  if (!title) return;
  const made = () => slugify(title.value);
  // With a number at the end, it's still the one the site made.
  let follows =
    !input.value || input.value.replace(/-\d+$/, "") === made() || input.value === made();
  const follow = () => {
    if (!follows) return;
    input.value = made();
    show();
  };
  title.addEventListener("input", follow);
  input.addEventListener("input", () => {
    follows = !input.value;
  });
  input.addEventListener("change", () => {
    if (follows) follow();
    else input.value = slugify(input.value) || input.value;
    show();
  });
  form.addEventListener("formdata", (event) => {
    if (follows) event.formData.set("slug", "");
  });
  // What the site made of it, after a save.
  form.addEventListener("cf:slug", (event) => {
    const { detail } = event as CustomEvent<string>;
    if (!follows || !detail || document.activeElement === input) return;
    if (detail.startsWith(made())) input.value = detail;
    show();
  });
};
