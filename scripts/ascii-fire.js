// Animated ASCII fire for <pre data-ascii-fire> elements (used by post themes).
//
// Uses the classic "Doom fire" spread: every frame, each cell's heat moves one row up,
// shifted randomly left/right and randomly cooled. That randomness is what breaks the
// heat into separate, flickering flame tongues. Heat is fed in along the bottom edge
// (hottest at the left) and up the left wall, so the flames pool in the bottom-left
// corner, climb the wall, and lick up and out to the right.
//
// Options (data attributes):
//   data-cols / data-rows   grid size (default 160 x 77)

(function () {
    const RAMP = " .,:;-~=+*xoO#%@";
    const MAX = 48;                                    // hottest heat value
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    document.querySelectorAll('pre[data-ascii-fire]').forEach((pre) => {
        const W = Number(pre.dataset.cols) || 160;
        const H = Number(pre.dataset.rows) || 77;
        const heat = new Float32Array(W * H);
        let t = 0;

        // Source strength along the bottom (by column) and up the left wall (by row).
        const bottom = Array.from({ length: W }, (_, x) => Math.exp(-Math.pow(x / (W * 0.42), 2)));
        const wall = Array.from({ length: H }, (_, y) => Math.max(0, 1 - Math.pow((H - 1 - y) / (H * 0.55), 1.5)));

        function feed() {
            t += 1;
            const pulse = 0.88 + 0.12 * Math.sin(t * 0.09) * Math.sin(t * 0.037);   // the fire "breathes"
            for (let x = 0; x < W; x++) {
                // Slowly moving hot spots along the base: these become separate flame tongues.
                const tongues = 0.55 + 0.45 * Math.sin(x * 0.33 + t * 0.12 + 2 * Math.sin(x * 0.11 - t * 0.04));
                heat[(H - 1) * W + x] = MAX * bottom[x] * pulse * tongues * (0.85 + Math.random() * 0.15);
            }
            for (let y = 0; y < H; y++) {
                const v = MAX * wall[y] * pulse * (0.6 + Math.random() * 0.4);
                if (v > heat[y * W]) heat[y * W] = v;
            }
        }

        function step() {
            feed();
            for (let x = 0; x < W; x++) {
                for (let y = 1; y < H; y++) {
                    const src = y * W + x;
                    const v = heat[src];
                    const r = (Math.random() * 4) | 0;
                    // Random sideways shift, slightly biased right (the exhaust pushes the flames).
                    const dx = r === 0 ? -1 : r === 3 ? 1 : (Math.random() < 0.6 ? 0 : 1);
                    const nx = Math.min(W - 1, Math.max(0, x + dx));
                    const cool = Math.random() < 0.55 ? (Math.random() * 1.6) : 0;
                    heat[(y - 1) * W + nx] = v > cool ? v - cool : 0;
                }
            }
        }

        function render() {
            const n = RAMP.length - 1;
            const lines = new Array(H);
            for (let y = 0; y < H; y++) {
                let row = '';
                for (let x = 0; x < W; x++) {
                    const v = heat[y * W + x] / MAX;
                    // Boost so most of the body of the fire uses dense characters.
                    row += v < 0.06 ? ' ' : RAMP[Math.min(n, Math.ceil(Math.pow(v, 0.7) * n * 1.15))];
                }
                lines[y] = row;
            }
            pre.textContent = lines.join('\n');
        }

        // Warm up so the corner is already burning on first paint.
        for (let i = 0; i < H * 2; i++) step();
        render();
        if (window.fitAscii) window.fitAscii(pre);

        if (reduceMotion) return;
        let last = 0;
        function loop(now) {
            if (now - last > 50) {                     // ~20 fps is plenty for ASCII
                step();
                render();
                last = now;
            }
            requestAnimationFrame(loop);
        }
        requestAnimationFrame(loop);
    });
})();
