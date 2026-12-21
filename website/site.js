// The only script on contentflurry.com, added by build.ts: search, light and dark, copy buttons and
// where you are on a page. Everything can be read and reached without it.
const root = document.documentElement;
const saved = () => {
  try {
    return localStorage.getItem("theme");
  } catch {
    return null; // The browser keeps nothing for this site.
  }
};
// Before anything is drawn, so a page never flashes in the other colors.
if (saved()) root.dataset.theme = saved();

const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
};

function colors() {
  const button = document.querySelector(".shade");
  const system = matchMedia("(prefers-color-scheme: dark)");
  const dark = () => (root.dataset.theme ? root.dataset.theme === "dark" : system.matches);
  const show = () => button.setAttribute("aria-pressed", String(dark()));
  button.hidden = false;
  show();
  system.addEventListener("change", show);
  button.addEventListener("click", () => {
    root.dataset.theme = dark() ? "light" : "dark";
    try {
      localStorage.setItem("theme", root.dataset.theme);
    } catch {
      // It holds for this page only.
    }
    show();
  });
}

function copyButtons() {
  for (const code of document.querySelectorAll(".prose pre, pre.command")) {
    const button = make("button", { type: "button", className: "copy", textContent: "Copy" });
    button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(code.querySelector("code").textContent);
      button.textContent = "Copied";
      setTimeout(() => {
        button.textContent = "Copy";
      }, 1500);
    });
    const box = make("div", { className: "copyable" });
    code.replaceWith(box);
    box.append(code, button);
  }
  // So a keyboard can scroll a line that's too long.
  for (const code of document.querySelectorAll("pre"))
    if (code.scrollWidth > code.clientWidth) code.tabIndex = 0;
}

/** Marks the heading being read in "On this page". */
function whereAmI() {
  const links = [...document.querySelectorAll(".toc a")];
  const places = links.map((link) => document.getElementById(link.hash.slice(1)));
  if (!links.length) return;
  const mark = () => {
    const end = innerHeight + scrollY >= document.body.scrollHeight - 4;
    const passed = places.findLastIndex((p) => p && p.getBoundingClientRect().top < 120);
    const at = end ? links.length - 1 : Math.max(passed, 0);
    links.forEach((link, i) => {
      if (i === at) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  };
  addEventListener("scroll", mark, { passive: true });
  mark();
}

/** On a phone the menu is after the page. With a script, it opens in place. */
function menu() {
  const link = document.querySelector(".menu-link");
  const nav = document.getElementById("menu");
  if (!link) return;
  link.setAttribute("role", "button");
  link.setAttribute("aria-expanded", "false");
  link.addEventListener("click", (event) => {
    event.preventDefault();
    link.setAttribute("aria-expanded", String(nav.classList.toggle("open")));
  });
  nav.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
}

/** How well a place has every word: in its name, at the start of it, or only in what it says. */
function score(title, rest, words) {
  let total = 0;
  for (const word of words) {
    const at = title.indexOf(word);
    if (at === 0) total += 12;
    else if (at > 0) total += /[\p{L}\p{N}]/u.test(title[at - 1]) ? 4 : 9;
    else if (rest.includes(word)) total += 2;
    else return 0;
  }
  // Of two that match as well, the shorter name is nearer to what was typed.
  return total - Math.min(title.length, 80) / 40;
}

function search() {
  const opener = document.querySelector(".find");
  if (!/Mac|iPhone|iPad/.test(navigator.platform)) opener.querySelector("kbd").textContent = "Ctrl K";
  opener.setAttribute("role", "button");

  const list = make("div", { id: "found", role: "listbox", ariaLabel: "Pages found" });
  const said = make("p", { role: "status", className: "said" });
  const input = make("input", { type: "search", placeholder: "Search the docs", autocomplete: "off" });
  const about = { role: "combobox", "aria-label": "Search the docs", "aria-controls": "found" };
  for (const [name, value] of Object.entries(about)) input.setAttribute(name, value);
  const dialog = make("dialog", { className: "search", ariaLabel: "Search" }, input, said, list);
  document.body.append(dialog);

  let places;
  let at = 0;
  const choose = (next) => {
    const options = [...list.children];
    at = options.length ? (next + options.length) % options.length : 0;
    options.forEach((option, i) => {
      option.setAttribute("aria-selected", String(i === at));
    });
    if (options[at]) {
      input.setAttribute("aria-activedescendant", options[at].id);
      options[at].scrollIntoView({ block: "nearest" });
    } else input.removeAttribute("aria-activedescendant");
  };
  const find = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = !words.length
      ? []
      : (places ?? [])
          .map((entry) => ({
            entry,
            points: score(entry[0].toLowerCase(), `${entry[1]} ${entry[2]}`.toLowerCase(), words),
          }))
          .filter(({ points }) => points > 0)
          .sort((a, b) => b.points - a.points)
          .slice(0, 8);
    list.replaceChildren(
      ...found.map(({ entry: [title, where, text, href] }, i) =>
        make(
          "a",
          { href, id: `found-${i}`, role: "option", tabIndex: -1 },
          make("strong", { textContent: title }),
          make("small", { textContent: where }),
          ...(text ? [make("span", { textContent: text })] : []),
        ),
      ),
    );
    input.setAttribute("aria-expanded", String(found.length > 0));
    said.textContent = !words.length
      ? "Type a word, such as “backup” or “find”."
      : !places
        ? "Looking…"
        : found.length
          ? ""
          : "Nothing found. Try another word.";
    choose(0);
  };
  const open = async () => {
    dialog.showModal();
    input.select();
    find();
    if (places) return;
    try {
      places = await (await fetch("/search.json")).json();
      find();
    } catch {
      said.textContent = "Search didn't load. Check your connection, then try again.";
    }
  };

  opener.addEventListener("click", (event) => {
    event.preventDefault();
    open();
  });
  addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else open();
    }
  });
  input.addEventListener("input", find);
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") choose(at + 1);
    else if (event.key === "ArrowUp") choose(at - 1);
    else if (event.key === "Enter") list.children[at]?.click();
    else return;
    event.preventDefault();
  });
  // A click beside the box, or on something found on this same page, closes it.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target.closest("a")) dialog.close();
  });
}

addEventListener("DOMContentLoaded", () => {
  colors();
  copyButtons();
  whereAmI();
  menu();
  search();
});
