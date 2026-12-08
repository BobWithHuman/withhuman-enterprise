import type { EngineMode } from "@/api/types";
import type { ViewerBridgeMessage, ViewerRecordData } from "./types";

declare global {
  interface Window {
    __whRecordSend?: (m: ViewerBridgeMessage) => void;
  }
}

export interface ViewerBridgeHandlers {
  onOpenSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onChangeMode: (mode: EngineMode) => void;
  onOpenSettings: () => void;
  onOpenDevice?: (clientId: string) => void;
}

/**
 * Installs `window.__whRecordSend` so every action in `langflow.html`'s top bar (`EngineMenu`),
 * left sidebar (`SessionSidebar`), and right panel (`RecordPanel`) executes against `withhuman-core-1.0.11`.
 */
export function attachViewerBridge(handlers: ViewerBridgeHandlers): () => void {
  window.__whRecordSend = (m: ViewerBridgeMessage) => {
    if (!m?.do) return;
    if (m.do === "open" && m.id) {
      handlers.onOpenSession(m.id);
    } else if (m.do === "delete" && m.id) {
      handlers.onDeleteSession(m.id);
    } else if (m.do === "mode" && (m.mode === "enforce" || m.mode === "shadow" || m.mode === "record")) {
      handlers.onChangeMode(m.mode);
    } else if (m.do === "settings" || m.do === "setup") {
      handlers.onOpenSettings();
    } else if (m.do === "device" && m.client && handlers.onOpenDevice) {
      handlers.onOpenDevice(m.client);
    }
  };
  return () => {
    delete window.__whRecordSend;
  };
}

export function renderToViewerFrame(iframe: HTMLIFrameElement | null, data: ViewerRecordData): void {
  const win = iframe?.contentWindow as (Window & { WHRecord?: { render: (d: ViewerRecordData) => void } }) | null | undefined;
  win?.WHRecord?.render(data);
}
