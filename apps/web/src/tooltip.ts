/**
 * When an icon action's Tooltip shows its word: after `TOOLTIP_DELAY_MS` of hover, at once on keyboard focus, and
 * never after Escape, blur, a press or the pointer leaving. Pure, so `components/Tooltip.tsx` only wires events to it.
 */

/** How long a pointer rests on an icon action before its word shows. */
export const TOOLTIP_DELAY_MS = 300;

/** Hidden, waiting out the hover delay, or shown. */
export type TooltipState = "hidden" | "waiting" | "shown";

export type TooltipEvent = "hover" | "delay-over" | "keyboard-focus" | "leave" | "blur" | "escape" | "press";

export function tooltipStep(state: TooltipState, event: TooltipEvent): TooltipState {
  switch (event) {
    case "hover":
      return state === "shown" ? "shown" : "waiting";
    case "delay-over":
      return state === "waiting" ? "shown" : state;
    case "keyboard-focus":
      return "shown";
    case "leave":
    case "blur":
    case "escape":
    case "press":
      return "hidden";
  }
}
