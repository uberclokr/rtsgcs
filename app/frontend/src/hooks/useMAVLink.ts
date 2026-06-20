"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { pruneStale, unitsReducer, type UnitsState, type WsMessage } from "@/lib/units";
import { orderStatusReducer, type OrderStatusState } from "@/lib/orders";

const STALE_TTL_MS = 5000; // drop a unit if no telemetry for 5s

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
      ws.onopen = () => setConnected(true);
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as WsMessage;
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

  return { units, orderStatus, connected, sendOrder };
}
