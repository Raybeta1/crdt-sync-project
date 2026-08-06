import { useEffect, useRef, useState } from 'react';
import type {
  BlockId,
  CrdtState,
  Op,
} from '../types';

type AiStatus = 'idle' | 'thinking';

interface PendingOperation {
  messageId: string;
  operation: Op;
}

function sameId(first: BlockId, second: BlockId) {
  return (
    first.agentId === second.agentId &&
    first.seq === second.seq
  );
}

function applyOperation(
  state: CrdtState,
  operation: Op
): CrdtState {
  if (operation.type === 'insert') {
    const alreadyExists = state.blocks.some(
      (block) =>
        sameId(block.id, operation.block.id)
    );

    if (alreadyExists) {
      return state;
    }

    const blocks = [...state.blocks];

    if (operation.block.parentId === null) {
      blocks.unshift(operation.block);
    } else {
      const parentIndex = blocks.findIndex(
        (block) =>
          sameId(
            block.id,
            operation.block.parentId!
          )
      );

      if (parentIndex === -1) {
        return state;
      }

      blocks.splice(
        parentIndex + 1,
        0,
        operation.block
      );
    }

    return { blocks };
  }

  return {
    blocks: state.blocks.map((block) =>
      sameId(block.id, operation.block.id)
        ? { ...block, isDeleted: true }
        : block
    ),
  };
}

export function useDocumentSync() {
  const [isConnected, setIsConnected] =
    useState(false);

  const [documentState, setDocumentState] =
    useState<CrdtState>({
      blocks: [],
    });

  const [aiStatus, setAiStatus] =
    useState<AiStatus>('idle');

  const [aiError, setAiError] =
    useState<string | null>(null);

  const [
    pendingOperationCount,
    setPendingOperationCount,
  ] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);

  const pendingOperationsRef = useRef<
    PendingOperation[]
  >([]);

  useEffect(() => {
    let shouldReconnect = true;

    let reconnectAttempt = 0;

    let reconnectTimer:
      | ReturnType<typeof setTimeout>
      | null = null;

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
      const ws = new WebSocket(
        'ws://localhost:3000'
      );

      wsRef.current = ws;

      ws.onopen = () => {
        setIsConnected(true);
        setAiError(null);
        reconnectAttempt = 0;
      };

      ws.onmessage = (event) => {
        const message = JSON.parse(event.data);

        if (message.type === 'init') {
          let restoredState =
            message.state as CrdtState;

          // Reapply local operations that the server
          // has not acknowledged yet.
          for (
            const pending of
            pendingOperationsRef.current
          ) {
            restoredState = applyOperation(
              restoredState,
              pending.operation
            );
          }

          setDocumentState(restoredState);

          // Resend every unacknowledged operation.
          for (
            const pending of
            pendingOperationsRef.current
          ) {
            sendPendingOperation(
              ws,
              pending
            );
          }

          return;
        }

        if (message.type === 'op') {
          setDocumentState((currentState) =>
            applyOperation(
              currentState,
              message.op
            )
          );

          return;
        }

        if (message.type === 'op_ack') {
          pendingOperationsRef.current =
            pendingOperationsRef.current.filter(
              (pending) =>
                pending.messageId !==
                message.messageId
            );

          setPendingOperationCount(
            pendingOperationsRef.current.length
          );

          return;
        }

        if (message.type === 'ai_status') {
          setAiStatus(
            message.status === 'thinking'
              ? 'thinking'
              : 'idle'
          );

          return;
        }

        if (message.type === 'ai_error') {
          setAiStatus('idle');
          setAiError(message.message);
        }
      };

      ws.onerror = () => {
        ws.close();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }

        setIsConnected(false);
        setAiStatus('idle');

        if (!shouldReconnect) {
          return;
        }

        const delay = Math.min(
          1000 * 2 ** reconnectAttempt,
          10000
        );

        reconnectAttempt += 1;

        reconnectTimer = setTimeout(
          connect,
          delay
        );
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

    pendingOperationsRef.current.push(
      pending
    );

    setPendingOperationCount(
      pendingOperationsRef.current.length
    );

    // Update the local interface immediately,
    // even when there is no connection.
    setDocumentState((currentState) =>
      applyOperation(currentState, operation)
    );

    const ws = wsRef.current;

    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'op',
          messageId: pending.messageId,
          op: pending.operation,
        })
      );
    }
  };

  const requestAiEdit = (
    instruction: string
  ) => {
    const ws = wsRef.current;

    if (
      !ws ||
      ws.readyState !== WebSocket.OPEN
    ) {
      setAiError(
        'Reconnect before requesting an AI contribution.'
      );

      return;
    }

    setAiError(null);

    ws.send(
      JSON.stringify({
        type: 'ai_request',
        instruction,
      })
    );
  };

  return {
    isConnected,
    documentState,
    sendOperation,
    requestAiEdit,
    aiStatus,
    aiError,
    pendingOperationCount,
  };
}