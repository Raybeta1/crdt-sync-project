// src/tests/crdt.test.ts

import { describe, it, expect } from 'vitest';
import { CRDT } from '../engine/crdt';

describe('CRDT Engine', () => {
  it('rejects an empty local agent identifier', () => {
    expect(() => new CRDT('   ')).toThrow('Agent ID must not be empty');
  });

  it('rejects invalid sequence numbers in hydrated state', () => {
    expect(
      () =>
        new CRDT('source', {
          blocks: [
            {
              id: { agentId: 'source', seq: -1 },
              text: 'A',
              isDeleted: false,
              parentId: null,
            },
          ],
        })
    ).toThrow('Block sequence must be a non-negative safe integer');
  });

  it('rejects duplicate block IDs in hydrated state', () => {
    const block = {
      id: { agentId: 'source', seq: 0 },
      text: 'A',
      isDeleted: false,
      parentId: null,
    };

    expect(
      () => new CRDT('source', { blocks: [block, { ...block, text: 'B' }] })
    ).toThrow('Hydrated state must not contain duplicate block IDs');
  });

  it('rejects empty local insertions', () => {
    const document = new CRDT('source');

    expect(() => document.localInsert('', null)).toThrow(
      'Inserted text must not be empty'
    );
    expect(document.getState().blocks).toEqual([]);
  });

  it('should apply local inserts and render text', () => {
    const userA = new CRDT('userA');
    const op1 = userA.localInsert('H', null);
    const op2 = userA.localInsert('i', op1.block.id);
    expect(userA.getText()).toBe('Hi');
  });

  it('should sync ops between two users and converge (in-order)', () => {
    const userA = new CRDT('userA');
    const userB = new CRDT('userB');

    const op1 = userA.localInsert('A', null);
    userB.applyOp(op1);

    const op2 = userB.localInsert('B', op1.block.id);
    userA.applyOp(op2);

    expect(userA.getText()).toBe('AB');
    expect(userB.getText()).toBe('AB');
  });

  it('should handle out-of-order ops using the buffer', () => {
    const userA = new CRDT('userA');
    const userB = new CRDT('userB');

    // User A types "A", then "B" (so B's parent is A)
    const op1 = userA.localInsert('A', null);
    const op2 = userA.localInsert('B', op1.block.id);

    // User B receives "B" FIRST. 
    // "B" should go into the buffer because "A" isn't there.
    userB.applyOp(op2);
    expect(userB.getText()).toBe(''); // Should be empty because B is waiting!

    // User B receives "A" SECOND.
    // "A" applies, then pulls "B" out of the buffer.
    userB.applyOp(op1);
    
    expect(userB.getText()).toBe('AB'); // Now it should be correct!
  });

  it('should handle deletes (tombstones)', () => {
    const userA = new CRDT('userA');
    const op1 = userA.localInsert('A', null);
    userA.localInsert('B', op1.block.id);
    userA.localDelete(op1.block.id);
    expect(userA.getText()).toBe('B');
  });

  it('converges when concurrent inserts arrive in different orders', () => {
    const sourceA = new CRDT('agent-a');
    const sourceB = new CRDT('agent-b');
    const first = sourceA.localInsert('A', null);
    const second = sourceB.localInsert('B', null);
    const replicaA = new CRDT('replica-a');
    const replicaB = new CRDT('replica-b');

    replicaA.applyOp(first);
    replicaA.applyOp(second);
    replicaB.applyOp(second);
    replicaB.applyOp(first);

    expect(replicaA.getText()).toBe(replicaB.getText());
    expect(replicaA.getText()).toBe('AB');
  });

  it('buffers a delete that arrives before its insert', () => {
    const source = new CRDT('source');
    const insert = source.localInsert('A', null);
    const remove = source.localDelete(insert.block.id);
    const replica = new CRDT('replica');

    expect(replica.applyOp(remove)).toBe(false);
    expect(replica.applyOpAndCollect(insert)).toEqual([insert, remove]);
    expect(replica.getText()).toBe('');
  });

  it('does not expose mutable internal state', () => {
    const document = new CRDT('source');
    document.localInsert('A', null);
    const snapshot = document.getState();

    snapshot.blocks[0].text = 'mutated';

    expect(document.getText()).toBe('A');
  });

  it('continues an agent sequence when hydrating existing state', () => {
    const document = new CRDT('source', {
      blocks: [
        {
          id: { agentId: 'source', seq: 4 },
          text: 'A',
          isDeleted: false,
          parentId: null,
        },
      ],
    });

    expect(document.localInsert('B', { agentId: 'source', seq: 4 }).block.id)
      .toEqual({ agentId: 'source', seq: 5 });
  });

  it('places a later same-agent insertion at the requested cursor', () => {
    const document = new CRDT('source');
    const a = document.localInsert('A', null);
    const b = document.localInsert('B', a.block.id);
    document.localInsert('C', b.block.id);

    document.localInsert('X', a.block.id);

    expect(document.getText()).toBe('AXBC');
  });
});
