// src/engine/crdt.ts

import { Block, BlockId, CrdtState, Op } from './types';

export class CRDT {
  private state: CrdtState;
  public agentId: string;
  private seq: number;
  private buffer: Op[] = []; // Our VIP waiting room

  constructor(agentId: string, initialState?: CrdtState) {
    this.agentId = agentId;
    this.state = initialState || { blocks: [] };
    this.seq = 0;
  }

  private generateId(): BlockId {
    return { agentId: this.agentId, seq: this.seq++ };
  }

  public localInsert(text: string, parentId: BlockId | null): Op {
    const newBlock: Block = {
      id: this.generateId(),
      text,
      isDeleted: false,
      parentId
    };
    this.applyInsert(newBlock);
    this.checkBuffer(); // Check if anyone was waiting for this new block
    return { type: 'insert', block: newBlock };
  }

  public localDelete(blockId: BlockId): Op {
    const block = this.state.blocks.find(b => 
      b.id.agentId === blockId.agentId && b.id.seq === blockId.seq
    );
    if (!block || block.isDeleted) throw new Error("Block not found or already deleted");
    
    block.isDeleted = true;
    return { type: 'delete', block };
  }

  public applyOp(op: Op): boolean {
    if (op.type === 'insert') {
      if (this.blockExists(op.block.id)) return false;
      
      // Check if the parent is in the document
      const parentExists = op.block.parentId === null || this.blockExists(op.block.parentId);
      
      if (parentExists) {
        this.applyInsert(op.block);
        this.checkBuffer(); // Check if this new block un-blocked anyone else
        return true;
      } else {
        // Parent isn't here yet. Send to the waiting room.
        this.buffer.push(op);
        return false;
      }
    } else if (op.type === 'delete') {
      const block = this.state.blocks.find(b => 
        b.id.agentId === op.block.id.agentId && b.id.seq === op.block.id.seq
      );
      if (block && !block.isDeleted) {
        block.isDeleted = true;
        return true;
      }
    }
    return false;
  }

  private checkBuffer() {
    let appliedAny = true;
    while (appliedAny && this.buffer.length > 0) {
      appliedAny = false;
      for (let i = 0; i < this.buffer.length; i++) {
        const op = this.buffer[i];
        const parentExists = op.block.parentId === null || this.blockExists(op.block.parentId);
        if (parentExists) {
          this.applyInsert(op.block);
          this.buffer.splice(i, 1);
          appliedAny = true;
          break; // Restart loop since array size changed
        }
      }
    }
  }

  private applyInsert(newBlock: Block) {
    if (newBlock.parentId === null) {
      this.state.blocks.unshift(newBlock);
    } else {
      const parentIndex = this.state.blocks.findIndex(b => 
        b.id.agentId === newBlock.parentId!.agentId && 
        b.id.seq === newBlock.parentId!.seq
      );

      if (parentIndex !== -1) {
        this.state.blocks.splice(parentIndex + 1, 0, newBlock);
      } else {
        // This shouldn't happen anymore if the buffer is working, 
        // but as a fallback, put it at the end.
        this.state.blocks.push(newBlock);
      }
    }
  }

  private blockExists(id: BlockId): boolean {
    return this.state.blocks.some(b => 
      b.id.agentId === id.agentId && b.id.seq === id.seq
    );
  }

  public getText(): string {
    return this.state.blocks
      .filter(b => !b.isDeleted)
      .map(b => b.text)
      .join('');
  }

  public getState(): CrdtState {
    return this.state;
  }
}