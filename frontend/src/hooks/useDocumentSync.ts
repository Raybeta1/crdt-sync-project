import { useEffect, useRef, useState } from 'react';
import { applyOperations } from '../crdt';
import type { CrdtState, Op } from '../types';

export type ConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting';

type AiStatus = 'idle' | 'thinking';

interface PendingOperation {
  messageId: string;
  operation: Op;
}

interface DocumentInfo {
  id: string;
  title: string;
}

function getWebSocketUrl(): string {
  const configuredUrl = import.meta.env.VITE_WS_URL?.trim();

  if (configuredUrl) {
    return configuredUrl;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';

  if (import.meta.env.DEV) {
    return `${protocol}//${window.location.hostname}:3000/ws`;
  }

  return `${protocol}//${window.location.host}/ws`;
}

export function useDocumentSync() {
  const [connectionState, setConnectionState] =
    useState<ConnectionState>('connecting');
  const [documentState, setDocumentState] = useState<CrdtState>({
    blocks: [],
  });
  const [documentInfo, setDocumentInfo] = useState<DocumentInfo | null>(null);
  const [onlineCount, setOnlineCount] = useState(1);
  const [aiStatus, setAiStatus] = useState<AiStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [pendingOperationCount, setPendingOperationCount] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const pendingOperationsRef = useRef<PendingOperation[]>([]);
  const bufferedRemoteOperationsRef = useRef<Op[]>([]);

  useEffect(() => {
    let shouldReconnect = true;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const sendPendingOperation = (
      ws: WebSocket,
      pending: PendingOperation
    ) => {
      ws.send(
        JSON.stringify({
          type: 'op',
          messageId: pending.messageId,
          op: pending.operation,
        })
      );
    };

    const connect = () => {
      setConnectionState(reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        setConnectionState('connected');
        setError(null);
        reconnectAttempt = 0;
      };

      ws.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data));

          if (message.type === 'init') {
            let restoredState = message.state as CrdtState;
            const operations = pendingOperationsRef.current.map(
              (pending) => pending.operation
            );
            const result = applyOperations(restoredState, operations);
            restoredState = result.state;
            bufferedRemoteOperationsRef.current = result.pending;
            setDocumentState(restoredState);
            setDocumentInfo(message.document ?? null);

            for (const pending of pendingOperationsRef.current) {
              sendPendingOperation(ws, pending);
            }
            return;
          }

          if (message.type === 'op') {
            setDocumentState((currentState) => {
              const result = applyOperations(currentState, [
                ...bufferedRemoteOperationsRef.current,
                message.op as Op,
              ]);
              bufferedRemoteOperationsRef.current = result.pending;
              return result.state;
            });
            return;
          }

          if (message.type === 'op_ack') {
            pendingOperationsRef.current = pendingOperationsRef.current.filter(
              (pending) => pending.messageId !== message.messageId
            );
            setPendingOperationCount(pendingOperationsRef.current.length);
            return;
          }

          if (message.type === 'presence') {
            setOnlineCount(Math.max(1, Number(message.connections) || 1));
            return;
          }

          if (message.type === 'ai_status') {
            setAiStatus(message.status === 'thinking' ? 'thinking' : 'idle');
            return;
          }

          if (message.type === 'ai_error' || message.type === 'server_error') {
            setAiStatus('idle');
            setError(
              typeof message.message === 'string'
                ? message.message
                : 'The server reported an unexpected error.'
            );
          }
        } catch {
          setError('Received an invalid message from the sync server.');
        }
      };

      ws.onerror = () => ws.close();

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }

        setConnectionState('reconnecting');
        setAiStatus('idle');

        if (!shouldReconnect) {
          return;
        }

        const delay = Math.min(750 * 2 ** reconnectAttempt, 10_000);
        reconnectAttempt += 1;
        reconnectTimer = setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      shouldReconnect = false;

      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }

      wsRef.current?.close();
    };
  }, []);

  const sendOperation = (operation: Op) => {
    const pending: PendingOperation = {
      messageId: crypto.randomUUID(),
      operation,
    };
    pendingOperationsRef.current.push(pending);
    setPendingOperationCount(pendingOperationsRef.current.length);

    setDocumentState((currentState) =>
      applyOperations(currentState, [operation]).state
    );

    const ws = wsRef.current;

    if (ws?.readyState === WebSocket.OPEN) {
      sendOperationMessage(ws, pending);
    }
  };

  const sendOperationMessage = (ws: WebSocket, pending: PendingOperation) => {
    ws.send(
      JSON.stringify({
        type: 'op',
        messageId: pending.messageId,
        op: pending.operation,
      })
    );
  };

  const requestAiEdit = (instruction: string) => {
    const ws = wsRef.current;

    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError('Reconnect before requesting an AI contribution.');
      return;
    }

    setError(null);
    setAiStatus('thinking');
    ws.send(JSON.stringify({ type: 'ai_request', instruction }));
  };

  return {
    isConnected: connectionState === 'connected',
    connectionState,
    documentState,
    documentInfo,
    onlineCount,
    sendOperation,
    requestAiEdit,
    aiStatus,
    error,
    clearError: () => setError(null),
    pendingOperationCount,
  };
}
