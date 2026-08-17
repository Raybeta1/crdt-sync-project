import { describe, expect, it } from 'vitest';
import { isCrdtState, parseClientMessage } from '../server/protocol';

const operation = {
  type: 'insert' as const,
  block: {
    id: { agentId: 'user-a', seq: 0 },
    text: 'A',
    isDeleted: false,
    parentId: null,
  },
};

describe('WebSocket protocol', () => {
  it('parses valid operation messages', () => {
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'op', messageId: 'message-1', op: operation })
      )
    ).toEqual({ type: 'op', messageId: 'message-1', op: operation });
  });

  it('normalizes an empty AI instruction', () => {
    expect(
      parseClientMessage(JSON.stringify({ type: 'ai_request', instruction: ' ' }))
    ).toEqual({
      type: 'ai_request',
      instruction: 'Continue the document naturally.',
    });
  });

  it.each([
    'not-json',
    JSON.stringify({ type: 'unknown' }),
    JSON.stringify({ type: 'op', messageId: '', op: operation }),
    JSON.stringify({ type: 'op', messageId: '   ', op: operation }),
    JSON.stringify({
      type: 'op',
      messageId: 'message-1',
      op: { ...operation, block: { ...operation.block, text: 42 } },
    }),
  ])('rejects invalid messages', (message) => {
    expect(() => parseClientMessage(message)).toThrow();
  });

  it('recognizes persisted CRDT state and rejects legacy empty JSON', () => {
    expect(isCrdtState({ blocks: [operation.block] })).toBe(true);
    expect(isCrdtState({})).toBe(false);
  });

  it('rejects whitespace-only agent identifiers', () => {
    const invalidOperation = {
      ...operation,
      block: {
        ...operation.block,
        id: { agentId: '   ', seq: 0 },
      },
    };

    expect(() =>
      parseClientMessage(
        JSON.stringify({
          type: 'op',
          messageId: 'message-1',
          op: invalidOperation,
        })
      )
    ).toThrow('Operation message is invalid.');
  });

  it.each([
    { type: 'insert', isDeleted: true },
    { type: 'delete', isDeleted: false },
  ])('rejects inconsistent $type tombstone flags', ({ type, isDeleted }) => {
    expect(() =>
      parseClientMessage(
        JSON.stringify({
          type: 'op',
          messageId: 'message-1',
          op: {
            type,
            block: { ...operation.block, isDeleted },
          },
        })
      )
    ).toThrow('Operation message is invalid.');
  });
});
