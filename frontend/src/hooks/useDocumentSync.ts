import { useEffect, useRef, useState } from 'react';
import type {
  BlockId,
  CrdtState,
  Op,
} from '../types';

type AiStatus = 'idle' | 'thinking';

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

  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const ws = new WebSocket(
      'ws://localhost:3000'
    );

    wsRef.current = ws;

    ws.onopen = () => {
      setIsConnected(true);
    };

    ws.onclose = () => {
      setIsConnected(false);
      setAiStatus('idle');
    };

    ws.onerror = () => {
      setAiError('WebSocket connection failed.');
    };

    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);

      if (message.type === 'init') {
        setDocumentState(message.state);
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

    return () => {
      ws.close();
    };
  }, []);

  const sendOperation = (operation: Op) => {
    if (
      wsRef.current?.readyState !==
      WebSocket.OPEN
    ) {
      return;
    }

    setDocumentState((currentState) =>
      applyOperation(currentState, operation)
    );

    wsRef.current.send(
      JSON.stringify({
        type: 'op',
        op: operation,
      })
    );
  };

  const requestAiEdit = (
    instruction: string
  ) => {
    if (
      wsRef.current?.readyState !==
      WebSocket.OPEN
    ) {
      setAiError('The editor is disconnected.');
      return;
    }

    setAiError(null);

    wsRef.current.send(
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
  };
}