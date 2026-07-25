// src/tests/crdt.test.ts

import { describe, it, expect } from 'vitest';
import { CRDT } from '../engine/crdt';

describe('CRDT Engine', () => {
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
});
