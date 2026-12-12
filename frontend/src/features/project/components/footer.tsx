// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuWifi, LuWifiOff, LuLoaderCircle, LuCloud, LuCircleUser } from "react-icons/lu";
import { useSessionUser } from "../../auth/session";
import { useAppStore } from "../../home/store";
import { useProjectStore } from "../store/project-store";
import { ProgressIndicator } from "./progress-indicator";
import { useProgressStore } from "../lib/record-server/progress";
import { useWorkspaceView } from "../lib/use-workspace-view";

function ConnectionButton() {
  const connectionStatus = useProjectStore((s) => s.connectionStatus);
  const reconnect = useProjectStore((s) => s.reconnect);

  if (connectionStatus === "connecting") {
    return (
      <div className="flex items-center gap-1">
        <LuLoaderCircle size={11} className="animate-spin" />
        <span>Connecting…</span>
      </div>
    );
  }
  const connected = connectionStatus === "connected";
  return (
    <button
      type="button"
      onClick={reconnect}
      title="Reconnect to the datarecord session"
      className={`flex cursor-pointer items-center gap-1 hover:underline ${connected ? "text-ok-500" : "text-danger-500"}`}
    >
      {connected ? <LuWifi size={11} /> : <LuWifiOff size={11} />}
      <span>{connected ? "Connected" : "Disconnected – Reconnect"}</span>
    </button>
  );
}

function formatCoord(v: number) {
  return v.toFixed(5);
}

export function Footer() {
  const cursorPosition = useProjectStore((s) => s.cursorPosition);
  const viewState = useProjectStore((s) => s.viewState);
  const statusMessage = useAppStore((s) => s.statusMessage);
  const footerHint = useProjectStore((s) => s.footerHint);
  const username = useSessionUser()?.username;
  const calls = useProgressStore((s) => s.calls);

  const mainView = useWorkspaceView().isMapShown ? "map" : "blank";

  return (
    <footer className="border-surface-600 bg-surface-800 text-surface-400 flex min-h-6 shrink-0 flex-wrap items-center justify-between gap-x-4 border-t px-3 text-[11px]">
      <div className="flex min-w-0 items-center gap-4">
        <div className="flex items-center gap-1.5">
          <LuCircleUser size={12} />
          <span>{username}</span>
        </div>
        <span className="text-surface-600">|</span>
        <div className="flex items-center gap-1.5">
          <LuCloud size={12} className="shrink-0" />
          <span>MVP hosting has limited capacity. Pages may load slowly and runs may queue.</span>
        </div>
      </div>
      {statusMessage && <span role="status">{statusMessage}</span>}
      <div className="flex min-w-0 items-center gap-4">
        {footerHint && (
          <>
            <span className="truncate" title={footerHint}>
              {footerHint}
            </span>
            <span className="text-surface-600">|</span>
          </>
        )}
        {mainView === "map" ? (
          <>
            <span>
              Lon/Lat:{" "}
              <span className="text-surface-200 font-mono">
                {cursorPosition
                  ? `${formatCoord(cursorPosition.lng)}, ${formatCoord(cursorPosition.lat)}`
                  : "—"}
              </span>
            </span>
            <span className="text-surface-600">|</span>
            <span>
              Zoom: <span className="text-surface-200 font-mono">{viewState.zoom.toFixed(2)}</span>
            </span>
            <span className="text-surface-600">|</span>
            <span>
              CRS: <span className="text-surface-200 font-mono">EPSG:3857</span>
            </span>
          </>
        ) : null}
        {mainView !== "blank" && <span className="text-surface-600">|</span>}
        <ProgressIndicator calls={Object.values(calls)} />
        <ConnectionButton />
      </div>
    </footer>
  );
}
