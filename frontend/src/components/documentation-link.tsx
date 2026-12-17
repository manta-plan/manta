// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Toolbar } from "@base-ui/react/toolbar";
import { LuBookOpen } from "react-icons/lu";

export const DOCUMENTATION_URL = "https://manta-plan.readthedocs.io/en/latest/";
export const COMMUNITY_URL = "https://community.manta-plan.org/";

export function DocumentationLink({ inToolbar = false }: { inToolbar?: boolean }) {
  const Link = inToolbar ? Toolbar.Link : "a";
  return (
    <Link
      href={DOCUMENTATION_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Documentation"
      title="Documentation"
      data-tour="home-documentation"
      className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 flex h-7 w-7 shrink-0 items-center justify-center rounded"
    >
      <LuBookOpen size={16} aria-hidden="true" />
    </Link>
  );
}
