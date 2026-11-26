// Hexen - a hex stack sorting puzzle for BLIT386.
//
// Drag a stack from the tray at the bottom onto an empty cell of the board (or tap the stack, then tap a cell).
// Neighboring stacks with the same color on top merge. Ten pieces of one color on top of a stack disappear and
// score points. The game ends when the board is full and no hammer is left.
//
// The rules live in logic.js. This file draws the game, reads the pointer, plays the animations and the sounds.
//
// Testing tip: add `?seed=42` to the page address to get the same stacks every run, and type `BT.testState()`
// in the browser console to see the game as plain numbers.

import { AudioClip, bootstrap, BT, Color32, Rect2i, Vector2i } from 'blit386';
import {
    buildCells,
    CLEAR_COUNT,
    clearScore,
    colorCountForScore,
    HAMMER_EVERY,
    hasEmptyCell,
    makeTrayStack,
    MAX_HELPERS,
    nextAction,
    START_HAMMERS,
    START_SWAPS,
    SWAP_EVERY,
} from './logic.js';

// --- Screen -----------------------------------------------------------------------------------------------------

const SCREEN_W = 180;
const SCREEN_H = 320;

// --- Colors: the PICO-8 palette. Slot 0 is transparent, so PICO-8 color n lives in slot n + 1. ---------------------

const PICO8 = [
    [0, 0, 0],
    [29, 43, 83],
    [126, 37, 83],
    [0, 135, 81],
    [171, 82, 54],
    [95, 87, 79],
    [194, 195, 199],
    [255, 241, 232],
    [255, 0, 77],
    [255, 163, 0],
    [255, 236, 39],
    [0, 228, 54],
    [41, 173, 255],
    [131, 118, 156],
    [255, 119, 168],
    [255, 204, 170],
];

const BLACK = 1;
const DARK_BLUE = 2;
const DARK_PURPLE = 3;
const DARK_GREEN = 4;
const BROWN = 5;
const DARK_GREY = 6;
const LIGHT_GREY = 7;
const WHITE = 8;
const RED = 9;
const ORANGE = 10;
const YELLOW = 11;
const GREEN = 12;
const BLUE = 13;
const LAVENDER = 14;
const PINK = 15;
const PEACH = 16;

// Piece colors in the order the game introduces them. `top` is the face, `side` the darker edge.
const PIECES = [
    { top: RED, side: DARK_PURPLE },
    { top: GREEN, side: DARK_GREEN },
    { top: BLUE, side: DARK_BLUE },
    { top: YELLOW, side: ORANGE },
    { top: PINK, side: LAVENDER },
    { top: WHITE, side: LIGHT_GREY },
    { top: ORANGE, side: BROWN },
];

// --- Layout (all in screen pixels) ---------------------------------------------------------------------------------

const BOARD_CX = 90;
const BOARD_CY = 142;
const COL_STEP = 27; // distance between hex columns
const ROW_STEP = 22; // distance between hex rows
const PIECE_THICKNESS = 2; // how much taller a stack gets per piece

const TRAY_Y = 250;
const TRAY_X = [34, 90, 146];

const BUTTON_Y = 286;
const BUTTON_H = 26;
const HAMMER_BUTTON = { x: 4, w: 60 };
const SOUND_BUTTON = { x: 68, w: 44 };
const SWAP_BUTTON = { x: 116, w: 60 };

const FONT_W = 6; // the built-in font is 6 pixels wide and 14 tall

// --- Animation speeds (in update steps; 60 steps is one second) ----------------------------------------------------

const HOP_EVERY = 3; // a piece leaves the source stack every this many steps
const HOP_TIME = 10; // how long one piece is in the air
const HOP_HEIGHT = 12; // how high the arc goes
const POP_EVERY = 2; // a cleared piece pops every this many steps

const POINTER_SLOTS = 4;
const BEST_KEY = 'hexen.best';
const MUTE_KEY = 'hexen.muted';

// Half-widths of every pixel row of a flat-top hexagon squashed to look tilted away from the viewer.
/** @param {number} width @param {number} height */
function makeHexRows(width, height) {
    const rows = [];

    for (let row = 0; row < height; row++) {
        const fromMiddle = Math.abs(row + 0.5 - height / 2) / (height / 2);

        rows.push(Math.round(width / 4 + (width / 4) * (1 - fromMiddle)));
    }

    return rows;
}

const CELL_ROWS = makeHexRows(34, 20);
const PIECE_ROWS = makeHexRows(30, 18);

// Big block letters for the title.
const LETTERS = {
    H: ['10001', '10001', '11111', '10001', '10001'],
    E: ['11111', '10000', '11110', '10000', '11111'],
    X: ['10001', '01010', '00100', '01010', '10001'],
    N: ['10001', '11001', '10101', '10011', '10001'],
};

/** @returns {number | null} */
function readSeed() {
    const raw = new URLSearchParams(window.location.search).get('seed');

    if (raw === null) {
        return null;
    }

    const seed = Number(raw);

    return Number.isSafeInteger(seed) ? seed : null;
}

/** @param {string} key */
function loadStored(key) {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null; // storage can be blocked (private mode); the game works without it
    }
}

/** @param {string} key @param {string} value */
function saveStored(key, value) {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // nothing to do: the value just will not be remembered
    }
}

class Game {
    /** 'title' | 'play' | 'over' */
    mode = 'title';

    cells = buildCells();
    /** @type {(number[] | null)[]} */
    tray = [null, null, null];

    score = 0;
    best = 0;
    numColors = 3;
    hammers = START_HAMMERS;
    swaps = START_SWAPS;
    nextHammerAt = HAMMER_EVERY;
    nextSwapAt = SWAP_EVERY;

    // While the board settles after a move, input waits.
    busy = false;
    lastCell = 0;
    mergeTarget = -1; // the stack the current merge is gathering on
    combo = 0;
    /** @type {any} */
    anim = null;
    /** @type {{ x0: number, y0: number, x1: number, y1: number, t: number, color: number, to: number }[]} */
    flights = [];
    /** @type {{ x: number, y: number, vx: number, vy: number, life: number, color: number }[]} */
    particles = [];
    /** @type {{ x: number, y: number, life: number, text: string }[]} */
    popups = [];

    // Pointer state.
    /** @type {{ index: number, slot: number, x: number, y: number, startX: number, startY: number } | null} */
    drag = null;
    selected = -1; // tray stack picked with a tap, waiting for a tap on a cell
    hammerMode = false;
    hoverCell = -1;

    bannerText = '';
    bannerUntil = 0;
    overSince = 0;
    muted = false;

    // Scratch objects reused every frame so drawing makes no garbage.
    rect = new Rect2i(0, 0, 1, 1);
    point = new Vector2i(0, 0);

    /** @type {Record<string, AudioClip>} */
    sounds = {};

    configure() {
        return {
            displaySize: new Vector2i(SCREEN_W, SCREEN_H),
            maxCanvasSize: new Vector2i(720, 1280),
            targetFPS: 60,
            preferredOrientation: 'portrait',
            // The game owns vertical drags; without this a phone would scroll the page instead.
            isCapturingPointerScroll: true,
        };
    }

    async init() {
        // Palettes come in fixed sizes; 32 is the smallest that fits 16 colors plus the transparent slot 0.
        const palette = BT.paletteCreate(32);

        for (let i = 0; i < PICO8.length; i++) {
            palette.set(i + 1, new Color32(PICO8[i][0], PICO8[i][1], PICO8[i][2]));
        }

        BT.paletteSet(palette);

        const seed = readSeed();

        if (seed !== null) {
            BT.randomSeed(seed);
        }

        this.best = Number(loadStored(BEST_KEY)) || 0;
        this.muted = loadStored(MUTE_KEY) === '1';
        BT.audioMuteSet('main', this.muted);

        // Every sound is built by the engine's synth, so the game needs no audio files.
        const synth = (/** @type {object} */ params) => AudioClip.synth({ seed: 1, ...params });

        this.sounds = {
            place: await synth({ waveform: 'triangle', frequency: 220, duration: 0.09, pitchSweep: { toFrequency: 110 } }),
            hop: await synth({
                waveform: 'square',
                frequency: 520,
                duration: 0.05,
                dutyCycle: 0.25,
                volume: 0.5,
                envelope: { attack: 0.002, decay: 0.03, sustain: 0.2, release: 0.015 },
            }),
            clear: await synth({
                waveform: 'square',
                frequency: 660,
                duration: 0.28,
                dutyCycle: 0.5,
                volume: 0.6,
                pitchSweep: { toFrequency: 1320 },
                envelope: { attack: 0.005, decay: 0.1, sustain: 0.4, release: 0.12 },
            }),
            unlock: await synth({
                waveform: 'triangle',
                frequency: 330,
                duration: 0.3,
                pitchSweep: { toFrequency: 990 },
                vibrato: { rate: 18, depth: 20 },
            }),
            hammer: await synth({ waveform: 'noise', frequency: 180, duration: 0.22, volume: 0.7 }),
            swap: await synth({ waveform: 'sawtooth', frequency: 300, duration: 0.16, volume: 0.5, pitchSweep: { toFrequency: 700 } }),
            deny: await synth({ waveform: 'square', frequency: 110, duration: 0.12, volume: 0.5 }),
            over: await synth({ waveform: 'sawtooth', frequency: 440, duration: 0.8, volume: 0.6, pitchSweep: { toFrequency: 55 } }),
        };

        if (BT.isDevMode) {
            // Dev builds only: lets you poke at the running game from the browser console.
            /** @type {any} */ (window).hexen = this;
        }

        this.newGame();
        this.mode = 'title';

        return true;
    }

    newGame() {
        this.cells = buildCells();
        this.score = 0;
        this.numColors = colorCountForScore(0);
        this.hammers = START_HAMMERS;
        this.swaps = START_SWAPS;
        this.nextHammerAt = HAMMER_EVERY;
        this.nextSwapAt = SWAP_EVERY;
        this.busy = false;
        this.anim = null;
        this.flights = [];
        this.particles = [];
        this.popups = [];
        this.drag = null;
        this.selected = -1;
        this.hammerMode = false;
        this.hoverCell = -1;
        this.bannerText = '';
        this.fillTray();
        this.mode = 'play';
    }

    fillTray() {
        for (let i = 0; i < this.tray.length; i++) {
            this.tray[i] = makeTrayStack(BT.random, this.numColors);
        }
    }

    // --- Positions ---------------------------------------------------------------------------------------------------

    /** @param {number} index */
    cellX(index) {
        return BOARD_CX + this.cells[index].q * COL_STEP;
    }

    /** @param {number} index */
    cellY(index) {
        const cell = this.cells[index];

        return BOARD_CY + Math.round((cell.r + cell.q / 2) * ROW_STEP);
    }

    /** Is the point inside a cell-sized hexagon centered on (cx, cy)? */
    inHex(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ cx, /** @type {number} */ cy) {
        const row = y - (cy - CELL_ROWS.length / 2);

        return row >= 0 && row < CELL_ROWS.length && Math.abs(x - cx) <= CELL_ROWS[row];
    }

    /** The empty, unlocked cell under a point, or -1. */
    emptyCellAt(/** @type {number} */ x, /** @type {number} */ y) {
        let found = -1;
        let bestDistance = 18 * 18;

        for (let i = 0; i < this.cells.length; i++) {
            const cell = this.cells[i];

            if (cell.locked || cell.stack.length > 0) {
                continue;
            }

            const dx = x - this.cellX(i);
            const dy = (y - this.cellY(i)) * 1.5; // cells are squashed, so vertical distance counts for more
            const distance = dx * dx + dy * dy;

            if (distance < bestDistance) {
                bestDistance = distance;
                found = i;
            }
        }

        return found;
    }

    /** The stack under a point (front stacks win), or -1. Used by the hammer. */
    stackAt(/** @type {number} */ x, /** @type {number} */ y) {
        for (let i = this.cells.length - 1; i >= 0; i--) {
            const cell = this.cells[i];

            if (cell.locked || cell.stack.length === 0) {
                continue;
            }

            const cy = this.cellY(i);
            const height = cell.stack.length * PIECE_THICKNESS;
            const lift = Math.max(0, Math.min(height, cy - y));

            if (this.inHex(x, y, this.cellX(i), cy - lift)) {
                return i;
            }
        }

        return -1;
    }

    /** Which tray stack is under a point, or -1. */
    trayAt(/** @type {number} */ x, /** @type {number} */ y) {
        for (let i = 0; i < this.tray.length; i++) {
            if (this.tray[i] && Math.abs(x - TRAY_X[i]) <= 24 && y >= TRAY_Y - 30 && y <= TRAY_Y + 18) {
                return i;
            }
        }

        return -1;
    }

    // --- Update --------------------------------------------------------------------------------------------------------

    update() {
        this.readPointer();

        if (this.mode === 'play' && this.busy) {
            this.settleStep();
        }

        this.moveParticles();
    }

    readPointer() {
        for (let slot = 0; slot < POINTER_SLOTS; slot++) {
            if (BT.isPressed(BT.BTN_POINTER_A, slot)) {
                const pos = BT.pointerPos(slot);

                this.onPress(slot, pos.x, pos.y);
            }
        }

        // Where would a held or selected stack land? Used to light up the target cell.
        this.hoverCell = -1;

        if (this.drag) {
            const slot = this.drag.slot;

            if (BT.isDown(BT.BTN_POINTER_A, slot)) {
                const pos = BT.pointerPos(slot);

                this.drag.x = pos.x;
                this.drag.y = pos.y;
            }

            this.hoverCell = this.emptyCellAt(this.drag.x, this.dragBaseY());

            if (BT.isReleased(BT.BTN_POINTER_A, slot) || !BT.isDown(BT.BTN_POINTER_A, slot)) {
                this.onRelease();
            }
        } else if (this.selected !== -1 && BT.isPointerActive(0)) {
            const pos = BT.pointerPos(0);

            this.hoverCell = this.emptyCellAt(pos.x, pos.y);
        }
    }

    /** A dragged stack floats above a finger so the finger does not hide it; the mouse needs less room. */
    dragBaseY() {
        if (!this.drag) {
            return 0;
        }

        return this.drag.y - (this.drag.slot === 0 ? 4 : 26);
    }

    onPress(/** @type {number} */ slot, /** @type {number} */ x, /** @type {number} */ y) {
        if (this.mode === 'title') {
            this.newGame();
            this.play('place');

            return;
        }

        if (this.mode === 'over') {
            // A short pause so the tap that ended the game does not also restart it.
            if (BT.ticks - this.overSince > 45) {
                this.newGame();
                this.play('place');
            }

            return;
        }

        if (y >= BUTTON_Y && y < BUTTON_Y + BUTTON_H) {
            this.onButton(x);

            return;
        }

        if (this.busy || this.drag) {
            return;
        }

        if (this.hammerMode) {
            const target = this.stackAt(x, y);

            if (target === -1) {
                this.hammerMode = false;
                this.setBanner('');
            } else {
                this.smash(target);
            }

            return;
        }

        const trayIndex = this.trayAt(x, y);

        if (trayIndex !== -1) {
            this.drag = { index: trayIndex, slot, x, y, startX: x, startY: y };
            this.selected = -1;

            return;
        }

        if (this.selected !== -1) {
            const target = this.emptyCellAt(x, y);

            if (target === -1) {
                this.selected = -1;
            } else {
                this.place(this.selected, target);
            }
        }
    }

    onRelease() {
        const drag = this.drag;

        if (!drag) {
            return;
        }

        const target = this.emptyCellAt(drag.x, this.dragBaseY());
        const travelled = Math.abs(drag.x - drag.startX) + Math.abs(drag.y - drag.startY);

        this.drag = null;

        if (travelled < 6) {
            // A tap, not a drag: keep the stack selected and wait for a tap on a cell.
            this.selected = drag.index;
        } else if (target !== -1) {
            this.place(drag.index, target);
        } else {
            this.play('deny');
        }
    }

    onButton(/** @type {number} */ x) {
        if (x >= SOUND_BUTTON.x && x < SOUND_BUTTON.x + SOUND_BUTTON.w) {
            this.muted = !this.muted;
            BT.audioMuteSet('main', this.muted);
            saveStored(MUTE_KEY, this.muted ? '1' : '0');
            this.play('hop');

            return;
        }

        if (this.busy || this.drag) {
            return;
        }

        if (x >= HAMMER_BUTTON.x && x < HAMMER_BUTTON.x + HAMMER_BUTTON.w) {
            const hasStack = this.cells.some((cell) => !cell.locked && cell.stack.length > 0);

            if (this.hammerMode) {
                this.hammerMode = false;
                this.setBanner('');
            } else if (this.hammers > 0 && hasStack) {
                this.hammerMode = true;
                this.selected = -1;
                this.setBanner('TAP A STACK TO SMASH', 100000);
                this.play('hop');
            } else {
                this.play('deny');
            }

            return;
        }

        if (x >= SWAP_BUTTON.x && x < SWAP_BUTTON.x + SWAP_BUTTON.w) {
            if (this.swaps > 0) {
                this.swaps--;
                this.hammerMode = false;
                this.selected = -1;
                this.setBanner('');
                this.fillTray();
                this.play('swap');
            } else {
                this.play('deny');
            }
        }
    }

    place(/** @type {number} */ trayIndex, /** @type {number} */ cellIndex) {
        const stack = this.tray[trayIndex];

        if (!stack) {
            return;
        }

        this.cells[cellIndex].stack = stack;
        this.tray[trayIndex] = null;
        this.selected = -1;
        this.setBanner('');
        this.beginSettle(cellIndex);
        this.play('place');
    }

    smash(/** @type {number} */ cellIndex) {
        this.hammers--;
        this.hammerMode = false;
        this.setBanner('');
        this.burst(cellIndex, this.cells[cellIndex].stack.length);
        this.cells[cellIndex].stack = [];
        BT.paletteFlash(new Color32(255, 241, 232), 90);
        this.play('hammer');
        this.beginSettle(cellIndex);
    }

    beginSettle(/** @type {number} */ cellIndex) {
        this.busy = true;
        this.lastCell = cellIndex;
        this.combo = 0;
        this.anim = null;
        this.mergeTarget = -1;
    }

    /** One step of the board settling: start the next merge or clear, or keep the current one moving. */
    settleStep() {
        if (!this.anim) {
            const action = nextAction(this.cells, this.lastCell, this.mergeTarget);

            if (!action) {
                if (this.flights.length === 0) {
                    this.endTurn();
                }

                return;
            }

            this.anim = { ...action, left: action.count, wait: 0, done: 0 };
            this.mergeTarget = action.type === 'move' ? action.target : -1;

            if (action.type === 'clear') {
                this.combo++;
                this.play('clear', 1 + (this.combo - 1) * 0.15);

                const points = clearScore(action.count, this.combo);

                this.popups.push({
                    x: this.cellX(action.cell),
                    y: this.cellY(action.cell) - this.cells[action.cell].stack.length * PIECE_THICKNESS - 12,
                    life: 50,
                    text: this.combo > 1 ? `+${points} X${this.combo}` : `+${points}`,
                });
            }
        }

        const anim = this.anim;

        if (anim.type === 'move') {
            this.moveStep(anim);
        } else {
            this.clearStep(anim);
        }
    }

    /** Pieces hop from one stack to its neighbor, one after another. */
    moveStep(/** @type {any} */ anim) {
        if (anim.left > 0 && anim.wait <= 0) {
            const source = this.cells[anim.from].stack;
            const target = this.cells[anim.to].stack;
            const color = /** @type {number} */ (source.pop());
            const inAir = this.flights.filter((flight) => flight.to === anim.to).length;

            this.flights.push({
                x0: this.cellX(anim.from),
                y0: this.cellY(anim.from) - (source.length + 1) * PIECE_THICKNESS,
                x1: this.cellX(anim.to),
                y1: this.cellY(anim.to) - (target.length + inAir + 1) * PIECE_THICKNESS,
                t: 0,
                color,
                to: anim.to,
            });
            anim.left--;
            anim.wait = HOP_EVERY;
        }

        anim.wait--;

        for (let i = this.flights.length - 1; i >= 0; i--) {
            const flight = this.flights[i];

            flight.t++;

            if (flight.t >= HOP_TIME) {
                this.cells[flight.to].stack.push(flight.color);
                this.flights.splice(i, 1);
                anim.done++;
                this.play('hop', 0.8 + Math.min(anim.done, 12) * 0.06);
            }
        }

        if (anim.left === 0 && this.flights.length === 0) {
            this.lastCell = anim.to;
            this.anim = null;
        }
    }

    /** The top run of a stack pops off piece by piece and scores. */
    clearStep(/** @type {any} */ anim) {
        if (anim.wait <= 0 && anim.left > 0) {
            const stack = this.cells[anim.cell].stack;

            stack.pop();
            this.burst(anim.cell, 1, anim.color);
            this.score += clearScore(1, this.combo);
            anim.left--;
            anim.wait = POP_EVERY;
        }

        anim.wait--;

        if (anim.left === 0) {
            this.lastCell = anim.cell;
            this.anim = null;
        }
    }

    /** The board is at rest again: hand out rewards, refill the tray, and check whether the game can go on. */
    endTurn() {
        this.busy = false;

        let unlocked = false;

        for (let i = 0; i < this.cells.length; i++) {
            const cell = this.cells[i];

            if (cell.locked && this.score >= cell.unlockAt) {
                cell.locked = false;
                unlocked = true;
                this.burst(i, 6, -1);
            }
        }

        if (unlocked) {
            this.play('unlock');
            this.setBanner('NEW CELL UNLOCKED', 110);
        }

        while (this.score >= this.nextHammerAt) {
            this.nextHammerAt += HAMMER_EVERY;
            this.hammers = Math.min(MAX_HELPERS, this.hammers + 1);
            this.setBanner('+1 HAMMER', 110);
        }

        while (this.score >= this.nextSwapAt) {
            this.nextSwapAt += SWAP_EVERY;
            this.swaps = Math.min(MAX_HELPERS, this.swaps + 1);
            this.setBanner('+1 SWAP', 110);
        }

        const colors = colorCountForScore(this.score);

        if (colors > this.numColors) {
            this.numColors = colors;
            this.setBanner('NEW COLOR!', 140);
        }

        if (this.tray.every((stack) => stack === null)) {
            this.fillTray();
        }

        if (this.score > this.best) {
            this.best = this.score;
            saveStored(BEST_KEY, String(this.best));
        }

        if (!hasEmptyCell(this.cells)) {
            if (this.hammers > 0) {
                this.setBanner('BOARD FULL - USE HAMMER', 100000);
            } else {
                this.mode = 'over';
                this.overSince = BT.ticks;
                this.play('over');
            }
        }
    }

    setBanner(/** @type {string} */ text, duration = 0) {
        this.bannerText = text;
        this.bannerUntil = BT.ticks + duration;
    }

    play(/** @type {string} */ name, pitch = 1) {
        const clip = this.sounds[name];

        if (clip) {
            BT.soundPlay(clip, { pitch });
        }
    }

    /** Throws a few colored specks out of the top of a stack. color -1 means "unlock sparkle". */
    burst(/** @type {number} */ cellIndex, /** @type {number} */ pieces, /** @type {number} */ color = -2) {
        if (BT.isReducedMotionPreferred) {
            return;
        }

        const stack = this.cells[cellIndex].stack;
        const x = this.cellX(cellIndex);
        const y = this.cellY(cellIndex) - stack.length * PIECE_THICKNESS;

        for (let i = 0; i < pieces * 3 && this.particles.length < 150; i++) {
            const pieceColor = color === -2 ? stack[Math.min(stack.length - 1, Math.floor(i / 3))] : color;

            this.particles.push({
                x: x + BT.random.int(21) - 10,
                y: y + BT.random.int(9) - 4,
                vx: (BT.random.int(41) - 20) / 14,
                vy: -(BT.random.int(30) + 10) / 14,
                life: 18 + BT.random.int(14),
                color: pieceColor < 0 ? WHITE : PIECES[pieceColor].top,
            });
        }
    }

    moveParticles() {
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const particle = this.particles[i];

            particle.x += particle.vx;
            particle.y += particle.vy;
            particle.vy += 0.12;
            particle.life--;

            if (particle.life <= 0) {
                this.particles.splice(i, 1);
            }
        }

        for (let i = this.popups.length - 1; i >= 0; i--) {
            const popup = this.popups[i];

            popup.life--;

            if (popup.life % 2 === 0) {
                popup.y--;
            }

            if (popup.life <= 0) {
                this.popups.splice(i, 1);
            }
        }
    }

    // --- Drawing ---------------------------------------------------------------------------------------------------------

    render() {
        BT.clear(BLACK);

        if (this.mode === 'title') {
            this.drawTitle();

            return;
        }

        this.drawBoard();
        this.drawTray();
        this.drawButtons();
        this.drawHud();

        if (this.mode === 'over') {
            this.drawGameOver();
        }
    }

    box(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ color) {
        BT.drawRectFill(this.rect.set(x, y, w, h), color);
    }

    text(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ color, /** @type {string} */ text) {
        BT.systemPrint(this.point.set(x, y), color, text);
    }

    textCentered(/** @type {number} */ cx, /** @type {number} */ y, /** @type {number} */ color, /** @type {string} */ text) {
        this.text(cx - Math.floor((text.length * FONT_W) / 2), y, color, text);
    }

    /** Fills a hexagon row by row. `fromRow` skips the top rows (used for pieces hidden under other pieces). */
    hex(/** @type {number[]} */ rows, /** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ color, fromRow = 0) {
        const top = cy - rows.length / 2;

        for (let row = fromRow; row < rows.length; row++) {
            BT.drawRectFill(this.rect.set(cx - rows[row], top + row, rows[row] * 2, 1), color);
        }
    }

    /** Draws one piece with its top face centered on (cx, cy). */
    piece(/** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ color, covered = false) {
        // A covered piece only shows its lower edge, so the rows hidden by the piece above are skipped.
        const fromRow = covered ? PIECE_ROWS.length / 2 - 1 : 0;

        this.hex(PIECE_ROWS, cx, cy + 1, PIECES[color].side, fromRow);
        this.hex(PIECE_ROWS, cx, cy, PIECES[color].top, fromRow);

        if (!covered) {
            // A dark back edge keeps the top face apart from a same-colored stack standing behind it.
            const top = cy - PIECE_ROWS.length / 2;

            BT.drawRectFill(this.rect.set(cx - PIECE_ROWS[0], top, PIECE_ROWS[0] * 2, 1), PIECES[color].side);
        }
    }

    /** Draws a stack standing on a cell centered on (cx, cy). */
    stack(/** @type {number} */ cx, /** @type {number} */ cy, /** @type {number[]} */ stack) {
        for (let i = 0; i < stack.length; i++) {
            this.piece(cx, cy - (i + 1) * PIECE_THICKNESS, stack[i], i < stack.length - 1);
        }
    }

    drawBoard() {
        // Cells first, back row to front row.
        for (let i = 0; i < this.cells.length; i++) {
            const cell = this.cells[i];
            const x = this.cellX(i);
            const y = this.cellY(i);

            if (cell.locked) {
                this.hex(CELL_ROWS, x, y, DARK_BLUE);
                this.textCentered(x, y - 7, LAVENDER, String(cell.unlockAt));
            } else {
                this.hex(CELL_ROWS, x, y + 2, DARK_BLUE);
                this.hex(CELL_ROWS, x, y, i === this.hoverCell ? LIGHT_GREY : DARK_GREY);
            }
        }

        // Then the stacks, so a tall stack in front covers what stands behind it.
        const hammerBlink = this.hammerMode && BT.ticks % 30 < 15;

        for (let i = 0; i < this.cells.length; i++) {
            const cell = this.cells[i];

            if (cell.stack.length > 0) {
                const lift = hammerBlink ? 1 : 0;

                this.stack(this.cellX(i), this.cellY(i) - lift, cell.stack);
            }
        }

        for (const flight of this.flights) {
            const progress = flight.t / HOP_TIME;
            const x = Math.round(flight.x0 + (flight.x1 - flight.x0) * progress);
            const arc = Math.sin(progress * Math.PI) * HOP_HEIGHT;
            const y = Math.round(flight.y0 + (flight.y1 - flight.y0) * progress - arc);

            this.piece(x, y, flight.color);
        }

        for (const particle of this.particles) {
            this.box(Math.round(particle.x), Math.round(particle.y), 2, 2, particle.color);
        }

        for (const popup of this.popups) {
            this.textCentered(popup.x + 1, popup.y + 1, BLACK, popup.text);
            this.textCentered(popup.x, popup.y, popup.life % 8 < 4 ? WHITE : YELLOW, popup.text);
        }
    }

    drawTray() {
        this.box(4, TRAY_Y - 32, SCREEN_W - 8, 1, DARK_BLUE);

        for (let i = 0; i < this.tray.length; i++) {
            const stack = this.tray[i];
            const held = this.drag && this.drag.index === i;

            if (!stack || held) {
                continue;
            }

            const lift = this.selected === i ? 4 + (BT.ticks % 40 < 20 ? 1 : 0) : 0;

            if (this.selected === i) {
                this.hex(CELL_ROWS, TRAY_X[i], TRAY_Y + 2, LAVENDER);
            }

            this.stack(TRAY_X[i], TRAY_Y - lift, stack);
        }

        if (this.drag) {
            const stack = this.tray[this.drag.index];

            if (stack) {
                this.stack(this.drag.x, this.dragBaseY(), stack);
            }
        }
    }

    drawButtons() {
        const dim = this.busy || this.mode !== 'play';

        this.button(HAMMER_BUTTON, `HAMMER ${this.hammers}`, this.hammerMode, dim || this.hammers === 0);
        this.button(SOUND_BUTTON, this.muted ? 'SND OFF' : 'SND ON', false, this.muted);
        this.button(SWAP_BUTTON, `SWAP ${this.swaps}`, false, dim || this.swaps === 0);
    }

    button(/** @type {{ x: number, w: number }} */ area, /** @type {string} */ label, /** @type {boolean} */ active, /** @type {boolean} */ dim) {
        const face = active ? YELLOW : dim ? DARK_BLUE : LAVENDER;
        const ink = active ? BLACK : dim ? LAVENDER : WHITE;

        this.box(area.x, BUTTON_Y + 2, area.w, BUTTON_H - 2, active ? ORANGE : BLACK);
        this.box(area.x + 1, BUTTON_Y + 1, area.w - 2, BUTTON_H - 2, DARK_BLUE);
        this.box(area.x + 1, BUTTON_Y, area.w - 2, BUTTON_H - 3, face);
        this.textCentered(area.x + Math.floor(area.w / 2), BUTTON_Y + 4, ink, label);
    }

    drawHud() {
        const best = `BEST ${this.best}`;

        this.text(4, 3, WHITE, `SCORE ${this.score}`);
        this.text(SCREEN_W - 4 - best.length * FONT_W, 3, LAVENDER, best);

        if (this.bannerText && BT.ticks < this.bannerUntil) {
            this.textCentered(BOARD_CX, 19, BT.ticks % 20 < 10 ? YELLOW : WHITE, this.bannerText);

            return;
        }

        let nextUnlock = 0;

        for (const cell of this.cells) {
            if (cell.locked && (nextUnlock === 0 || cell.unlockAt < nextUnlock)) {
                nextUnlock = cell.unlockAt;
            }
        }

        if (nextUnlock > 0) {
            this.textCentered(BOARD_CX, 19, DARK_GREY, `NEXT CELL AT ${nextUnlock}`);
        }
    }

    drawGameOver() {
        this.box(18, 96, 144, 96, BLACK);
        this.box(20, 98, 140, 92, DARK_BLUE);
        this.box(20, 98, 140, 1, LAVENDER);
        this.box(20, 189, 140, 1, LAVENDER);
        this.textCentered(BOARD_CX, 106, RED, 'GAME OVER');
        this.textCentered(BOARD_CX, 128, WHITE, `SCORE ${this.score}`);
        this.textCentered(BOARD_CX, 144, this.score >= this.best && this.score > 0 ? YELLOW : LAVENDER, `BEST ${this.best}`);

        if (BT.ticks - this.overSince > 45 && BT.ticks % 60 < 40) {
            this.textCentered(BOARD_CX, 168, PEACH, 'TAP TO PLAY AGAIN');
        }
    }

    drawTitle() {
        // The name in big block letters, each one a different piece color.
        const word = 'HEXEN';
        const block = 5;
        const startX = Math.floor((SCREEN_W - (word.length * 6 - 1) * block) / 2);

        for (let i = 0; i < word.length; i++) {
            const shape = LETTERS[/** @type {'H' | 'E' | 'X' | 'N'} */ (word[i])];
            const colors = PIECES[i % 5];
            const bob = Math.round(Math.sin(BT.ticks / 20 + i * 0.9) * 2);

            for (let row = 0; row < shape.length; row++) {
                for (let col = 0; col < shape[row].length; col++) {
                    if (shape[row][col] === '1') {
                        const x = startX + (i * 6 + col) * block;
                        const y = 44 + bob + row * block;

                        this.box(x, y + 2, block, block, colors.side);
                        this.box(x, y, block, block, colors.top);
                    }
                }
            }
        }

        // Three sample stacks under the name.
        this.hex(CELL_ROWS, 46, 128, DARK_GREY);
        this.hex(CELL_ROWS, 90, 128, DARK_GREY);
        this.hex(CELL_ROWS, 134, 128, DARK_GREY);
        this.stack(46, 126, [1, 1, 0, 0, 0]);
        this.stack(90, 126, [2, 2, 2, 2, 2, 2, 2]);
        this.stack(134, 126, [0, 3, 3, 1]);

        this.textCentered(BOARD_CX, 160, WHITE, 'DRAG STACKS ONTO THE BOARD');
        this.textCentered(BOARD_CX, 178, LIGHT_GREY, 'SAME COLORS ON TOP MERGE');
        this.textCentered(BOARD_CX, 196, LIGHT_GREY, `${CLEAR_COUNT} OF ONE COLOR CLEAR`);
        this.textCentered(BOARD_CX, 214, LIGHT_GREY, 'DO NOT FILL THE BOARD');

        if (this.best > 0) {
            this.textCentered(BOARD_CX, 244, LAVENDER, `BEST ${this.best}`);
        }

        if (BT.ticks % 60 < 40) {
            this.textCentered(BOARD_CX, 274, YELLOW, 'TAP TO START');
        }
    }

    // The game as plain numbers, for tests and for `BT.testState()` in the browser console.
    testState() {
        return {
            mode: this.mode,
            score: this.score,
            best: this.best,
            numColors: this.numColors,
            hammers: this.hammers,
            swaps: this.swaps,
            busy: this.busy,
            hammerMode: this.hammerMode,
            selected: this.selected,
            muted: this.muted,
            banner: BT.ticks < this.bannerUntil ? this.bannerText : '',
            tray: this.tray.map((stack, i) => ({ x: TRAY_X[i], y: TRAY_Y, stack })),
            cells: this.cells.map((cell, i) => ({
                x: this.cellX(i),
                y: this.cellY(i),
                locked: cell.locked,
                unlockAt: cell.unlockAt,
                stack: cell.stack,
            })),
            buttons: { y: BUTTON_Y + 10, hammerX: 34, soundX: 90, swapX: 146 },
        };
    }
}

bootstrap(Game);
