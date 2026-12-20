// The admin's small page script, loaded on every signed-in page. Every page works without it
// (forms, links and checkboxes do the job); this adds the speed: instant search and filters,
// save confirmations, styled confirm dialogs, a command palette, keyboard shortcuts and smooth
// drag and drop for menus and plugins.
import { setupAccess } from "./access.ts";
import { guessZone, setupBusy } from "./busy.ts";
import { setupChooser } from "./chooser.ts";
import { setupConfirm } from "./confirm.ts";
import { setupDesign } from "./design.ts";
import { setupFocus } from "./focus.ts";
import { setupInstant } from "./instant.ts";
import { setupLeave } from "./leave.ts";
import { setupLengths } from "./lengths.ts";
import { setupLibrary } from "./library.ts";
import { setupMenus } from "./menu.ts";
import { setupPalette } from "./palette.ts";
import { setupPickers } from "./picker.ts";
import { setupPlaces } from "./places.ts";
import { setupSelect } from "./select.ts";
import { setupShortcuts } from "./shortcuts.ts";
import { setupSlug } from "./slug.ts";
import { showDone } from "./toast.ts";

document.documentElement.classList.add("js");
const ready = () => {
  setupInstant();
  setupConfirm();
  setupPalette();
  setupShortcuts();
  setupMenus(document);
  setupPlaces();
  setupDesign();
  guessZone();
  setupPickers();
  document.addEventListener("cf:results", () => {
    setupPickers();
    document.querySelector<HTMLElement>(".quick input:not([type=hidden])")?.focus();
  });
  setupBusy();
  setupSelect();
  setupAccess();
  setupLengths();
  setupLeave();
  setupSlug();
  setupFocus(document);
  setupLibrary();
  setupChooser();
  showDone();
};
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
else ready();
