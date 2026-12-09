// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { formatAmount } from "../lib/format-amount";
import { colourExpression, type MapScale } from "../lib/map-lines";
import { LINE_LAYER_ID, lineRamp, type MapLinesData } from "../lib/use-map-lines";

// The lines a map element draws between locations, coloured by value, and
// their legend.

const ARROW_IMAGE = "custom-line-arrow";

function arrowImage(): ImageData | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 24;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.beginPath();
  context.moveTo(12, 2);
  context.lineTo(20, 20);
  context.lineTo(12, 15);
  context.lineTo(4, 20);
  context.closePath();
  context.fillStyle = "#ffffff";
  context.fill();
  return context.getImageData(0, 0, 24, 24);
}

/** The arrow icon, drawn again whenever a new basemap style drops it. */
function useArrowImage() {
  const { current: reference } = useMap();
  useEffect(() => {
    const map = reference?.getMap();
    if (!map) return;
    const add = () => {
      const image = arrowImage();
      if (image && !map.hasImage(ARROW_IMAGE)) map.addImage(ARROW_IMAGE, image, { sdf: true });
    };
    add();
    map.on("styleimagemissing", add);
    return () => {
      map.off("styleimagemissing", add);
    };
  }, [reference]);
}

export function MapLineLayers({
  data,
  scale,
  dark,
}: {
  data: MapLinesData;
  scale: MapScale;
  dark: boolean;
}) {
  useArrowImage();
  return (
    <>
      <Source id="custom-lines" type="geojson" data={data.lines}>
        <Layer
          id={LINE_LAYER_ID}
          type="line"
          layout={{ "line-cap": "round" }}
          paint={{
            "line-color": colourExpression("value", data.domain, lineRamp(scale)) as never,
            "line-width": ["get", "width"],
            "line-opacity": 0.9,
          }}
        />
      </Source>
      <Source id="custom-line-arrows" type="geojson" data={data.arrows}>
        <Layer
          id="custom-line-arrows"
          type="symbol"
          layout={{
            "icon-image": ARROW_IMAGE,
            "icon-rotate": ["get", "bearing"],
            "icon-rotation-alignment": "map",
            "icon-allow-overlap": true,
            "icon-size": 0.6,
          }}
          paint={{ "icon-color": dark ? "#f1f5f9" : "#1e293b" }}
        />
      </Source>
      <Source id="custom-line-ends" type="geojson" data={data.ends}>
        <Layer
          id="custom-line-ends"
          type="circle"
          paint={{
            "circle-radius": 3,
            "circle-color": dark ? "#f1f5f9" : "#1e293b",
            "circle-stroke-color": dark ? "#0f172a" : "#ffffff",
            "circle-stroke-width": 1,
          }}
        />
      </Source>
    </>
  );
}

export function MapLineLegend({
  data,
  scale,
  label,
  unit,
}: {
  data: MapLinesData;
  scale: MapScale;
  label: string;
  unit: string;
}) {
  const [low, high] = data.domain;
  return (
    <div>
      <div className="text-surface-400 truncate text-[10px] font-medium tracking-wide uppercase">
        {label} [{unit}]
      </div>
      <div
        className="mt-1 h-2 rounded-sm"
        style={{ background: `linear-gradient(to right, ${lineRamp(scale).join(", ")})` }}
      />
      <div className="text-surface-400 mt-0.5 flex justify-between text-[10px] tabular-nums">
        <span>{formatAmount(low)}</span>
        <span>{formatAmount(high)}</span>
      </div>
    </div>
  );
}
