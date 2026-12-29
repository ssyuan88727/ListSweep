import { describe, expect, it } from 'vitest';
import { applyMoveInstructions, calculateMinimalMoves } from '../core/cleanup';

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const a = copy[i];
    const b = copy[j];
    if (a !== undefined && b !== undefined) {
      copy[i] = b;
      copy[j] = a;
    }
  }
  return copy;
}

describe('src/core/cleanup/reorder — O(N log N) LIS minimal moves', () => {
  it('handles empty, single-item, and already-sorted lists with 0 moves', () => {
    expect(calculateMinimalMoves([], [])).toEqual({ keptInPlaceIds: [], moves: [] });

    expect(calculateMinimalMoves(['a'], ['a'])).toEqual({
      keptInPlaceIds: ['a'],
      moves: [],
    });

    const sorted = ['a', 'b', 'c', 'd'];
    expect(calculateMinimalMoves(sorted, sorted)).toEqual({
      keptInPlaceIds: ['a', 'b', 'c', 'd'],
      moves: [],
    });
  });

  it('moves a single item to the end (moveBeforeSetVideoId omitted) in 1 move', () => {
    const current = ['a', 'b', 'c', 'd'];
    const target = ['b', 'c', 'd', 'a'];

    const plan = calculateMinimalMoves(current, target);

    expect(plan.keptInPlaceIds).toEqual(['b', 'c', 'd']);
    expect(plan.moves).toEqual([{ setVideoId: 'a' }]);
    expect(applyMoveInstructions(current, plan.moves)).toEqual(target);
  });

  it('moves a single item to the start in 1 move', () => {
    const current = ['a', 'b', 'c', 'd'];
    const target = ['d', 'a', 'b', 'c'];

    const plan = calculateMinimalMoves(current, target);

    expect(plan.keptInPlaceIds).toEqual(['a', 'b', 'c']);
    expect(plan.moves).toEqual([{ setVideoId: 'd', moveBeforeSetVideoId: 'a' }]);
    expect(applyMoveInstructions(current, plan.moves)).toEqual(target);
  });

  it('handles completely reversed list in N - 1 moves', () => {
    const current = ['1', '2', '3', '4', '5'];
    const target = ['5', '4', '3', '2', '1'];

    const plan = calculateMinimalMoves(current, target);

    expect(plan.keptInPlaceIds).toHaveLength(1);
    expect(plan.moves).toHaveLength(4);
    expect(applyMoveInstructions(current, plan.moves)).toEqual(target);
  });

  it('converges to exact target order across 50 deterministic random permutations', () => {
    const random = createSeededRandom(20261229);

    for (let trial = 0; trial < 50; trial += 1) {
      const size = 5 + (trial % 30);
      const current = Array.from({ length: size }, (_, idx) => `set-${idx}`);
      const target = shuffle(current, random);

      const plan = calculateMinimalMoves(current, target);

      expect(plan.keptInPlaceIds.length + plan.moves.length).toBe(size);
      expect(applyMoveInstructions(current, plan.moves)).toEqual(target);

      // Verify keptInPlaceIds strictly preserve their relative order from current
      const currentPos = new Map(current.map((id, idx) => [id, idx]));
      for (let i = 1; i < plan.keptInPlaceIds.length; i += 1) {
        const prev = currentPos.get(plan.keptInPlaceIds[i - 1]!);
        const curr = currentPos.get(plan.keptInPlaceIds[i]!);
        expect(prev).toBeDefined();
        expect(curr).toBeDefined();
        expect(prev!).toBeLessThan(curr!);
      }
    }
  });

  it('scales efficiently on a 2,000-item playlist', () => {
    const random = createSeededRandom(42);
    const current = Array.from({ length: 2000 }, (_, i) => `item-${i}`);
    const target = shuffle(current, random);

    const plan = calculateMinimalMoves(current, target);

    expect(plan.keptInPlaceIds.length).toBeGreaterThan(50);
    expect(plan.keptInPlaceIds.length + plan.moves.length).toBe(2000);
    expect(applyMoveInstructions(current, plan.moves)).toEqual(target);
  });

  it('throws descriptive errors on invalid inputs', () => {
    expect(() => calculateMinimalMoves(['a', 'b'], ['a'])).toThrow(/length/i);
    expect(() => calculateMinimalMoves(['a', 'a'], ['a', 'b'])).toThrow(/duplicate/i);
    expect(() => calculateMinimalMoves(['a', 'b'], ['a', 'a'])).toThrow(/duplicate/i);
    expect(() => calculateMinimalMoves(['a', 'b'], ['a', 'c'])).toThrow(/not present/i);
  });
});
