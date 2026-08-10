import type { Block, BlockId, CrdtState, Op } from './types';

function key(id: BlockId): string {
  return `${id.agentId}:${id.seq}`;
}

function cloneBlock(block: Block): Block {
  return {
    ...block,
    id: { ...block.id },
    parentId: block.parentId ? { ...block.parentId } : null,
  };
}

function compareIds(first: BlockId, second: BlockId): number {
  if (first.agentId === second.agentId) {
    return second.seq - first.seq;
  }

  return first.agentId < second.agentId ? -1 : 1;
}

function orderBlocks(blocks: Block[]): Block[] {
  const knownIds = new Set(blocks.map((block) => key(block.id)));
  const byParent = new Map<string, Block[]>();

  for (const block of blocks) {
    const parentKey =
      block.parentId && knownIds.has(key(block.parentId))
        ? key(block.parentId)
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
    const blockKey = key(block.id);

    if (visited.has(blockKey)) {
      return;
    }

    visited.add(blockKey);
    ordered.push(block);

    for (const child of byParent.get(blockKey) ?? []) {
      visit(child);
    }
  };

  for (const root of byParent.get('root') ?? []) {
    visit(root);
  }

  for (const block of blocks) {
    visit(block);
  }

  return ordered;
}

export interface ApplyOperationsResult {
  state: CrdtState;
  pending: Op[];
}

/** Applies everything whose dependency is present and returns the remainder. */
export function applyOperations(
  state: CrdtState,
  operations: Op[]
): ApplyOperationsResult {
  const blocks = state.blocks.map(cloneBlock);
  const pending = operations.map((operation) => ({
    ...operation,
    block: cloneBlock(operation.block),
  }));
  let madeProgress = true;

  while (madeProgress) {
    madeProgress = false;

    for (let index = 0; index < pending.length; index += 1) {
      const operation = pending[index];
      const blockIndex = blocks.findIndex(
        (block) => key(block.id) === key(operation.block.id)
      );

      if (operation.type === 'insert') {
        if (blockIndex !== -1) {
          pending.splice(index, 1);
          index -= 1;
          continue;
        }

        if (
          operation.block.parentId !== null &&
          !blocks.some(
            (block) => key(block.id) === key(operation.block.parentId!)
          )
        ) {
          continue;
        }

        blocks.push(cloneBlock(operation.block));
      } else {
        if (blockIndex === -1) {
          continue;
        }

        blocks[blockIndex] = { ...blocks[blockIndex], isDeleted: true };
      }

      pending.splice(index, 1);
      madeProgress = true;
      break;
    }
  }

  return {
    state: { blocks: orderBlocks(blocks) },
    pending,
  };
}
