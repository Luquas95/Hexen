import { expect, test } from 'bun:test';
import {
    buildCells,
    CLEAR_COUNT,
    clearScore,
    colorCountForScore,
    hasEmptyCell,
    makeTrayStack,
    nextAction,
    runCount,
    topRun,
    UNLOCK_THRESHOLDS,
} from '../src/logic.js';

/** A small repeatable random generator for tests. */
function makeRng(seed) {
    let state = seed >>> 0;

    return {
        int(n) {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

            return Math.floor((state / 4294967296) * n);
        },
    };
}

/** Settles the board the way the game does, without animation. Returns the points scored. */
function settle(cells, lastIndex) {
    let score = 0;
    let combo = 0;
    let last = lastIndex;
    let target = -1;

    for (let guard = 0; guard < 1000; guard++) {
        const action = nextAction(cells, last, target);

        if (!action) {
            return score;
        }

        if (action.type === 'clear') {
            combo++;
            cells[action.cell].stack.length -= action.count;
            score += clearScore(action.count, combo);
            last = action.cell;
            target = -1;
        } else {
            const moved = cells[action.from].stack.splice(-action.count);

            cells[action.to].stack.push(...moved);
            last = action.to;
            target = action.target;
        }
    }

    throw new Error('settle() did not finish');
}

test('board has 19 cells, 7 open and 12 locked with distinct unlock scores', () => {
    const cells = buildCells();

    expect(cells.length).toBe(19);
    expect(cells.filter((cell) => !cell.locked).length).toBe(7);

    const scores = cells.filter((cell) => cell.locked).map((cell) => cell.unlockAt);

    expect(scores.sort((a, b) => a - b)).toEqual(UNLOCK_THRESHOLDS);
    expect(cells.find((cell) => cell.q === 0 && cell.r === 0).neighbors.length).toBe(6);
});

test('topRun and runCount', () => {
    expect(topRun([])).toEqual({ color: -1, count: 0 });
    expect(topRun([0, 1, 1, 1])).toEqual({ color: 1, count: 3 });
    expect(runCount([0, 1, 1, 0])).toBe(3);
});

test('same top colors merge toward the purer stack and dig out what was underneath', () => {
    const cells = buildCells();
    const center = cells.findIndex((cell) => cell.q === 0 && cell.r === 0);
    const side = cells[center].neighbors[0];

    cells[center].stack = [0, 0];
    cells[side].stack = [1, 0, 0];

    expect(nextAction(cells, side)).toMatchObject({ type: 'move', from: side, to: center, color: 0, count: 2 });

    settle(cells, side);

    expect(cells[center].stack).toEqual([0, 0, 0, 0]);
    expect(cells[side].stack).toEqual([1]);
});

test('every touching stack of the same color ends up on one stack, even ones that do not touch the target', () => {
    const cells = buildCells();
    const center = cells.findIndex((cell) => cell.q === 0 && cell.r === 0);
    const left = cells.findIndex((cell) => cell.q === -1 && cell.r === 0);
    const right = cells.findIndex((cell) => cell.q === 1 && cell.r === 0);

    // left and right do not touch each other; the middle stack links them.
    cells[left].stack = [0, 0, 0];
    cells[center].stack = [1, 0];
    cells[right].stack = [2, 0, 0];

    settle(cells, center);

    expect(cells[left].stack).toEqual([0, 0, 0, 0, 0, 0]);
    expect(cells[center].stack).toEqual([1]);
    expect(cells[right].stack).toEqual([2]);
});

test('a ring of same-colored stacks all merges', () => {
    const cells = buildCells();
    const center = cells.findIndex((cell) => cell.q === 0 && cell.r === 0);

    for (const n of cells[center].neighbors.slice(0, 4)) {
        cells[n].stack = [1];
    }

    cells[center].stack = [1];
    settle(cells, center);

    expect(cells.filter((cell) => cell.stack.length > 0).length).toBe(1);
    expect(cells.filter((cell) => cell.stack.length > 0)[0].stack.length).toBe(5);
});

test('a run of CLEAR_COUNT clears and scores', () => {
    const cells = buildCells();
    const center = cells.findIndex((cell) => cell.q === 0 && cell.r === 0);
    const side = cells[center].neighbors[0];

    cells[center].stack = new Array(CLEAR_COUNT - 2).fill(2);
    cells[side].stack = [2, 2, 2];

    expect(settle(cells, side)).toBe(CLEAR_COUNT + 1);
    expect(cells[center].stack.length + cells[side].stack.length).toBe(0);
});

test('locked cells never take part in merges', () => {
    const cells = buildCells();
    const locked = cells.findIndex((cell) => cell.locked);
    const neighbor = cells[locked].neighbors.find((index) => !cells[index].locked);

    cells[locked].stack = [0];
    cells[neighbor].stack = [0];

    expect(nextAction(cells, neighbor)).toBeNull();
});

test('tray stacks are 2 to 6 pieces of valid colors with no repeated neighboring runs', () => {
    const rng = makeRng(7);

    for (let i = 0; i < 2000; i++) {
        const numColors = 3 + (i % 5);
        const stack = makeTrayStack(rng, numColors);

        expect(stack.length).toBeGreaterThanOrEqual(2);
        expect(stack.length).toBeLessThanOrEqual(6);
        expect(stack.every((color) => color >= 0 && color < numColors)).toBe(true);
        expect(runCount(stack)).toBeLessThanOrEqual(3);
    }
});

test('colors are added as the score grows', () => {
    expect(colorCountForScore(0)).toBe(3);
    expect(colorCountForScore(100000)).toBe(7);
});

test('a simple bot can play: games end, and score something on average', () => {
    let total = 0;
    const games = 200;

    for (let game = 0; game < games; game++) {
        const rng = makeRng(game + 1);
        const cells = buildCells();
        let score = 0;

        for (let turn = 0; turn < 5000 && hasEmptyCell(cells); turn++) {
            const stack = makeTrayStack(rng, colorCountForScore(score));
            const empty = cells.map((cell, index) => index).filter((i) => !cells[i].locked && cells[i].stack.length === 0);

            // Prefer a cell next to a stack with the same top color.
            const top = stack[stack.length - 1];
            const good = empty.filter((i) => cells[i].neighbors.some((n) => topRun(cells[n].stack).color === top));
            const pool = good.length > 0 ? good : empty;
            const pick = pool[rng.int(pool.length)];

            cells[pick].stack = stack;
            score += settle(cells, pick);

            for (const cell of cells) {
                if (cell.locked && score >= cell.unlockAt) {
                    cell.locked = false;
                }
            }
        }

        total += score;
    }

    console.log(`bot average score over ${games} games: ${(total / games).toFixed(1)}`);
    expect(total / games).toBeGreaterThan(10);
});
