import { describe, expect, it } from "vitest";
import { TOOLTIP_DELAY_MS, tooltipStep, type TooltipEvent, type TooltipState } from "../src/tooltip.ts";

/** Runs events from hidden and answers where the Tooltip ends: hidden, waiting for the hover delay, or shown. */
const after = (events: TooltipEvent[]): TooltipState => events.reduce(tooltipStep, "hidden" as TooltipState);

describe("the Tooltip of an icon action", () => {
  it("waits about 300 ms on hover before it shows the word", () => {
    expect(TOOLTIP_DELAY_MS).toBe(300);
    expect(after(["hover"])).toBe("waiting");
    expect(after(["hover", "delay-over"])).toBe("shown");
  });

  it.each([
    ["keyboard focus shows it at once", ["keyboard-focus"], "shown"],
    ["keyboard focus during the hover delay shows it at once", ["hover", "keyboard-focus"], "shown"],
    ["leaving before the delay ends never shows it", ["hover", "leave", "delay-over"], "hidden"],
    ["Escape hides a shown Tooltip", ["keyboard-focus", "escape"], "hidden"],
    ["Escape cancels the hover delay", ["hover", "escape", "delay-over"], "hidden"],
    ["blur hides it", ["keyboard-focus", "blur"], "hidden"],
    ["leaving hides it", ["hover", "delay-over", "leave"], "hidden"],
    ["a press hides it, so it never covers what the action opens", ["hover", "delay-over", "press"], "hidden"],
    ["a press cancels the hover delay", ["hover", "press", "delay-over"], "hidden"],
    ["hovering a shown Tooltip keeps it shown", ["keyboard-focus", "hover"], "shown"],
    ["a late delay for a Tooltip already hidden stays hidden", ["delay-over"], "hidden"],
  ] as const)("%s", (_, events, end) => {
    expect(after([...events])).toBe(end);
  });
});
