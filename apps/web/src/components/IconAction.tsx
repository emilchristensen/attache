import { useRef, type Ref, type RefObject } from "react";
import { Icon, type IconName } from "./icons.tsx";
import { useTooltip } from "./Tooltip.tsx";

interface Common {
  icon: IconName;
  /** The action's word: its Tooltip, the start of its accessible name, and shown beside the icon on a coarse pointer. */
  word: string;
  /** The accessible name, when it says more than the word ("Done: Add checkout retry"); it always starts with the word. */
  label?: string;
  /** Icon and word on every pointer: the opened row's main action. */
  withWord?: boolean;
  className?: string;
}

type ButtonProps = Common & {
  href?: undefined;
  onClick?: () => void;
  disabled?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
};
type LinkProps = Common & { href: string };

const classes = (base: string, withWord: boolean | undefined, extra: string | undefined) => [base, "icon-action", withWord ? "with-word" : null, extra].filter(Boolean).join(" ");

/** Sets one element on several refs: the Tooltip's own, and a caller's (Snooze's popover keeps its button). */
function both<T>(own: RefObject<T | null>, other: Ref<T> | undefined) {
  return (el: T | null) => {
    own.current = el;
    if (typeof other === "function") other(el);
    else if (other) other.current = el;
  };
}

/**
 * One action as its icon from the Dashboard's own set. On a fine pointer the icon stands alone and the word is its
 * Tooltip (on hover and keyboard focus) and accessible name; on a coarse pointer the word shows beside the icon
 * (`styles/controls.css`). `withWord` keeps the word on every pointer. A link (`href`) opens in a new tab.
 */
export function IconAction(props: ButtonProps | LinkProps) {
  const { icon, word, label, withWord, className } = props;
  const own = useRef<HTMLElement>(null);
  const { triggerProps, tooltip } = useTooltip(word, own);
  const hint = withWord ? {} : triggerProps;
  const inside = (
    <>
      <Icon name={icon} size={16} className="icon-action-icon" />
      <span className="icon-action-word">{word}</span>
    </>
  );
  if (props.href !== undefined)
    return (
      <>
        <a ref={own as RefObject<HTMLAnchorElement>} className={classes("btn", withWord, className)} href={props.href} target="_blank" rel="noopener noreferrer" aria-label={label ?? (withWord ? undefined : word)} {...hint}>
          {inside}
        </a>
        {!withWord && tooltip}
      </>
    );
  return (
    <>
      <button
        ref={both(own as RefObject<HTMLButtonElement | null>, props.buttonRef)}
        className={classes("", withWord, className)}
        aria-label={label ?? (withWord ? undefined : word)}
        aria-expanded={props["aria-expanded"]}
        aria-controls={props["aria-controls"]}
        disabled={props.disabled}
        onClick={props.onClick}
        {...hint}
      >
        {inside}
      </button>
      {!withWord && tooltip}
    </>
  );
}
