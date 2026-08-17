import type { Block, BlockId, CrdtState, Op } from './types';

function blockKey(id: BlockId): string {
  return `${id.agentId}:${id.seq}`;
}

function compareIds(first: BlockId, second: BlockId): number {
  if (first.agentId === second.agentId) {
    // A later insertion at the same parent represents typing at that cursor,
    // so it must render before the older continuation.
    return second.seq - first.seq;
  }

  return first.agentId < second.agentId ? -1 : 1;
}

function cloneBlock(block: Block): Block {
  return {
    ...block,
    id: { ...block.id },
    parentId: block.parentId ? { ...block.parentId } : null,
  };
}

function sameOperation(first: Op, second: Op): boolean {
  return (
    first.type === second.type &&
    blockKey(first.block.id) === blockKey(second.block.id)
  );
}

export class CRDT {
  private state: CrdtState;
  public readonly agentId: string;
  private seq: number;
  private buffer: Op[] = [];

  constructor(agentId: string, initialState?: CrdtState) {
    if (!agentId.trim()) {
      throw new Error('Agent ID must not be empty');
    }

    if (
      initialState?.blocks.some(
        (block) => !Number.isSafeInteger(block.id.seq) || block.id.seq < 0
      )
    ) {
      throw new Error('Block sequence must be a non-negative safe integer');
    }

    const hydratedIds = initialState?.blocks.map((block) => blockKey(block.id)) ?? [];

    if (new Set(hydratedIds).size !== hydratedIds.length) {
      throw new Error('Hydrated state must not contain duplicate block IDs');
    }

    this.agentId = agentId;
    this.state = {
      blocks: initialState?.blocks.map(cloneBlock) ?? [],
    };
    this.seq =
      this.state.blocks
        .filter((block) => block.id.agentId === agentId)
        .reduce((highest, block) => Math.max(highest, block.id.seq + 1), 0);
    this.reorderBlocks();
  }

  private generateId(): BlockId {
    return { agentId: this.agentId, seq: this.seq++ };
  }

  public localInsert(text: string, parentId: BlockId | null): Op {
    if (!text) {
      throw new Error('Inserted text must not be empty');
    }

    const operation: Op = {
      type: 'insert',
      block: {
        id: this.generateId(),
        text,
        isDeleted: false,
        parentId: parentId ? { ...parentId } : null,
      },
    };

    this.applyInsert(operation.block);
    this.drainBuffer();
    return operation;
  }

  public localDelete(blockId: BlockId): Op {
    const block = this.findBlock(blockId);

    if (!block || block.isDeleted) {
      throw new Error('Block not found or already deleted');
    }

    block.isDeleted = true;
    return { type: 'delete', block: cloneBlock(block) };
  }

  /**
   * Applies an operation and returns whether that exact operation was applied.
   * Use applyOpAndCollect when callers also need operations released from the
   * dependency buffer.
   */
  public applyOp(operation: Op): boolean {
    return this.applyOpAndCollect(operation).some((applied) =>
      sameOperation(applied, operation)
    );
  }

  /** Applies an operation and returns it plus any buffered operations it unlocks. */
  public applyOpAndCollect(operation: Op): Op[] {
    if (this.isAlreadyApplied(operation)) {
      return [];
    }

    if (!this.canApply(operation)) {
      if (!this.buffer.some((pending) => sameOperation(pending, operation))) {
        this.buffer.push({ ...operation, block: cloneBlock(operation.block) });
      }

      return [];
    }

    const applied = [this.apply(operation)];
    applied.push(...this.drainBuffer());
    return applied;
  }

  private canApply(operation: Op): boolean {
    if (operation.type === 'delete') {
      return this.blockExists(operation.block.id);
    }

    return (
      operation.block.parentId === null ||
      this.blockExists(operation.block.parentId)
    );
  }

  private isAlreadyApplied(operation: Op): boolean {
    const existing = this.findBlock(operation.block.id);

    if (operation.type === 'insert') {
      return Boolean(existing);
    }

    return existing?.isDeleted ?? false;
  }

  private apply(operation: Op): Op {
    if (operation.type === 'insert') {
      this.applyInsert(operation.block);
      return { ...operation, block: cloneBlock(operation.block) };
    }

    const block = this.findBlock(operation.block.id);

    if (!block) {
      throw new Error('Cannot delete a block that has not been inserted');
    }

    block.isDeleted = true;
    return { type: 'delete', block: cloneBlock(block) };
  }

  private drainBuffer(): Op[] {
    const applied: Op[] = [];
    let madeProgress = true;

    while (madeProgress) {
      madeProgress = false;

      for (let index = 0; index < this.buffer.length; index += 1) {
        const operation = this.buffer[index];

        if (this.isAlreadyApplied(operation)) {
          this.buffer.splice(index, 1);
          index -= 1;
          continue;
        }

        if (!this.canApply(operation)) {
          continue;
        }

        this.buffer.splice(index, 1);
        applied.push(this.apply(operation));
        madeProgress = true;
        break;
      }
    }

    return applied;
  }

  private applyInsert(newBlock: Block): void {
    this.state.blocks.push(cloneBlock(newBlock));
    this.reorderBlocks();
  }

  /** Produces the same depth-first RGA order regardless of delivery order. */
  private reorderBlocks(): void {
    const byParent = new Map<string, Block[]>();
    const knownIds = new Set(
      this.state.blocks.map((block) => blockKey(block.id))
    );

    for (const block of this.state.blocks) {
      const parentKey =
        block.parentId && knownIds.has(blockKey(block.parentId))
          ? blockKey(block.parentId)
          : 'root';
      const siblings = byParent.get(parentKey) ?? [];
      siblings.push(block);
      byParent.set(parentKey, siblings);
    }

    for (const siblings of byParent.values()) {
      siblings.sort((first, second) => compareIds(first.id, second.id));
    }

    const ordered: Block[] = [];
    const visited = new Set<string>();

    const visit = (block: Block) => {
      const key = blockKey(block.id);

      if (visited.has(key)) {
        return;
      }

      visited.add(key);
      ordered.push(block);

      for (const child of byParent.get(key) ?? []) {
        visit(child);
      }
    };

    for (const root of byParent.get('root') ?? []) {
      visit(root);
    }

    // Keep malformed cyclic data observable instead of silently discarding it.
    for (const block of this.state.blocks) {
      visit(block);
    }

    this.state.blocks = ordered;
  }

  private findBlock(id: BlockId): Block | undefined {
    return this.state.blocks.find((block) => blockKey(block.id) === blockKey(id));
  }

  private blockExists(id: BlockId): boolean {
    return Boolean(this.findBlock(id));
  }

  public getText(): string {
    return this.state.blocks
      .filter((block) => !block.isDeleted)
      .map((block) => block.text)
      .join('');
  }

  public getState(): CrdtState {
    return { blocks: this.state.blocks.map(cloneBlock) };
  }
}
