// Animated ASCII fire for <pre data-ascii-fire> elements (used by post themes).
//
// Uses the classic "Doom fire" spread: every frame, each cell's heat moves one row up,
// shifted randomly left/right and randomly cooled. That randomness is what breaks the
// heat into separate, flickering flame tongues.
//
// The fire flares up at the launch (window.evLaunched, see scripts/transitions.js),
// burns for a moment, then slows down and freezes, so nothing keeps moving while you read.
//
// Options (data attributes):
//   data-cols / data-rows   grid size (default 160 x 77)
//   data-source             "corner": hottest under the nozzle, with a weaker glow in the
//                           bottom-left corner that also climbs the left edge.
//                           "plume": a narrow hot core under the nozzle with a wide, weaker
//                           base; near the ground the flames spread out sideways.
//                           (default "corner")
//   data-nozzle             where the exhaust hits, 0..1 across the box (default 0.30)
//   data-nozzle-from        CSS selector; if set, the nozzle is the horizontal center of
//                           that element (keeps the fire under a rocket at any screen size)
//   data-burn               ms of full-speed burning after the launch (default 1000)
//   data-settle             ms over which it slows to a stop after that (default 1800)

(function () {
    // Upright glyphs only, so the flames read as rising rather than as diagonal noise.
    const RAMP = " .'`^:;!i|l)(1{}*xo#%@";
    const MAX = 48;                                    // hottest heat value
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const launched = window.evLaunched || Promise.resolve();

    document.querySelectorAll('pre[data-ascii-fire]').forEach((pre) => {
        const W = Number(pre.dataset.cols) || 160;
        const H = Number(pre.dataset.rows) || 77;
        const source = pre.dataset.source || 'corner';
        const burn = pre.dataset.burn ? Number(pre.dataset.burn) : 1000;
        const settle = pre.dataset.settle ? Number(pre.dataset.settle) : 1800;
        const heat = new Float32Array(W * H);
        // Cooling per row is scaled so the flames reach the same fraction of the box
        // whatever the row count (tuned at 77 rows).
        const coolScale = 3.2 * 77 / H;
        let t = 0;
        let flare = 1;                                 // extra heat right at launch

        let nozzle = pre.dataset.nozzle ? Number(pre.dataset.nozzle) : 0.30;
        const nozzleEl = pre.dataset.nozzleFrom && document.querySelector(pre.dataset.nozzleFrom);
        if (nozzleEl) {
            const box = pre.parentElement.getBoundingClientRect();
            const r = nozzleEl.getBoundingClientRect();
            nozzle = (r.left + r.width / 2 - box.left) / box.width;
        }
        const nozzleX = nozzle * W;

        // Source strength along the bottom (by column) and up the left wall (by row).
        const bottom = Array.from({ length: W }, (_, x) => {
            const d = x / W;
            if (source === 'plume') {
                return Math.exp(-Math.pow((d - nozzle) / 0.06, 2))
                     + 0.5 * Math.exp(-Math.pow((d - nozzle) / 0.30, 2));
            }
            return Math.exp(-Math.pow((d - nozzle) / 0.10, 2))
                 + 0.35 * Math.exp(-Math.pow(d / 0.35, 2));
        });
        const wall = Array.from({ length: H }, (_, y) =>
            source === 'corner' ? 0.4 * Math.max(0, 1 - Math.pow((H - 1 - y) / (H * 0.3), 1.5)) : 0);

        function feed() {
            t += 1;
            const pulse = (0.88 + 0.12 * Math.sin(t * 0.09) * Math.sin(t * 0.037)) * flare;
            for (let x = 0; x < W; x++) {
                // Slowly moving hot spots along the base: these become separate flame tongues.
                const tongues = 0.55 + 0.45 * Math.sin(x * 0.33 + t * 0.12 + 2 * Math.sin(x * 0.11 - t * 0.04));
                heat[(H - 1) * W + x] = Math.min(MAX, MAX * bottom[x] * pulse * tongues * (0.85 + Math.random() * 0.15));
            }
            for (let y = 0; y < H; y++) {
                const v = Math.min(MAX, MAX * wall[y] * pulse * (0.6 + Math.random() * 0.4));
                if (v > heat[y * W]) heat[y * W] = v;
            }
        }

        function step() {
            feed();
            const ground = H * 0.75;
            for (let x = 0; x < W; x++) {
                const away = x < nozzleX ? -1 : 1;
                for (let y = 1; y < H; y++) {
                    const v = heat[y * W + x];
                    let dx;
                    if (source === 'plume' && y > ground && Math.random() < 0.5) {
                        dx = away;                     // near the ground: pushed out from under the nozzle
                    } else {
                        const r = (Math.random() * 4) | 0;
                        dx = r === 0 ? -1 : r === 3 ? 1 : 0;
                    }
                    const nx = Math.min(W - 1, Math.max(0, x + dx));
                    const cool = Math.random() < 0.6 ? Math.random() * coolScale : 0;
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

        // Warm up so the fire is already burning on first paint.
        for (let i = 0; i < H * 2; i++) step();

        if (reduceMotion) {
            render();
            if (window.fitAscii) window.fitAscii(pre);
            return;
        }

        flare = 1.35;
        render();
        if (window.fitAscii) window.fitAscii(pre);

        // Held on the first frame until the launch (after the page transition).
        launched.then(() => {
            const start = performance.now();
            let last = 0;
            function loop(now) {
                const elapsed = now - start;
                // Launch flare decays over the first second.
                flare = 1 + 0.35 * Math.exp(-elapsed / 500);
                // Full speed while burning, then frames get further apart until it stops.
                const p = Math.max(0, (elapsed - burn) / settle);
                if (p >= 1) return;                    // frozen on the last frame
                const interval = 50 + 600 * p * p;
                if (now - last > interval) {
                    step();
                    render();
                    last = now;
                }
                requestAnimationFrame(loop);
            }
            requestAnimationFrame(loop);
        });
    });
})();
