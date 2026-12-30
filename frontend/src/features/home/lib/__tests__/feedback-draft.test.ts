// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { handleFeedbackShortcut } from "../feedback-draft";

describe("feedback shortcut", () => {
  const shortcut = {
    key: "Enter",
    ctrlKey: true,
    metaKey: false,
    isComposing: false,
    repeat: false,
  };

  it("submits once when Ctrl+Enter is held and leaves an unavailable form alone", () => {
    const form = { requestSubmit: vi.fn() };
    const event = { ...shortcut, preventDefault: vi.fn() };
    handleFeedbackShortcut(event, form);
    handleFeedbackShortcut({ ...event, repeat: true }, form);
    handleFeedbackShortcut(event, null);
    expect(form.requestSubmit).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledTimes(3);
  });

  it("submits once with Command+Enter", () => {
    const form = { requestSubmit: vi.fn() };
    const event = { ...shortcut, ctrlKey: false, metaKey: true, preventDefault: vi.fn() };
    handleFeedbackShortcut(event, form);
    expect(form.requestSubmit).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it.each([{ ctrlKey: false }, { isComposing: true }, { key: "a" }])(
    "preserves ordinary typing with %o",
    (keys) => {
      const form = { requestSubmit: vi.fn() };
      const event = { ...shortcut, ...keys, preventDefault: vi.fn() };
      handleFeedbackShortcut(event, form);
      expect(form.requestSubmit).not.toHaveBeenCalled();
      expect(event.preventDefault).not.toHaveBeenCalled();
    },
  );
});
