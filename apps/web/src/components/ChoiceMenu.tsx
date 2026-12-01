import { useId } from "react";
import { Icon } from "./icons.tsx";
import { usePopover } from "./menu.ts";

export interface Choice<T extends string> {
  id: T;
  label: string;
  /** A number shown at the end of the choice, such as how many rows it lists. */
  count?: number;
}

/** One set of choices in the menu, under its own small heading, of which one is chosen. */
export interface ChoiceGroup<T extends string> {
  /** The group's heading, which also names it for a screen reader ("View", "Type"). */
  name: string;
  choices: ReadonlyArray<Choice<T>>;
  chosen: T;
  onChoose: (id: T) => void;
}

interface Props {
  /** What the menu chooses, as a screen reader hears it before the button's words ("View"); the menu's name too. */
  name: string;
  /** The button's words: the choices made, or the menu's own name. */
  shown: string;
  /** The groups, each widened by {@link choiceGroup} so groups of different choice types sit in one menu. */
  groups: ReadonlyArray<ChoiceGroup<string>>;
}

/** A group as the menu lists it: a choice is handed back as the group's own id, found among its choices. */
export function choiceGroup<T extends string>(group: ChoiceGroup<T>): ChoiceGroup<string> {
  return {
    ...group,
    onChoose: (id) => {
      const choice = group.choices.find((c) => c.id === id);
      if (choice) group.onChoose(choice.id);
    },
  };
}

function Group({ group }: { group: ChoiceGroup<string> }) {
  const heading = useId();
  return (
    <div className="choice-menu-group" role="group" aria-labelledby={heading}>
      <p className="choice-menu-heading" id={heading}>
        {group.name}
      </p>
      {group.choices.map((c) => (
        <button key={c.id} className="menu-item choice-menu-item" aria-pressed={c.id === group.chosen} onClick={() => group.onChoose(c.id)}>
          <Icon name="check" size={14} className="choice-menu-check" />
          <span className="choice-menu-label">{c.label}</span>
          {c.count !== undefined && (
            <>
              {" "}
              <span className="choice-menu-count">{c.count}</span>
            </>
          )}
        </button>
      ))}
    </div>
  );
}

/**
 * Choices behind one small button that opens a menu under it, as the Inbox heading's View menu does with the view
 * and the type: one group per choice, each under its heading. The chosen entry of each group is pressed and carries
 * a check; a choice closes the menu and returns focus to its button.
 */
export function ChoiceMenu({ name, shown, groups }: Props) {
  const menu = usePopover();
  // The visible words lead the name when they say the menu's name already (WCAG 2.5.3).
  const prefix = shown.startsWith(name) ? null : `${name}: `;
  return (
    <div className="choice-menu">
      <button className="small choice-menu-trigger" {...menu.buttonProps}>
        {prefix && <span className="sr-only">{prefix}</span>}
        {shown}
        <Icon name="chevron" size={12} className="choice-menu-caret" />
      </button>
      {menu.open && (
        <div className="menu-pop choice-menu-pop" aria-label={name} {...menu.listProps}>
          {groups.map((g) => (
            <Group key={g.name} group={g} />
          ))}
        </div>
      )}
    </div>
  );
}
