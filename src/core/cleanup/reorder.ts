export interface MoveInstruction {
  /** The setVideoId of the item to move */
  setVideoId: string;
  /**
   * The setVideoId of the item to place this item immediately before.
   * When omitted (undefined), the item should be moved to the very end of the playlist.
   */
  moveBeforeSetVideoId?: string;
}

export interface ReorderPlan {
  /** Items in the Longest Increasing Subsequence that remain in place without API calls */
  keptInPlaceIds: string[];
  /** Minimal sequence of ACTION_MOVE_VIDEO_BEFORE instructions to reach targetIds */
  moves: MoveInstruction[];
}

/**
 * Computes the minimal sequence of move instructions to transform `currentIds` into `targetIds`
 * using an O(N log N) Longest Increasing Subsequence (LIS) algorithm.
 *
 * Only items outside the LIS are moved. Instructions are generated right-to-left over `targetIds`
 * so that executing them sequentially always converges to the exact `targetIds` order.
 */
export function calculateMinimalMoves(
  currentIds: readonly string[],
  targetIds: readonly string[],
): ReorderPlan {
  if (currentIds.length !== targetIds.length) {
    throw new Error(
      `Cannot compute reorder plan: currentIds length (${currentIds.length}) does not match targetIds length (${targetIds.length}).`,
    );
  }

  const n = currentIds.length;
  if (n === 0) {
    return { keptInPlaceIds: [], moves: [] };
  }

  const currentIndexById = new Map<string, number>();
  for (let i = 0; i < n; i += 1) {
    const id = currentIds[i];
    if (id === undefined) {
      continue;
    }
    if (currentIndexById.has(id)) {
      throw new Error(`Duplicate id "${id}" found in currentIds.`);
    }
    currentIndexById.set(id, i);
  }

  const targetPositions: number[] = new Array<number>(n);
  const seenTargetIds = new Set<string>();

  for (let i = 0; i < n; i += 1) {
    const id = targetIds[i];
    if (id === undefined) {
      continue;
    }
    if (seenTargetIds.has(id)) {
      throw new Error(`Duplicate id "${id}" found in targetIds.`);
    }
    seenTargetIds.add(id);

    const currentPos = currentIndexById.get(id);
    if (currentPos === undefined) {
      throw new Error(`Target id "${id}" is not present in currentIds.`);
    }
    targetPositions[i] = currentPos;
  }

  // O(N log N) patience sorting to find LIS of targetPositions
  const tailIndices: number[] = [];
  const prevIndex: number[] = new Array<number>(n).fill(-1);

  for (let i = 0; i < n; i += 1) {
    const value = targetPositions[i];
    if (value === undefined) {
      continue;
    }

    let lo = 0;
    let hi = tailIndices.length;

    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const tailIdx = tailIndices[mid];
      const tailValue = tailIdx !== undefined ? targetPositions[tailIdx] : undefined;
      if (tailValue !== undefined && tailValue < value) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    if (lo > 0) {
      const prevTailIdx = tailIndices[lo - 1];
      if (prevTailIdx !== undefined) {
        prevIndex[i] = prevTailIdx;
      }
    }
    tailIndices[lo] = i;
  }

  // Reconstruct LIS IDs in target order
  const lisSet = new Set<string>();
  const keptReversed: string[] = [];
  let cursor = tailIndices[tailIndices.length - 1] ?? -1;

  while (cursor !== -1) {
    const id = targetIds[cursor];
    if (id !== undefined) {
      lisSet.add(id);
      keptReversed.push(id);
    }
    cursor = prevIndex[cursor] ?? -1;
  }

  const keptInPlaceIds = keptReversed.reverse();

  // Generate moves right-to-left over targetIds for all elements not in the LIS
  const moves: MoveInstruction[] = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const id = targetIds[i];
    if (id === undefined || lisSet.has(id)) {
      continue;
    }

    const successorId = targetIds[i + 1];
    if (successorId !== undefined) {
      moves.push({
        setVideoId: id,
        moveBeforeSetVideoId: successorId,
      });
    } else {
      moves.push({
        setVideoId: id,
      });
    }
  }

  return {
    keptInPlaceIds,
    moves,
  };
}

/**
 * Pure helper that applies a sequence of MoveInstructions to `currentIds`
 * and returns the resulting order without mutating the input array.
 */
export function applyMoveInstructions(
  currentIds: readonly string[],
  moves: readonly MoveInstruction[],
): string[] {
  const result = [...currentIds];

  for (const move of moves) {
    const fromIndex = result.indexOf(move.setVideoId);
    if (fromIndex === -1) {
      throw new Error(`Cannot move unknown id "${move.setVideoId}".`);
    }
    result.splice(fromIndex, 1);

    if (move.moveBeforeSetVideoId === undefined) {
      result.push(move.setVideoId);
    } else {
      const targetIndex = result.indexOf(move.moveBeforeSetVideoId);
      if (targetIndex === -1) {
        throw new Error(`Cannot move before unknown id "${move.moveBeforeSetVideoId}".`);
      }
      result.splice(targetIndex, 0, move.setVideoId);
    }
  }

  return result;
}
