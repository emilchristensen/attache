import type { Badge } from "../nav-signals.ts";
import type { Screen } from "../routes.ts";
import { AttentionDot } from "./AttentionDot.tsx";
import { Icon } from "./icons.tsx";
import { Link } from "./ui.tsx";

/** A name in the navigation as a screen reader hears it, with what waits there right after it: "Approvals, 2 waiting". */
export function spokenName(label: string, news: ReadonlyArray<string | null | undefined>): string {
  return [label, ...news.filter(Boolean)].join(", ");
}

/**
 * A screen's decision count as it shows: the number alone ("4", or "4+" for a lower bound); the link's name reads it
 * out with its words. A space keeps it apart from the name in the text, so the words on screen ("Approvals 2") are
 * what the name starts with ("Approvals, 2 waiting") and speech input can say them (WCAG 2.5.3).
 */
export function BadgeCount({ badge }: { badge: Badge | undefined }) {
  if (!badge) return null;
  return (
    <>
      {" "}
      <span className="count" aria-hidden>
        {badge.shown}
      </span>
    </>
  );
}

/**
 * One screen in the navigation, the current one marked by shape and contrast. A named `warning` (Settings' Replication
 * problem) shows as the brass dot with its name: read out and on hover, or in words where there is room (`warningShown`).
 * A `note` (Settings' "1 to review") is quiet words beside the name, never the dot: it is not a decision.
 */
export function ScreenLink({
  screen,
  current,
  badge,
  warning,
  note,
  warningShown = false,
  icon = false,
  healthy = false,
}: {
  screen: Screen;
  current: boolean;
  badge?: Badge;
  warning?: string | null;
  note?: string | null;
  warningShown?: boolean;
  icon?: boolean;
  healthy?: boolean;
}) {
  return (
    <Link to={screen.to} aria-current={current ? "page" : undefined} aria-label={spokenName(screen.label, [badge?.label, note, warning])} title={warning ?? `g then ${screen.key}`}>
      {icon && <Icon name={screen.icon} size={20} />}
      <span className="screen-label">{screen.label}</span>
      <BadgeCount badge={badge} />
      {note && " "}
      {note && <span className="screen-note">{note}</span>}
      {healthy && <span className="connection-healthy-dot" aria-label="All Connections work" />}
      {/* Words shown beside the label get a space in the text, as the badge's number does (WCAG 2.5.3). */}
      {warning && warningShown && " "}
      {warning && (
        <span className="screen-warning">
          <AttentionDot decorative />
          {warningShown && warning}
        </span>
      )}
    </Link>
  );
}
