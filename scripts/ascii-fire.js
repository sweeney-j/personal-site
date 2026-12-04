// Animated ASCII fire for <pre data-ascii-fire> elements (used by post themes).
//
// Uses the classic "Doom fire" spread: every frame, each cell's heat moves one row up,
// shifted randomly left/right and randomly cooled. That randomness is what breaks the
// heat into separate, flickering flame tongues.
//
// The fire flares up at the launch (window.evLaunched, see scripts/transitions.js),
// burns for a moment, then slows down and freezes, so nothing keeps moving while you read.
// The "corner" fire also billows while it burns: it ignites with a flare that spreads
// out along the ground, flickers, its tongues lick sideways, and puffs break off and
// rise. All of that calms down with the rocket's ease-out (data-settle) before it stops.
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
        const lively = source === 'corner';
        let t = 0;
        let flare = 1;                                 // extra heat right at launch
        // Lively mode (corner): 0..1 strength of the billowing (1 while burning, then
        // fades out), 0..1 ignition (wide spread right at launch), smoothed flicker.
        let energy = 0;
        let ignition = 0;
        let flicker = 1;
        let nextPuff = 0;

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
        // Corner fire at ignition: the blast spreads wide along the ground.
        const bottomWide = bottom.map((b, x) =>
            Math.max(b, 0.9 * Math.exp(-Math.pow((x / W - nozzle) / 0.28, 2))));
        const wall = Array.from({ length: H }, (_, y) =>
            source === 'corner' ? 0.4 * Math.max(0, 1 - Math.pow((H - 1 - y) / (H * 0.3), 1.5)) : 0);

        // A rising puff: a ragged blob of heat stamped in the upper body of the fire, inside
        // the visible part of the mask. The spread step carries it up and shreds it, so it
        // detaches and fades as it climbs.
        function puff() {
            const cx = (nozzle + (Math.random() - 0.4) * 0.3) * W;
            const cy = H * (0.55 + Math.random() * 0.2);
            const ry = 2.5 + Math.random() * 2.5;
            const rx = ry * 1.7;                       // cells are taller than wide
            const v = MAX * (0.55 + Math.random() * 0.35) * energy;
            for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
                for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
                    if (x < 0 || x >= W || y < 1 || y >= H) continue;
                    const d = Math.pow((x - cx) / rx, 2) + Math.pow((y - cy) / ry, 2);
                    if (d < 1 && Math.random() < 0.92) {
                        heat[y * W + x] = Math.max(heat[y * W + x], v * (1 - 0.5 * d));
                    }
                }
            }
        }

        function feed() {
            t += 1;
            let pulse = (0.88 + 0.12 * Math.sin(t * 0.09) * Math.sin(t * 0.037)) * flare;
            if (lively && energy > 0) {
                // Flicker: a jittery, smoothed random intensity.
                flicker = 0.55 * flicker + 0.45 * (0.7 + Math.random() * 0.6);
                pulse *= 1 + energy * (flicker - 1);
                if (t >= nextPuff && energy > 0.15) {
                    puff();
                    nextPuff = t + 3 + Math.random() * 7 / energy;
                }
            }
            for (let x = 0; x < W; x++) {
                // Slowly moving hot spots along the base: these become separate flame tongues.
                // While billowing they move faster.
                const speed = 1 + 3 * energy;
                const tongues = 0.55 + 0.45 * Math.sin(x * 0.33 + t * 0.12 * speed + 2 * Math.sin(x * 0.11 - t * 0.04 * speed));
                const src = ignition ? bottom[x] + (bottomWide[x] - bottom[x]) * ignition : bottom[x];
                heat[(H - 1) * W + x] = Math.min(MAX, MAX * src * pulse * tongues * (0.85 + Math.random() * 0.15));
            }
            for (let y = 0; y < H; y++) {
                const v = Math.min(MAX, MAX * wall[y] * pulse * (0.6 + Math.random() * 0.4));
                if (v > heat[y * W]) heat[y * W] = v;
            }
        }

        function step() {
            feed();
            const ground = H * 0.75;
            // Billowing: flames burn a little taller, and a sideways drift that travels up
            // the fire makes the tongues sway and lick left and right.
            const cooling = coolScale * (1 - 0.12 * energy);
            for (let x = 0; x < W; x++) {
                const away = x < nozzleX ? -1 : 1;
                for (let y = 1; y < H; y++) {
                    const v = heat[y * W + x];
                    let dx;
                    const sway = energy && 0.6 * energy * Math.sin(y * 0.16 + t * 0.45 + x * 0.05)
                                                       * Math.sin(t * 0.13 + x * 0.02);
                    if (source === 'plume' && y > ground && Math.random() < 0.5) {
                        dx = away;                     // near the ground: pushed out from under the nozzle
                    } else if (lively && y > H * 0.8 && Math.random() < 0.6 * ignition) {
                        dx = away;                     // ignition: blast pushed out along the ground
                    } else if (sway && Math.random() < Math.abs(sway)) {
                        dx = sway > 0 ? 1 : -1;
                    } else {
                        const r = (Math.random() * 4) | 0;
                        dx = r === 0 ? -1 : r === 3 ? 1 : 0;
                    }
                    const nx = Math.min(W - 1, Math.max(0, x + dx));
                    const cool = Math.random() < 0.6 ? Math.random() * cooling : 0;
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

        const sig = window.pageSignal;
        // Held on the first frame until the launch (after the page transition).
        launched.then(() => {
            if ((sig && sig.aborted) || !pre.isConnected) return;
            const start = performance.now();
            let last = 0;
            function loop(now) {
                if ((sig && sig.aborted) || !pre.isConnected) return;
                const elapsed = now - start;
                // Full speed while burning, then frames get further apart until it stops.
                const p = Math.max(0, (elapsed - burn) / settle);
                if (p >= 1) return;                    // frozen on the last frame
                let interval;
                if (lively) {
                    // Ignition flare and spread over the first half second; billowing
                    // at ~30 fps, easing out with the rocket and gone well before the
                    // freeze, so the fire comes to rest looking as calm as before.
                    ignition = Math.exp(-elapsed / 300);
                    flare = 1 + 0.5 * ignition;
                    energy = Math.pow(Math.max(0, 1 - p / 0.4), 2);
                    interval = 33 + 350 * p * p;
                } else {
                    // Launch flare decays over the first second.
                    flare = 1 + 0.35 * Math.exp(-elapsed / 500);
                    interval = 50 + 600 * p * p;
                }
                if (now - last > interval - 4) {
                    // Once the billowing is over, the sim takes a few steps per frame
                    // while the display slows, so it relaxes into a calm shape (like the
                    // reduced-motion frame) before it freezes.
                    const n = lively && energy === 0 ? 3 : 1;
                    for (let i = 0; i < n; i++) step();
                    render();
                    last = now;
                }
                requestAnimationFrame(loop);
            }
            requestAnimationFrame(loop);
        });
    });
})();
