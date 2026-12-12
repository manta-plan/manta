// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useRef, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { LuArrowLeft } from "react-icons/lu";
import { Link } from "wouter";
import { useSessionUser } from "../auth/session";
import { HomeSectionFrame } from "../home/components/home-primitives";
import { MantaLogo } from "../home/components/manta-logo";
import { OnThisPage, type OnThisPageSection } from "./on-this-page";
import policy from "./privacy-policy.md?raw";

/** The anchor id of a section heading, shared by the heading and the "On this page" link. */
function slug(heading: string) {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const firstSection = policy.search(/^## /m);
const intro = policy.slice(0, firstSection);
const body = policy.slice(firstSection);
const sections: OnThisPageSection[] = [...body.matchAll(/^## (.+)$/gm)].map((match) => {
  const title = match[1].trim();
  return { id: slug(title), title };
});

function textOf(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(textOf).join("");
  return "";
}

const textClass = "text-surface-200 text-[14px] leading-relaxed break-words";
const backLinkClass =
  "text-surface-300 hover:bg-surface-700 hover:text-surface-50 flex h-7 w-fit items-center gap-1.5 rounded px-2 text-[12px] font-medium";

const bodyComponents: Components = {
  h1: ({ children }) => <h1 className="text-surface-50 text-[22px] font-semibold">{children}</h1>,
  h2: ({ children }) => {
    const id = slug(textOf(children));
    const gap = id === sections[0]?.id ? "" : "mt-10 ";
    return (
      <h2 id={id} className={`${gap}text-surface-50 mb-3 scroll-mt-8 text-[16px] font-semibold`}>
        {children}
      </h2>
    );
  },
  p: ({ children }) => <p className={`mb-3 ${textClass}`}>{children}</p>,
  ul: ({ children }) => (
    <ul className={`marker:text-surface-500 mb-3 list-disc space-y-1.5 pl-5 ${textClass}`}>
      {children}
    </ul>
  ),
  li: ({ children }) => <li>{children}</li>,
  strong: ({ children }) => <strong className="text-surface-50 font-semibold">{children}</strong>,
  a: ({ href, children }) => {
    const isExternal = href !== undefined && /^https?:/.test(href);
    return (
      <a
        href={href}
        className="text-surface-50 decoration-surface-500 hover:decoration-surface-50 break-words underline underline-offset-2"
        {...(isExternal && { target: "_blank", rel: "noopener noreferrer" })}
      >
        {children}
      </a>
    );
  },
};

const introComponents: Components = {
  ...bodyComponents,
  p: ({ children }) => <p className="text-surface-400 mt-0.5 text-[12px]">{children}</p>,
};

export function PrivacyPage() {
  const isSignedIn = useSessionUser() !== null;
  const scrollRootRef = useRef<HTMLElement>(null);
  const backHref = isSignedIn ? "/" : "/login";
  const backLabel = isSignedIn ? "Projects" : "Sign in";

  return (
    <div className="bg-surface-900 flex h-svh w-full flex-col">
      <header className="border-surface-600 bg-surface-800 flex h-11 shrink-0 items-center justify-between border-b px-4">
        <MantaLogo />
        <Link href={backHref} className={backLinkClass}>
          <LuArrowLeft size={14} aria-hidden="true" />
          {backLabel}
        </Link>
      </header>
      <main ref={scrollRootRef} className="flex-1 overflow-y-auto scroll-smooth">
        <HomeSectionFrame maxWidthClassName="max-w-6xl">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={introComponents} skipHtml>
            {intro}
          </ReactMarkdown>
          <div className="border-surface-700 mt-6 mb-8 border-t" />
          <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_14rem] lg:gap-12">
            <OnThisPage sections={sections} scrollRootRef={scrollRootRef} />
            <div className="min-w-0 lg:col-start-1 lg:row-start-1">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={bodyComponents} skipHtml>
                {body}
              </ReactMarkdown>
              <Link href={backHref} className={`mt-12 ${backLinkClass}`}>
                {isSignedIn ? "Return to Projects" : "Return to Sign In"}
              </Link>
            </div>
          </div>
        </HomeSectionFrame>
      </main>
    </div>
  );
}
