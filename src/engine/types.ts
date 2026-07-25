// src/engine/types.ts

export interface BlockId {
  agentId: string;
  seq: number;
}

export interface Block {
  id: BlockId;
  text: string;
  isDeleted: boolean; 
  parentId: BlockId | null; 
}

export interface CrdtState {
  blocks: Block[];
}

export interface Op {
  type: 'insert' | 'delete';
  block: Block;
}