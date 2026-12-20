// What dragging needs wherever it's used: a handle, a card that follows the pointer while the page
// scrolls near its edges, and a slide for what makes room.

const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const easing = "cubic-bezier(.2,.8,.2,1)";

export const dragHandle = (): HTMLButtonElement => {
  const handle = document.createElement("button");
  handle.type = "button";
  handle.className = "drag-handle";
  handle.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
  return handle;
};

/** Makes a change, and slides each of these from where it was to where it is now. */
export const slide = (items: HTMLElement[], change: () => void) => {
  const before = new Map(items.map((x) => [x, x.getBoundingClientRect().top]));
  change();
  if (reduceMotion()) return;
  for (const [x, top] of before) {
    const dy = top - x.getBoundingClientRect().top;
    if (dy)
      x.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }], {
        duration: 180,
        easing,
      });
  }
};

interface Lifted {
  label: string;
  /** Said smaller after the label. */
  more?: string;
  /** The pointer moved, or the page under it did. */
  over(at: { y: number; dx: number; ghost: HTMLElement }): void;
  /** It's let go, and shows where it belongs. `cancelled` when the browser or Escape ended it. */
  drop(cancelled: boolean): void;
}

/** Follows the pointer from this press on. The first of `items` is what the card looks like. */
export const lift = (
  e: PointerEvent,
  items: HTMLElement[],
  { label, more, over, drop }: Lifted,
) => {
  const [first] = items;
  if (!first) return;
  e.preventDefault();
  const box = first.getBoundingClientRect();
  const ghost = document.createElement("div");
  ghost.className = "drag-ghost";
  ghost.style.width = `${Math.min(box.width, 560)}px`;
  ghost.style.left = `${box.left}px`;
  ghost.style.top = `${box.top}px`;
  ghost.textContent = label;
  if (more) ghost.append(Object.assign(document.createElement("small"), { textContent: more }));
  document.body.append(ghost);
  for (const x of items) x.classList.add("dragging");
  document.body.classList.add("is-dragging");

  let y = e.clientY;
  let dx = 0;
  let scroller = 0;
  const autoscroll = () => {
    const edge = 70;
    const speed =
      y < edge ? -(edge - y) / 4 : y > innerHeight - edge ? (y - (innerHeight - edge)) / 4 : 0;
    if (speed) {
      scrollBy(0, speed);
      over({ y, dx, ghost });
    }
    scroller = requestAnimationFrame(autoscroll);
  };
  scroller = requestAnimationFrame(autoscroll);

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    y = ev.clientY;
    dx = ev.clientX - e.clientX;
    ghost.style.transform = `translate(${Math.max(-40, Math.min(dx, 60))}px, ${y - e.clientY}px) rotate(.6deg)`;
    over({ y, dx, ghost });
  };
  const end = (cancelled: boolean) => {
    cancelAnimationFrame(scroller);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", onKey);
    const finish = () => {
      ghost.remove();
      for (const x of items) x.classList.remove("dragging");
      document.body.classList.remove("is-dragging");
      drop(cancelled);
    };
    if (cancelled || reduceMotion()) return finish();
    const target = first.getBoundingClientRect();
    ghost
      .animate(
        [
          { transform: ghost.style.transform },
          { transform: `translate(${target.left - box.left}px, ${target.top - box.top}px)` },
        ],
        { duration: 160, easing, fill: "forwards" },
      )
      .finished.then(finish, finish);
  };
  const up = (ev: PointerEvent) => ev.pointerId === e.pointerId && end(false);
  const cancel = (ev: PointerEvent) => ev.pointerId === e.pointerId && end(true);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    end(true);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", onKey);
};
