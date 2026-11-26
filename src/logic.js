// Hexen - game rules, kept free of any engine calls so they can be tested on their own.
//
// The board is a hexagon of hex cells. Every cell holds a stack of colored pieces (an array of color numbers,
// bottom first). The player drops stacks from a tray onto empty cells. Then the board "settles":
//   - two neighboring stacks with the same color on top merge: the top run of one hops onto the other,
//   - a stack whose top run reaches CLEAR_COUNT pieces of one color loses that run and scores points.

/** How many same-colored pieces on top of a stack make them disappear. */
export const CLEAR_COUNT = 10;

/** Board size: cells up to this many steps from the center. Radius 2 gives 19 cells. */
export const BOARD_RADIUS = 2;

/** The game starts with this many colors and adds one each time the score passes the next threshold. */
export const START_COLORS = 3;
export const COLOR_THRESHOLDS = [60, 160, 320, 520];
export const MAX_COLORS = START_COLORS + COLOR_THRESHOLDS.length;

/** Score needed to unlock each cell of the outer ring, in unlock order. */
export const UNLOCK_THRESHOLDS = [10, 20, 30, 45, 60, 80, 100, 125, 150, 180, 215, 250];

/** Helpers: how many the player starts with, the most they can hold, and the score step that earns another. */
export const START_HAMMERS = 2;
export const START_SWAPS = 2;
export const MAX_HELPERS = 9;
export const HAMMER_EVERY = 150;
export const SWAP_EVERY = 100;

/** The six neighbor directions in axial hex coordinates (q, r). */
const DIRS = [
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, 0],
    [-1, 1],
    [0, 1],
];

/**
 * @typedef {object} Cell
 * @property {number} q            Column (axial coordinate).
 * @property {number} r            Row (axial coordinate).
 * @property {number} ring         Distance from the center cell.
 * @property {number[]} neighbors  Indexes of the adjacent cells.
 * @property {boolean} locked      Locked cells cannot hold a stack yet.
 * @property {number} unlockAt     Score that unlocks the cell (0 for cells open from the start).
 * @property {number[]} stack      Color numbers, bottom first.
 */

/**
 * Builds the board. Cells come back sorted back-to-front (top of the screen first), which is also the order
 * to draw them in.
 * @returns {Cell[]}
 */
export function buildCells() {
    /** @type {Cell[]} */
    const cells = [];

    for (let q = -BOARD_RADIUS; q <= BOARD_RADIUS; q++) {
        for (let r = -BOARD_RADIUS; r <= BOARD_RADIUS; r++) {
            const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));

            if (ring <= BOARD_RADIUS) {
                cells.push({ q, r, ring, neighbors: [], locked: ring === BOARD_RADIUS, unlockAt: 0, stack: [] });
            }
        }
    }

    cells.sort((a, b) => a.r * 2 + a.q - (b.r * 2 + b.q) || a.q - b.q);

    for (const cell of cells) {
        for (const [dq, dr] of DIRS) {
            const index = cells.findIndex((other) => other.q === cell.q + dq && other.r === cell.r + dr);

            if (index !== -1) {
                cell.neighbors.push(index);
            }
        }
    }

    // Hand out unlock scores around the outer ring. Stepping 5 places at a time spreads early unlocks around the
    // board instead of opening one side first.
    const outer = cells.filter((cell) => cell.ring === BOARD_RADIUS);

    outer.sort((a, b) => hexAngle(a) - hexAngle(b));

    for (let i = 0; i < outer.length; i++) {
        outer[(i * 5) % outer.length].unlockAt = UNLOCK_THRESHOLDS[i];
    }

    return cells;
}

/** @param {Cell} cell */
function hexAngle(cell) {
    return Math.atan2(cell.r + cell.q / 2, cell.q * 0.866);
}

/**
 * The run of same-colored pieces on top of a stack.
 * @param {number[]} stack
 * @returns {{ color: number, count: number }}
 */
export function topRun(stack) {
    if (stack.length === 0) {
        return { color: -1, count: 0 };
    }

    const color = stack[stack.length - 1];
    let count = 0;

    for (let i = stack.length - 1; i >= 0 && stack[i] === color; i--) {
        count++;
    }

    return { color, count };
}

/**
 * How many color runs a stack is made of (a one-color stack has 1).
 * @param {number[]} stack
 */
export function runCount(stack) {
    let runs = 0;

    for (let i = 0; i < stack.length; i++) {
        if (i === 0 || stack[i] !== stack[i - 1]) {
            runs++;
        }
    }

    return runs;
}

/**
 * All stacks connected to `start` through neighbors that show the same top color (including `start`).
 * @param {Cell[]} cells
 * @param {number} start
 * @returns {number[]}
 */
function sameColorGroup(cells, start) {
    const color = topRun(cells[start].stack).color;
    const group = [start];

    for (let i = 0; i < group.length; i++) {
        for (const n of cells[group[i]].neighbors) {
            const other = cells[n];

            if (!other.locked && other.stack.length > 0 && !group.includes(n) && topRun(other.stack).color === color) {
                group.push(n);
            }
        }
    }

    return group;
}

/**
 * Decides the next thing the board does while it settles, or null when it is at rest.
 * Clears come first. Otherwise every group of touching stacks with the same top color gathers on ONE stack of
 * the group: the stacks farthest from it hop first, neighbor to neighbor, so nothing of that color is left behind.
 * @param {Cell[]} cells
 * @param {number} lastIndex   The cell that changed most recently; its group goes first.
 * @param {number} [keepTarget]  The stack the previous move was gathering on. It stays the target while its group
 *   is still merging, so pieces do not change direction halfway.
 * @returns {{ type: 'clear', cell: number, color: number, count: number }
 *   | { type: 'move', from: number, to: number, target: number, color: number, count: number } | null}
 */
export function nextAction(cells, lastIndex, keepTarget = -1) {
    for (let i = 0; i < cells.length; i++) {
        const run = topRun(cells[i].stack);

        if (run.count >= CLEAR_COUNT) {
            return { type: 'clear', cell: i, color: run.color, count: run.count };
        }
    }

    // Look at the most recently changed cell first so chains feel connected, then everything else.
    const order = [lastIndex];

    for (let i = 0; i < cells.length; i++) {
        if (i !== lastIndex) {
            order.push(i);
        }
    }

    for (const start of order) {
        const cell = cells[start];

        if (!cell || cell.locked || cell.stack.length === 0) {
            continue;
        }

        const group = sameColorGroup(cells, start);

        if (group.length < 2) {
            continue;
        }

        // Pieces gather on the "purest" stack (fewest color runs), then on the biggest run, so merging digs
        // buried colors out instead of burying them deeper. On a tie the cell that just changed wins.
        let target = group[0];

        if (group.includes(keepTarget)) {
            target = keepTarget;
        } else {
            for (const index of group) {
                const runs = runCount(cells[index].stack);
                const bestRuns = runCount(cells[target].stack);
                const count = topRun(cells[index].stack).count;
                const bestCount = topRun(cells[target].stack).count;

                if (runs < bestRuns || (runs === bestRuns && count > bestCount)) {
                    target = index;
                }
            }
        }

        // Walk outward from the target; the last stack reached is the farthest, and it hops one step closer.
        const reached = [target];
        const parent = new Map();

        for (let i = 0; i < reached.length; i++) {
            for (const n of cells[reached[i]].neighbors) {
                if (group.includes(n) && !reached.includes(n)) {
                    reached.push(n);
                    parent.set(n, reached[i]);
                }
            }
        }

        const from = reached[reached.length - 1];
        const moving = topRun(cells[from].stack);

        return { type: 'move', from, to: parent.get(from), target, color: moving.color, count: moving.count };
    }

    return null;
}

/**
 * How many colors are in play at a given score.
 * @param {number} score
 */
export function colorCountForScore(score) {
    let count = START_COLORS;

    for (const threshold of COLOR_THRESHOLDS) {
        if (score >= threshold) {
            count++;
        }
    }

    return count;
}

/**
 * Makes one stack for the tray: 2 to 6 pieces in 1 to 3 color runs.
 * @param {{ int: (n: number) => number }} rng  Anything with int(n) returning 0..n-1 (BT.random fits).
 * @param {number} numColors
 * @returns {number[]}
 */
export function makeTrayStack(rng, numColors) {
    const roll = rng.int(100);
    const runs = roll < 35 ? 1 : roll < 80 ? 2 : 3;
    /** @type {number[]} */
    const stack = [];
    let previous = -1;

    for (let i = 0; i < runs && stack.length < 6; i++) {
        let color = rng.int(numColors);

        if (color === previous) {
            color = (color + 1 + rng.int(numColors - 1)) % numColors;
        }

        const length = runs === 1 ? 2 + rng.int(3) : 1 + rng.int(3);

        for (let j = 0; j < length && stack.length < 6; j++) {
            stack.push(color);
        }

        previous = color;
    }

    return stack;
}

/**
 * Points for clearing a run. Later clears in the same chain are worth more.
 * @param {number} count  Pieces cleared.
 * @param {number} combo  1 for the first clear of a turn, 2 for the second, and so on.
 */
export function clearScore(count, combo) {
    return count * combo;
}

/**
 * Is there anywhere left to put a stack?
 * @param {Cell[]} cells
 */
export function hasEmptyCell(cells) {
    return cells.some((cell) => !cell.locked && cell.stack.length === 0);
}
