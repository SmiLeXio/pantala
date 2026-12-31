/**
 * Global auto-hiding scrollbars (M19).
 *
 * Scrollbar thumbs are transparent by default. Moving the pointer inside a
 * scrollable container, wheeling / scrolling it, keyboard scrolling or dragging
 * the thumb adds `.scroll-active` to that container; the class is removed once
 * scrolling/pointer activity has been idle for a second.
 */

const ACTIVE_CLASS = "scroll-active";
const HIDE_DELAY = 1000;

let active: Element | null = null;
let hideTimer = 0;
let dragging = false;
let installed = false;

function isScrollable(el: Element): boolean {
  if (el === document.documentElement || el === document.body) return false;
  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return false;
  const style = getComputedStyle(el);
  const canY =
    /(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
  const canX =
    /(auto|scroll|overlay)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1;
  return canY || canX;
}

function scrollableAncestor(target: EventTarget | null): Element | null {
  let el: Element | null = target instanceof Element ? target : null;
  while (el && el !== document.documentElement && el !== document.body) {
    if (isScrollable(el)) return el;
    el = el.parentElement;
  }
  return null;
}

function hideActive(): void {
  if (dragging) return;
  if (active) active.classList.remove(ACTIVE_CLASS);
  active = null;
  hideTimer = 0;
}

function scheduleHide(delay = HIDE_DELAY): void {
  if (hideTimer) window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(hideActive, delay);
}

function show(el: Element | null, delay = HIDE_DELAY): void {
  if (!el) return;
  if (active && active !== el) active.classList.remove(ACTIVE_CLASS);
  active = el;
  el.classList.add(ACTIVE_CLASS);
  scheduleHide(delay);
}

function onPointerMove(e: PointerEvent): void {
  const el = scrollableAncestor(e.target);
  if (el) {
    show(el);
  } else if (active && !dragging) {
    scheduleHide();
  }
}

function onPointerDown(e: PointerEvent): void {
  const el = scrollableAncestor(e.target);
  if (!el) return;
  dragging = true;
  show(el, 60_000);
}

function releaseDrag(): void {
  if (!dragging) return;
  dragging = false;
  scheduleHide();
}

function onScroll(e: Event): void {
  const target = e.target;
  const el =
    target === document
      ? document.documentElement
      : target instanceof Element && target !== document.documentElement
        ? target
        : null;
  if (el === document.documentElement) return;
  if (el) show(el, dragging ? 60_000 : HIDE_DELAY);
}

function onKeyDown(e: KeyboardEvent): void {
  if (!["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) {
    return;
  }
  const el = scrollableAncestor(e.target);
  if (el) show(el);
}

/** Install the document-level listeners once (safe to call from app bootstrap). */
export function installAutoHideScrollbars(): void {
  if (installed) return;
  installed = true;
  document.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
  document.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
  document.addEventListener("pointerup", releaseDrag, { capture: true, passive: true });
  document.addEventListener("pointercancel", releaseDrag, { capture: true, passive: true });
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  document.addEventListener("keydown", onKeyDown, { capture: true, passive: true });
  window.addEventListener("blur", releaseDrag);
}
