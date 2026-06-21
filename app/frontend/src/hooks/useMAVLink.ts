"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { pruneStale, unitsReducer, type UnitsState, type WsMessage } from "@/lib/units";
import { orderStatusReducer, type OrderStatusState } from "@/lib/orders";
import {
  buildJoinRequest,
  parseOperationMessage,
  type GeoFix,
  type OperationState,
} from "@/lib/operation";

const STALE_TTL_MS = 5000; // drop a unit if no telemetry for 5s
const GEO_TIMEOUT_MS = 5000; // how long to wait for a fix before falling back to the configured base

/**
 * Establish the operation base (ADR-0025): offer the browser's geolocation to the just-opened socket
 * so the first client sets the base. A denial / unavailable / headless context sends a null fix, which
 * the backend reads as "use the configured default" — keeping CI and visual-verify deterministic.
 */
function requestGeolocationJoin(ws: WebSocket): void {
  const send = (fix: GeoFix) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(buildJoinRequest(fix)));
  };
  if (typeof navigator !== "undefined" && navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => send({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => send(null),
      { timeout: GEO_TIMEOUT_MS, maximumAge: Infinity },
    );
  } else {
    send(null);
  }
}

/**
 * Backend WebSocket URL. Uses the host the browser reached this page on, so a LAN viewer dials the
 * server (not their own 127.0.0.1). Override with NEXT_PUBLIC_BACKEND_WS (e.g. ws://10.0.0.5:8000).
 */
export function backendWsUrl(path: string): string {
  const base =
    process.env.NEXT_PUBLIC_BACKEND_WS || `ws://${window.location.hostname}:8000`;
  return `${base}${path}`;
}

/** Owns the single /ws connection: auto-reconnects, folds telemetry into a units map. */
export function useMAVLink(url?: string) {
  const [units, setUnits] = useState<UnitsState>({});
  const [orderStatus, setOrderStatus] = useState<OrderStatusState>({});
  const [operation, setOperation] = useState<OperationState | null>(null);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const sendOrder = useCallback((order: object) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(order));
  }, []);

  useEffect(() => {
    let ws: WebSocket;
    let reconnect: ReturnType<typeof setTimeout>;
    let closed = false;

    const connect = () => {
      ws = new WebSocket(url ?? backendWsUrl("/ws"));
      wsRef.current = ws;
      ws.onopen = () => {
        setConnected(true);
        requestGeolocationJoin(ws); // bootstrap the operation base from this client's geolocation
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as WsMessage;
          const op = parseOperationMessage(msg);
          if (op) setOperation(op);
          setUnits((prev) => unitsReducer(prev, msg, Date.now()));
          setOrderStatus((prev) => orderStatusReducer(prev, msg));
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) reconnect = setTimeout(connect, 2000);
      };
      ws.onerror = () => ws.close();
    };

    connect();
    const pruneTimer = setInterval(
      () => setUnits((prev) => pruneStale(prev, Date.now(), STALE_TTL_MS)),
      1000,
    );
    return () => {
      closed = true;
      clearTimeout(reconnect);
      clearInterval(pruneTimer);
      wsRef.current?.close();
    };
  }, [url]);

  return { units, orderStatus, operation, connected, sendOrder };
}
