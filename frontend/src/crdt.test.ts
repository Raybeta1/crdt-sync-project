import { describe, expect, it } from 'vitest';
import { applyOperations } from './crdt';
import type { Op } from './types';

const insertA: Op = {
  type: 'insert',
  block: {
    id: { agentId: 'agent', seq: 0 },
    text: 'A',
    isDeleted: false,
    parentId: null,
  },
};

const insertB: Op = {
  type: 'insert',
  block: {
    id: { agentId: 'agent', seq: 1 },
    text: 'B',
    isDeleted: false,
    parentId: insertA.block.id,
  },
};

describe('browser CRDT reducer', () => {
  it('releases an insert after its missing parent arrives', () => {
    const firstPass = applyOperations({ blocks: [] }, [insertB]);
    expect(firstPass.pending).toEqual([insertB]);

    const secondPass = applyOperations(firstPass.state, [
      ...firstPass.pending,
      insertA,
    ]);

    expect(secondPass.pending).toEqual([]);
    expect(secondPass.state.blocks.map((block) => block.text).join('')).toBe('AB');
  });

  it('applies an early delete after the matching insert', () => {
    const removeA: Op = {
      type: 'delete',
      block: { ...insertA.block, isDeleted: true },
    };
    const result = applyOperations({ blocks: [] }, [removeA, insertA]);

    expect(result.pending).toEqual([]);
    expect(result.state.blocks[0].isDeleted).toBe(true);
  });

  it('places a new same-agent sibling at the cursor', () => {
    const insertX: Op = {
      type: 'insert',
      block: {
        id: { agentId: 'agent', seq: 2 },
        text: 'X',
        isDeleted: false,
        parentId: insertA.block.id,
      },
    };
    const result = applyOperations({ blocks: [] }, [insertA, insertB, insertX]);

    expect(result.state.blocks.map((block) => block.text).join('')).toBe('AXB');
  });
});
