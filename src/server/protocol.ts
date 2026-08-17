import type { Block, BlockId, CrdtState, Op } from '../engine/types';

export type ClientMessage =
  | { type: 'op'; messageId: string; op: Op }
  | { type: 'ai_request'; instruction: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBlockId(value: unknown): value is BlockId {
  return (
    isRecord(value) &&
    typeof value.agentId === 'string' &&
    value.agentId.trim().length > 0 &&
    value.agentId.length <= 200 &&
    Number.isSafeInteger(value.seq) &&
    Number(value.seq) >= 0
  );
}

function isBlock(value: unknown): value is Block {
  return (
    isRecord(value) &&
    isBlockId(value.id) &&
    typeof value.text === 'string' &&
    value.text.length <= 100_000 &&
    typeof value.isDeleted === 'boolean' &&
    (value.parentId === null || isBlockId(value.parentId))
  );
}

function isOperation(value: unknown): value is Op {
  if (!isRecord(value) || !isBlock(value.block)) {
    return false;
  }

  return (
    (value.type === 'insert' && !value.block.isDeleted) ||
    (value.type === 'delete' && value.block.isDeleted)
  );
}

export function isCrdtState(value: unknown): value is CrdtState {
  return (
    isRecord(value) &&
    Array.isArray(value.blocks) &&
    value.blocks.every(isBlock)
  );
}

export function parseClientMessage(raw: string): ClientMessage {
  let value: unknown;

  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Message must contain valid JSON.');
  }

  if (!isRecord(value)) {
    throw new Error('Message must be a JSON object.');
  }

  if (value.type === 'op') {
    if (
      typeof value.messageId !== 'string' ||
      value.messageId.trim().length === 0 ||
      value.messageId.length > 200 ||
      !isOperation(value.op)
    ) {
      throw new Error('Operation message is invalid.');
    }

    return {
      type: 'op',
      messageId: value.messageId,
      op: value.op,
    };
  }

  if (value.type === 'ai_request') {
    if (typeof value.instruction !== 'string') {
      throw new Error('AI instruction must be a string.');
    }

    const instruction = value.instruction.trim();

    if (instruction.length > 2_000) {
      throw new Error('AI instruction must be 2,000 characters or fewer.');
    }

    return {
      type: 'ai_request',
      instruction: instruction || 'Continue the document naturally.',
    };
  }

  throw new Error('Unsupported message type.');
}
