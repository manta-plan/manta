// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useId } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { LuInfo, LuLock } from "react-icons/lu";
import { plainText, withInlineCode, withLinks } from "./inline-code";

interface InfoTooltipProps {
  /**
   * What the text is about, read out as "About {name}", or as "Why {name} is locked" for a lock;
   * backticks are dropped.
   */
  name: string;
  /** Paragraphs split by a blank line; text between backticks shows as code. */
  text: string;
  /** A lock is for the reason why something cannot be edited. */
  icon?: "info" | "lock";
}

function Paragraphs({ text }: { text: string }) {
  return text
    .split(/\n\s*\n/)
    .map((paragraph, index) => <p key={index}>{withInlineCode(paragraph, withLinks)}</p>);
}

/**
 * An (i) icon, or a lock, that shows `text` on hover and on keyboard focus. A click on it does
 * nothing, so it can sit inside a `<summary>` without toggling its `<details>`.
 * An http(s) URL in `text` is a link, which the pointer can reach because the
 * popup stays open while hovered.
 */
export function InfoTooltip({ name, text, icon = "info" }: InfoTooltipProps) {
  const descriptionId = useId();
  const Icon = icon === "lock" ? LuLock : LuInfo;
  const subject = plainText(name);

  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        closeOnClick={false}
        render={
          // A span, not a button: a disabled fieldset disables its buttons, and a
          // disabled button shows no tooltip.
          <span
            aria-describedby={descriptionId}
            aria-label={icon === "lock" ? `Why ${subject} is locked` : `About ${subject}`}
            className="text-surface-400 hover:text-surface-100 focus-visible:ring-accent-500 inline-flex shrink-0 cursor-help rounded-full align-middle outline-none focus-visible:ring-1"
            onClick={(event) => event.preventDefault()}
            role="button"
            tabIndex={0}
          />
        }
      >
        <Icon aria-hidden size={13} />
        <span className="sr-only" id={descriptionId}>
          {withInlineCode(text)}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner className="z-50" sideOffset={6}>
          <Tooltip.Popup className="border-surface-600 bg-surface-950 text-surface-100 grid max-w-72 gap-1.5 rounded border px-2 py-1.5 text-[11px] leading-snug font-normal break-words shadow-lg">
            <Paragraphs text={text} />
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
