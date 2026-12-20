// Dragging plugins between the places of the theme, on the Plugin places page. What's dropped is live
// at once, like with the menus, which do the same for a keyboard.
import { ask } from "./confirm.ts";
import { dragHandle, lift, slide } from "./drag.ts";
import { toast } from "./toast.ts";

export const setupPlaces = () => {
  const list = document.querySelector<HTMLElement>(".places-list");
  if (!list) return;
  const places = () => [...list.querySelectorAll<HTMLElement>(".place")];
  const widgets = () => [...list.querySelectorAll<HTMLLIElement>("li[data-widget]")];
  const placeOf = (li: HTMLElement) => li.closest<HTMLElement>(".place");

  const addHandles = () => {
    for (const li of widgets()) {
      const handle = dragHandle();
      // The arrows and the menu beside it already do this for a keyboard and a screen reader.
      handle.tabIndex = -1;
      handle.ariaHidden = "true";
      handle.title = "Drag to another place";
      li.prepend(handle);
    }
  };

  const save = async (li: HTMLLIElement, place: HTMLElement, label: string) => {
    const form = li.querySelector("form");
    if (!form) return;
    const body = new URLSearchParams(
      [...new FormData(form)].map(([k, v]): [string, string] => [k, String(v)]),
    );
    body.set("go", "move");
    body.set("area", place.dataset.place ?? "");
    const next = li.nextElementSibling;
    body.set("before", next instanceof HTMLElement ? (next.dataset.widget ?? "") : "");
    list.ariaBusy = "true";
    try {
      const res = await fetch("/admin/places", { method: "POST", body });
      const fresh = new DOMParser().parseFromString(await res.text(), "text/html");
      const now = fresh.querySelector(".places-list");
      // Anything else is a page to read, such as the one that asks for a passkey first.
      if (!res.ok || !now) throw new Error();
      list.replaceChildren(...now.childNodes);
      addHandles();
      const shown = document.querySelector<HTMLIFrameElement>(".places-preview iframe");
      const src = fresh.querySelector(".places-preview iframe")?.getAttribute("src");
      if (shown && src) shown.src = src;
      const where = place.querySelector("h2")?.textContent;
      toast(place.dataset.place ? `${label} is now in “${where}”` : `${label} is off your pages`);
    } catch {
      // Sent the usual way, the browser shows what's wrong.
      const again = document.createElement("form");
      again.method = "post";
      again.action = "/admin/places";
      for (const [name, value] of body)
        again.append(Object.assign(document.createElement("input"), { name, value }));
      again.hidden = true;
      document.body.append(again);
      again.submit();
    } finally {
      list.ariaBusy = "false";
    }
  };

  list.addEventListener("pointerdown", (e) => {
    const handle = e.target instanceof Element ? e.target.closest(".drag-handle") : null;
    const li = handle?.closest<HTMLLIElement>("li[data-widget]");
    const from = li && placeOf(li);
    if (!li || !from || e.button !== 0 || list.ariaBusy === "true") return;
    const label = li.querySelector("strong")?.textContent ?? "";
    const next = li.nextElementSibling;
    const fits = (li.dataset.fits ?? "").split(" ");
    const takes = (place: HTMLElement) =>
      place === from || fits.includes(place.dataset.place ?? "");
    for (const place of places()) place.classList.toggle("no-fit", !takes(place));

    const over = ({ y }: { y: number }) => {
      const place = places().find((x) => y < x.getBoundingClientRect().bottom) ?? places().at(-1);
      const ul = place?.querySelector("ul");
      if (!place || !ul || !takes(place)) return;
      const before =
        [...ul.children].find((x) => {
          if (x === li) return false;
          const b = x.getBoundingClientRect();
          return y < b.top + b.height / 2;
        }) ?? null;
      if (placeOf(li) === place && li.nextElementSibling === before) return;
      slide(
        widgets().filter((x) => x !== li),
        () => ul.insertBefore(li, before),
      );
    };
    const putBack = () => from.querySelector("ul")?.insertBefore(li, next);
    lift(e, [li], {
      label,
      over,
      drop: async (cancelled) => {
        for (const place of places()) place.classList.remove("no-fit");
        const place = placeOf(li);
        if (cancelled || !place) return void putBack();
        // Those that don't show have no order.
        const off = !place.dataset.place;
        if (place === from && (off || li.nextElementSibling === next)) return void putBack();
        const gone = off && li.hasAttribute("data-again");
        if (
          gone &&
          !(await ask(`Take ${label} away? Its options go with it.`, "Take it away", true))
        )
          return void putBack();
        await save(li, place, label);
      },
    });
  });
  addHandles();
};
