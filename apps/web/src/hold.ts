import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent as ReactPointerEvent } from "react";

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
 * Calls `left` once the pointer is over something outside `element`. A render that removes the control under the
 * pointer (Dismiss giving way to its decided line) can leave the browser without a pointerleave for `element` when
 * the pointer then goes straight out, so the hold would never end; the next pointerover outside it ends it.
 */
function watchPointerOutside(element: HTMLElement, left: () => void): () => void {
  const over = (e: PointerEvent) => {
    if (!(e.target instanceof Node) || !element.contains(e.target)) left();
  };
  document.addEventListener("pointerover", over, true);
  return () => document.removeEventListener("pointerover", over, true);
}

/**
 * Whether the pointer or the keyboard focus is inside an element, so what it shows can hold still: nothing moves or
 * leaves under the owner (#88's hold rule; the Inbox holds its whole area, For you now included). Spread `holdProps`
 * on the element.
 */
export function useHold() {
  const [pointer, setPointer] = useState(false);
  const [focus, setFocus] = useState(false);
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
      setFocus(true);
    },
    [focusLeft],
  );
  const onBlur = useCallback(
    (e: FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focusLeft();
    },
    [focusLeft],
  );
  const unwatchPointer = useRef<(() => void) | null>(null);
  const pointerLeft = useCallback(() => {
    unwatchPointer.current?.();
    unwatchPointer.current = null;
    setPointer(false);
  }, []);
  useEffect(() => () => unwatchPointer.current?.(), []);
  const onPointer = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      unwatchPointer.current ??= watchPointerOutside(e.currentTarget, pointerLeft);
      setPointer(true);
    },
    [pointerLeft],
  );
  return {
    held: pointer || focus,
    holdProps: {
      onPointerEnter: onPointer,
      onPointerOver: onPointer,
      onPointerLeave: pointerLeft,
      onFocus,
      onBlur,
    },
  };
}
