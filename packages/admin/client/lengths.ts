// Boxes for keys of a known length (`data-length`) say at once when what was pasted can't be right.
// The text is hidden in some of them, so there's no other way to see it. The server checks it too.
export const setupLengths = () => {
  for (const input of document.querySelectorAll<HTMLInputElement>("input[data-length]")) {
    const want = Number(input.dataset.length);
    const note = document.createElement("p");
    note.className = "field-length";
    note.setAttribute("role", "status");
    input.after(note);
    const show = () => {
      const has = input.value.trim().length;
      note.hidden = !has;
      note.dataset.ok = String(has === want);
      const text =
        has === want ? `${has} characters, as it should be` : `${has} of ${want} characters`;
      if (note.textContent !== text) note.textContent = text;
    };
    input.addEventListener("input", show);
    show();
  }
};
