import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";

/** The value of `attribute` on the closest element at or above `target`, or null. */
function placeOf(target: EventTarget | null, attribute: string): string | null {
  return target instanceof Element ? (target.closest(`[${attribute}]`)?.getAttribute(attribute) ?? null) : null;
}

/**
 * Calls `left` once the keyboard focus is no longer inside `element` because a render removed the focused control
 * (Start working giving way to Continue): the focus goes with it, and React passes on no blur for it.
 */
function watchFocusRemoved(element: HTMLElement, left: () => void): MutationObserver {
  const observer = new MutationObserver(() => {
    if (!element.contains(document.activeElement)) left();
  });
  observer.observe(element, { childList: true, subtree: true });
  return observer;
}

/**
 * Whether the pointer or the keyboard focus is inside an element, so what it shows can hold still: nothing moves or
 * leaves under the owner. Spread `holdProps` on the element. `holding` names what the pointer and the focus are on:
 * the `attribute` value of the closest element that has one (For you now: each Heads-up's key), so something new can
 * come in below them without moving them.
 */
export function useHold(attribute: string) {
  const [pointer, setPointer] = useState<string | null | false>(false);
  const [focus, setFocus] = useState<string | null | false>(false);
  const watch = useRef<MutationObserver | null>(null);
  const focusLeft = useCallback(() => {
    watch.current?.disconnect();
    watch.current = null;
    setFocus(false);
  }, []);
  useEffect(() => () => watch.current?.disconnect(), []);
  const onFocus = useCallback(
    (e: FocusEvent<HTMLElement>) => {
      watch.current ??= watchFocusRemoved(e.currentTarget, focusLeft);
      setFocus(placeOf(e.target, attribute));
    },
    [attribute, focusLeft],
  );
  const onBlur = useCallback(
    (e: FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focusLeft();
    },
    [focusLeft],
  );
  const onPointer = useCallback((e: PointerEvent<HTMLElement>) => setPointer(placeOf(e.target, attribute)), [attribute]);
  return {
    held: pointer !== false || focus !== false,
    holding: [pointer, focus].filter((k): k is string => typeof k === "string"),
    /** The `attribute` value the keyboard focus is on, or null. */
    focused: typeof focus === "string" ? focus : null,
    holdProps: {
      onPointerEnter: onPointer,
      onPointerOver: onPointer,
      onPointerLeave: () => setPointer(false),
      onFocus,
      onBlur,
    },
  };
}
