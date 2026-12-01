import { useCallback, useState, type FocusEvent } from "react";

/**
 * Whether the pointer or the keyboard focus is inside an element, so what it shows can hold still: nothing moves or
 * leaves under the owner (#88's hold rule; the Inbox holds its whole area). Spread `holdProps` on the element.
 */
export function useHold() {
  const [pointer, setPointer] = useState(false);
  const [focusRoot, setFocusRoot] = useState<HTMLElement | null>(null);
  // A focused element that is removed leaves the focus on the page without a blur: the hold lets go at the next
  // render then, rather than waiting for a blur that never comes.
  const focused = focusRoot !== null && focusRoot.contains(document.activeElement);
  const onBlur = useCallback((e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusRoot(null);
  }, []);
  const onPointer = useCallback(() => setPointer(true), []);
  return {
    held: pointer || focused,
    holdProps: {
      onPointerEnter: onPointer,
      onPointerOver: onPointer,
      onPointerLeave: () => setPointer(false),
      onFocus: (e: FocusEvent<HTMLElement>) => setFocusRoot(e.currentTarget),
      onBlur,
    },
  };
}
