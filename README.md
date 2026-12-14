# Hexen

A hex stack sorting puzzle built with [BLIT386](https://blit386.dev), in a PICO-8 palette.

| Title | Early game | Later |
| :---: | :---: | :---: |
| ![Title screen](docs/title.png) | ![Early game: a red stack clearing for +10](docs/early.png) | ![Later: more cells unlocked and a fourth color](docs/midgame.png) |

## How to play

- Drag a stack from the tray onto an empty cell (or tap the stack, then tap a cell).
- Touching stacks with the same color on top all gather on one stack.
- 10 pieces of one color on top of a stack clear and score. Several clears in one move score more.
- Locked cells show the score that opens them. More colors join as the score grows.
- **Hammer** removes one stack. **Swap** deals three new stacks. More of both are earned by scoring.
- The game ends when the board is full and no hammer is left.

## Run it

```sh
bun install
bun run dev        # play at the address it prints
bun run build      # finished game in dist/
bun test           # rule tests (tests/logic.test.js)
```

Add `?seed=42` to the address for the same stacks every run.

## Files

- `src/logic.js` - the rules (board, merging, clearing, difficulty numbers at the top of the file).
- `src/game.js` - drawing, pointer input, animation, sound.

## License

[MIT](LICENSE)
