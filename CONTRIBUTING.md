# Contributing to Hexen

Thanks for helping.

## Before you start

Open an issue first for anything larger than a small fix, so the idea can be agreed on.

## Development

Requirements: [Bun](https://bun.sh) (the version is pinned in `package.json`).

```sh
bun install
bun run dev        # play at the address it prints
bun test           # rule tests (tests/logic.test.js)
bun run build      # finished game in dist/
```

Install the local checks once (secret scan and basic hygiene before every commit and push):

```sh
pre-commit install
```

## Pull requests

- One change per pull request; keep it small enough to review.
- Add or update tests in `tests/` for every change to the game rules; CI must be green before merge.
- Visible changes need screenshots in the pull request description.
- Use Bun only; do not add `package-lock.json` or other lockfiles.
- Never commit secrets or `.env` files; the pre-commit hook will stop them.
