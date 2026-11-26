import { defineConfig } from 'vite';
import { blit386 } from 'blit386/vite';

// Vite is the little web server that runs the game while you work on it.
// The blit386() plugin makes edits appear in the running game without restarting it (hot reload).
export default defineConfig({
    plugins: [blit386()],
});
