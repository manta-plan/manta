// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Button } from "@base-ui/react/button";
import { Menu } from "@base-ui/react/menu";
import { useState } from "react";
import { FiChevronDown, FiDownload, FiRefreshCw } from "react-icons/fi";
import { formatFileSize } from "../../project/lib/file-import";
import { createRunStepDebugFilesLink } from "../api";
import { getDebugFilesState, toMessage } from "../run-draft";
import type { RunDebugFilesListing, RunStep } from "../types";

const buttonClassName =
  "border-surface-600 text-surface-200 hover:bg-surface-700 data-[popup-open]:bg-surface-700 focus-visible:outline-accent-400 inline-flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[12px] font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[disabled]:hover:bg-transparent";

const itemClassName =
  "data-[highlighted]:bg-surface-700 data-[disabled]:text-surface-500 flex cursor-default items-center gap-2 px-3 py-1.5 outline-none";

type RunDebugFilesProps = {
  runId: string;
  step: RunStep;
  listing: RunDebugFilesListing | undefined;
};

export function RunDebugFiles({ runId, step, listing }: RunDebugFilesProps) {
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const state = getDebugFilesState(step, listing);
  const label = `Debug files of ${step.name}`;
  const content = (
    <>
      <FiDownload className="size-3" aria-hidden="true" />
      Debug files
      <FiChevronDown className="size-3" aria-hidden="true" />
    </>
  );

  if (state.files === null) {
    return (
      <Button
        aria-expanded={false}
        aria-label={label}
        className={buttonClassName}
        disabled
        focusableWhenDisabled
        title={state.reason}
      >
        {content}
      </Button>
    );
  }

  const files = state.files;

  async function download(key: string, name: string | null) {
    setDownloading(key);
    setError(null);

    try {
      const { url } = await createRunStepDebugFilesLink(runId, step.name, name);
      const link = document.createElement("a");
      link.href = url;
      link.download = "";
      link.click();
    } catch (caught) {
      setError(toMessage(caught, "Failed to download the file."));
    } finally {
      setDownloading(null);
    }
  }

  return (
    <Menu.Root>
      <Menu.Trigger aria-label={label} className={buttonClassName}>
        {content}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" className="z-50 outline-none" sideOffset={4}>
          <Menu.Popup className="border-surface-600 bg-surface-800 text-surface-100 w-72 max-w-[90vw] rounded-md border py-1 font-sans text-[12px] shadow-2xl shadow-black/50 outline-none">
            <Menu.Item
              className={itemClassName}
              closeOnClick={false}
              disabled={downloading !== null}
              onClick={() => void download("all", null)}
            >
              {downloading === "all" ? (
                <FiRefreshCw className="size-3 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <FiDownload className="size-3 shrink-0" aria-hidden="true" />
              )}
              <span className="font-medium">Download all</span>
            </Menu.Item>
            <Menu.Separator className="bg-surface-600 my-1 h-px" />
            {files.map((file) => (
              <Menu.Item
                aria-label={`Download ${file.name}`}
                className={itemClassName}
                closeOnClick={false}
                disabled={downloading !== null}
                key={file.name}
                onClick={() => void download(`file:${file.name}`, file.name)}
              >
                {downloading === `file:${file.name}` ? (
                  <FiRefreshCw className="size-3 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <FiDownload className="size-3 shrink-0" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate font-mono" title={file.name}>
                  {file.name}
                </span>
                <span className="text-surface-400 shrink-0 text-[11px]">
                  {formatFileSize(file.size)}
                </span>
              </Menu.Item>
            ))}
            {error === null ? null : (
              <p className="px-3 py-1.5 text-red-300" role="alert">
                {error}
              </p>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
