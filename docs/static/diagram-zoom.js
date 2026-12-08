/*
 * SPDX-FileCopyrightText: Manta contributors
 *
 * SPDX-License-Identifier: Apache-2.0
 */

const MAX_SCALE = 5;
/* Panzoom reports a starting scale a fraction above 1, from rounding the size of the image. */
const ZOOMED_FROM = 1.01;

function control(tag, text, label) {
  const element = document.createElement(tag);
  element.className = "md-button";
  element.textContent = text;
  element.setAttribute("aria-label", label);
  element.title = label;
  if (tag === "button") element.type = "button";
  return element;
}

function addZoom(image) {
  if (image.closest(".diagram-zoom")) return;

  const frame = document.createElement("div");
  frame.className = "diagram-zoom";
  const stage = document.createElement("div");
  stage.className = "diagram-zoom__stage";
  image.replaceWith(frame);
  stage.append(image);
  frame.append(stage);

  /* A touch at the starting size scrolls the page, so panning starts only once the reader has zoomed in. */
  const panzoom = Panzoom(image, {
    maxScale: MAX_SCALE,
    minScale: 1,
    contain: "outside",
    panOnlyWhenZoomed: true,
    touchAction: "auto",
    cursor: "default",
  });

  const zoomIn = control("button", "+", "Zoom in");
  const zoomOut = control("button", "−", "Zoom out");
  const reset = control("button", "Reset", "Reset the zoom");
  const open = control("a", "Open", "Open the diagram in a new tab");
  open.href = image.currentSrc || image.src;
  open.target = "_blank";
  open.rel = "noopener";
  zoomIn.addEventListener("click", () => panzoom.zoomIn());
  zoomOut.addEventListener("click", () => panzoom.zoomOut());
  reset.addEventListener("click", () => panzoom.reset());

  const controls = document.createElement("div");
  controls.className = "diagram-zoom__controls";
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Zoom the diagram");
  controls.append(zoomOut, zoomIn, reset, open);
  frame.append(controls);

  function update(scale) {
    const zoomed = scale > ZOOMED_FROM;
    panzoom.setOptions({ touchAction: zoomed ? "none" : "auto", cursor: zoomed ? "grab" : "default" });
    zoomOut.disabled = !zoomed;
    reset.disabled = !zoomed;
    zoomIn.disabled = scale >= MAX_SCALE;
  }
  image.addEventListener("panzoomchange", (event) => update(event.detail.scale));
  update(1);

  /* A plain wheel scrolls the page. A pinch on a trackpad arrives as a wheel event with the Ctrl key set. */
  stage.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || event.metaKey) panzoom.zoomWithWheel(event);
    },
    { passive: false },
  );
}

document$.subscribe(() => document.querySelectorAll("img.diagram").forEach(addZoom));
