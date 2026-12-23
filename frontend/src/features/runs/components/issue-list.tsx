// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { withInlineCode } from "../../../components/inline-code";
import type { PlaybookIssue } from "../../../utils/playbookTypes";
import { toSentence } from "../../../utils/text";

type IssueListProps = {
  issues: PlaybookIssue[];
  /** Whether the list sits in the panel of the step, which then goes without its name. */
  isInStep?: boolean;
  className?: string;
};

/** Issues that no field shows, if any, each after the step and the input or setting it is about. */
export function IssueList({ issues, isInStep = false, className = "" }: IssueListProps) {
  if (issues.length === 0) {
    return null;
  }

  return (
    <div className={`text-[12px] text-red-300 ${className}`} role="alert">
      <ul className="list-disc pl-5">
        {issues.map((issue, index) => {
          const step = isInStep ? [] : (issue.step_path?.split("/") ?? []);
          const subject = [...step, ...(issue.input_path ?? issue.setting_path ?? [])].join(" › ");

          return (
            <li key={`${issue.code}:${index}`}>
              {subject === "" ? null : <span className="font-semibold">{subject}: </span>}
              {withInlineCode(toSentence(issue.message))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
