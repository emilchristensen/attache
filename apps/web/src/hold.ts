import { useCallback, useEffect, useRef, useState, type FocusEvent } from "react";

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
  const onPointer = useCallback(() => setPointer(true), []);
  return {
    held: pointer || focus,
    holdProps: {
      onPointerEnter: onPointer,
      onPointerOver: onPointer,
      onPointerLeave: () => setPointer(false),
      onFocus,
      onBlur,
    },
  };
}
