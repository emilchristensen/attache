import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type RefObject } from "react";
import { TOOLTIP_DELAY_MS, tooltipStep, type TooltipEvent, type TooltipState } from "../tooltip.ts";

/** The gap between a control and its Tooltip, and the least room the Tooltip keeps from the window's edges. */
const GAP = 6;
const EDGE = 8;

/** A coarse pointer shows every action's word beside its icon, so no Tooltip is needed. */
const coarse = () => window.matchMedia("(pointer: coarse)").matches;

/** Places the shown Tooltip above its control, centred, below it when there is no room above, and inside the window. */
function place(tip: HTMLElement, trigger: HTMLElement) {
  const at = trigger.getBoundingClientRect();
  const { width, height } = tip.getBoundingClientRect();
  const above = at.top - GAP - height;
  const top = above >= EDGE ? above : at.bottom + GAP;
  const left = Math.min(Math.max(at.left + at.width / 2 - width / 2, EDGE), window.innerWidth - width - EDGE);
  tip.style.top = `${Math.round(top)}px`;
  tip.style.left = `${Math.round(left)}px`;
}

/**
 * A control's Tooltip: its word, after `TOOLTIP_DELAY_MS` of hover and at once on keyboard focus, hidden by Escape,
 * blur, a press or the pointer leaving (`tooltip.ts`). It never holds content of its own: the word is also the
 * control's accessible name, so the Tooltip is hidden from assistive technology. It is drawn in the top layer (a
 * manual popover) and placed beside its control, so no scrolling list clips it and it never widens the page.
 * Spread `triggerProps` on the control and render `tooltip` beside it.
 */
export function useTooltip(word: string, trigger: RefObject<HTMLElement | null>) {
  const [state, setState] = useState<TooltipState>("hidden");
  const tip = useRef<HTMLSpanElement>(null);
  const send = useCallback((event: TooltipEvent) => setState((s) => tooltipStep(s, event)), []);

  useEffect(() => {
    if (state !== "waiting") return;
    const timer = window.setTimeout(() => send("delay-over"), TOOLTIP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [state, send]);

  useEffect(() => {
    if (state === "hidden") return;
    const escape = (e: KeyboardEvent) => e.key === "Escape" && send("escape");
    // A scroll moves the control away from where its Tooltip was placed.
    const scrolled = () => send("leave");
    document.addEventListener("keydown", escape);
    document.addEventListener("scroll", scrolled, true);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("scroll", scrolled, true);
    };
  }, [state, send]);

  useLayoutEffect(() => {
    const el = tip.current;
    if (state !== "shown" || !el || !trigger.current) return;
    el.showPopover();
    place(el, trigger.current);
  }, [state, trigger]);

  const triggerProps = {
    onPointerEnter: (e: PointerEvent) => e.pointerType !== "touch" && !coarse() && send("hover"),
    onPointerLeave: () => send("leave"),
    onPointerDown: () => send("press"),
    onFocus: (e: FocusEvent<HTMLElement>) => e.currentTarget.matches(":focus-visible") && !coarse() && send("keyboard-focus"),
    onBlur: () => send("blur"),
  };
  const tooltip =
    state === "shown" ? (
      <span ref={tip} className="tooltip" popover="manual" aria-hidden="true" data-tooltip>
        {word}
      </span>
    ) : null;
  return { triggerProps, tooltip };
}
