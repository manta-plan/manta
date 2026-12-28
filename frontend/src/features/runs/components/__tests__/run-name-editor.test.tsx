// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunNameEditor, RunNameForm } from "../run-name-editor";

/** The markup of the form a run is renamed in, with nothing wrong and nothing in flight. */
function form(props: Partial<Parameters<typeof RunNameForm>[0]> = {}) {
  return renderToStaticMarkup(
    <RunNameForm
      error={null}
      isSaving={false}
      onCancel={() => {}}
      onChange={() => {}}
      onSave={() => {}}
      text="Base case"
      {...props}
    />,
  );
}

/** The value of `attribute` on the first `tag` of `markup`. */
function attribute(markup: string, tag: string, name: string) {
  const element = new RegExp(`<${tag}\\b[^>]*>`).exec(markup)?.[0] ?? "";
  return new RegExp(`\\b${name}="([^"]*)"`).exec(element)?.[1];
}

describe("RunNameEditor", () => {
  it("shows the title with a pencil that names the run it renames", () => {
    const markup = renderToStaticMarkup(
      <RunNameEditor fallback="Dispatch" name="Base case" runId="r1">
        <h1>Base case</h1>
      </RunNameEditor>,
    );

    expect(markup).toContain("<h1>Base case</h1>");
    expect(markup).toContain('aria-label="Rename Base case"');
    expect(markup, "the input shows only once the pencil is pressed").not.toContain("<input");
  });

  it("names a run that was never renamed by its fallback", () => {
    const markup = renderToStaticMarkup(
      <RunNameEditor fallback="Dispatch" name={null} runId="r1">
        <h1>Dispatch</h1>
      </RunNameEditor>,
    );

    expect(markup).toContain('aria-label="Rename Dispatch"');
  });
});

describe("RunNameForm", () => {
  it("labels the input and fills it with the name", () => {
    const markup = form();

    expect(markup).toContain(">Run name</label>");
    expect(
      attribute(markup, "label", "for"),
      "the label is the input's, so a screen reader names it",
    ).toBe(attribute(markup, "input", "id"));
    expect(attribute(markup, "input", "value")).toBe("Base case");
    expect(attribute(markup, "input", "aria-invalid")).toBe("false");
    expect(markup).not.toContain('role="alert"');
  });

  it("saves from the keyboard and from a button: the input sits in a form with a submit", () => {
    const markup = form();

    expect(markup).toMatch(/^<form\b/);
    expect(markup).toContain('aria-label="Save run name"');
    expect(markup).toMatch(/<button[^>]*type="submit"/);
    expect(markup).toContain('aria-label="Cancel renaming the run"');
  });

  it("announces why a name was not saved, and ties the message to the input", () => {
    const message = "A run name can be at most 128 characters long; this one has 129.";
    const markup = form({ error: message });

    expect(markup).toMatch(new RegExp(`<p[^>]*role="alert"[^>]*>${message}</p>`));
    expect(attribute(markup, "input", "aria-invalid")).toBe("true");
    expect(attribute(markup, "input", "aria-describedby")).toBe(attribute(markup, "p", "id"));
  });

  it("lets the name be read but not changed while it is saved", () => {
    const markup = form({ isSaving: true });

    expect(markup).toMatch(/<input[^>]*\breadOnly=""/);
    expect(markup, "a read-only input stays in the tab order, a disabled one does not").not.toMatch(
      /<input[^>]*\bdisabled/,
    );
    expect(markup.match(/<button[^>]*\bdisabled=""/g), "Save and Cancel both wait").toHaveLength(2);
    expect(markup).toContain('aria-label="Saving the run name..."');
  });
});
