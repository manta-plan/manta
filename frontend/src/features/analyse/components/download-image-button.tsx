// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { LuImageDown } from "react-icons/lu";
import { useMap } from "react-map-gl/maplibre";
import { mapFigure, type Figure } from "../../project/lib/figure";
import { downloadFile } from "../lib/download-file";
import { figureImage, waitUntil } from "../lib/figure-image";
import { showToast } from "../../../utils/toasts";
import { ElementIconButton } from "./element-icon-button";

interface Shown {
  title: string;
  subtitle: string;
  fileName: string;
  figures: Figure[];
  /** Newer data is on its way, so the chart may not match its title yet. */
  isRefreshing: boolean;
}

/** Saves what the element shows once it has settled, or says why it could not. Silent once the element is gone. */
async function saveImage(latest: RefObject<Shown>, bodyRef: RefObject<HTMLElement | null>) {
  const { title } = latest.current;
  try {
    const isSettled = await waitUntil(() => {
      const { figures, isRefreshing } = latest.current;
      return (
        !bodyRef.current ||
        (!isRefreshing && figures.length > 0 && figures.every((figure) => figure.isReady()))
      );
    });
    const body = bodyRef.current;
    if (!body) return;
    if (!isSettled) {
      showToast({
        title: `“${title}” is still loading`,
        description: "Wait until it has finished, then download the image again.",
      });
      return;
    }
    const shown = latest.current;
    const image = await figureImage({ ...shown, body });
    if (bodyRef.current === body) downloadFile(shown.fileName, image);
  } catch {
    if (!bodyRef.current) return;
    showToast({
      title: `Couldn't save an image of “${title}”`,
      description: "Try again, or take a screenshot instead.",
    });
  }
}

/** Downloads the element as a PNG. Absent while the element draws no chart or map. */
export function DownloadImageButton({
  figures: charts,
  bodyRef,
  ...shown
}: Shown & { bodyRef: RefObject<HTMLElement | null> }) {
  const { default: map } = useMap();
  const figures = map ? [...charts, mapFigure(map.getMap())] : charts;
  const [isSaving, setSaving] = useState(false);
  const latest = useRef<Shown>({ ...shown, figures });
  useLayoutEffect(() => {
    latest.current = { ...shown, figures };
  });
  if (figures.length === 0) return null;

  const save = async () => {
    if (isSaving) return;
    setSaving(true);
    await saveImage(latest, bodyRef);
    setSaving(false);
  };
  return (
    <ElementIconButton
      icon={LuImageDown}
      label={isSaving ? "Saving image…" : "Download image"}
      ariaLabel={`${isSaving ? "Saving" : "Download"} image of ${shown.title}`}
      onClick={() => void save()}
    />
  );
}
