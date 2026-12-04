// Cracked ASCII glass for the escape-velocity-glass theme
// (src/themes/escape-velocity-glass.html).
//
// A pane of glass is fixed across the screen. The launching rocket breaks up through
// it: below the crack the rocket is ASCII, above it the real ship. The crack polyline
// below is the single source of truth for both:
//   - the ASCII glass, drawn along it, and
//   - the complementary clip-paths that split the two rocket copies along it.
// Everything is computed from the rocket's layout box and rotation, so it holds at any
// window size and stays in screen space while the rocket moves.
//
// Markup: .ev-glass[data-rocket][data-hit] holds four empty parts
// (.ev-glass-crack, -span, -shatter, -splinters, each with a <pre>); the two rocket
// copies sit in .ev-glass-below and .ev-glass-above.
//   data-rocket  selector of a rocket box (both copies share size and transform)
//   data-hit     "x y": where the crack crosses the rocket's axis at rest, in rocket box
//                units (230 x 1376, same as the art)
// Once the nose is through, .is-pierced is added to the scene (CSS shatters the glass).

(function () {
    const glass = document.querySelector('.ev-glass');
    if (!glass) return;
    const scene = glass.closest('.ev-scene');
    const rocket = document.querySelector(glass.dataset.rocket);
    const above = document.querySelector('.ev-glass-above');
    const below = document.querySelector('.ev-glass-below');
    const [hitX, hitY] = glass.dataset.hit.split(' ').map(Number);
    const BOX_W = 230, BOX_H = 1376;
    const TIP_Y = 42;                                  // nose tip, rocket box units
    // Hull width (box units) down the rocket art, from the nose: [box y, width].
    const HULL = [[42, 10], [106, 14], [115, 22], [122, 35], [150, 35], [160, 39], [200, 59],
                  [262, 59], [274, 64], [310, 88], [1376, 88]];
    function hullWidthAt(by) {
        for (let i = 1; i < HULL.length; i++) {
            if (by <= HULL[i][0]) {
                const f = Math.max(0, (by - HULL[i - 1][0]) / (HULL[i][0] - HULL[i - 1][0]));
                return HULL[i - 1][1] + f * (HULL[i][1] - HULL[i - 1][1]);
            }
        }
        return HULL[HULL.length - 1][1];
    }

    // The crack, as offsets from the hit point in rocket heights (screen axes, y down).
    // Roughly level across the rocket, wavy out to the left; on the right it runs a
    // little further, then turns down (TAIL).
    const CRACK = [
        [-0.300, 0.010], [-0.270, 0.006], [-0.252, 0.016], [-0.226, 0.010], [-0.205, 0.019],
        [-0.175, 0.012], [-0.150, -0.004], [-0.105, -0.008], [-0.060, -0.004], [-0.025, -0.008],
        [0.010, 0.000], [0.040, -0.004], [0.076, -0.002],
    ];
    const TAIL = [
        [0.076, -0.002], [0.086, 0.020], [0.081, 0.050], [0.092, 0.080], [0.086, 0.112],
        [0.096, 0.140], [0.092, 0.160],
    ];

    // Small seeded PRNG, so the glass looks the same on every visit and at every size.
    function rng(seed) {
        return function () {
            seed |= 0; seed = seed + 0x6D2B79F5 | 0;
            let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    // Maps a point in rocket box units to screen px, for a given CSS transform matrix
    // (transform-origin is the bottom center of the box, see escape-velocity-moon.css).
    function toScreen(m, bx, by) {
        const w = rocket.offsetWidth, h = rocket.offsetHeight;
        const ox = rocket.offsetLeft + w / 2, oy = rocket.offsetTop + h;
        const x = bx / BOX_W * w - w / 2, y = by / BOX_H * h - h;
        return [ox + m.a * x + m.c * y + m.e, oy + m.b * x + m.d * y + m.f];
    }

    let crackPts = [];                                 // screen px, the clip polyline
    function crackYAt(x) {
        const p = crackPts;
        if (x <= p[0][0]) return p[0][1];
        for (let i = 1; i < p.length; i++) {
            if (x <= p[i][0]) {
                const f = (x - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
                return p[i - 1][1] + f * (p[i][1] - p[i - 1][1]);
            }
        }
        return p[p.length - 1][1];
    }

    function build() {
        if (!rocket.offsetHeight) return;               // scene hidden (small screens)
        const R = rocket.offsetHeight;
        const now = new DOMMatrix(getComputedStyle(rocket).transform);
        const angle = Math.atan2(now.b, now.a);
        const rest = new DOMMatrix().rotate(angle * 180 / Math.PI);
        const [px, py] = toScreen(rest, hitX, hitY);
        // Rocket axis (unit vector toward the nose) and half the hull width, in px.
        const ax = Math.sin(angle), ay = -Math.cos(angle);
        const halfHull = hullWidthAt(hitY) / 2 / BOX_H * R;

        // Character grid for the ASCII glass (Courier proportions: 0.6 wide).
        const ch = Math.max(6, R * 0.02), cw = ch * 0.6;

        // Break the crack's long segments into short, irregular kinks (a few characters
        // long, under a character tall), so the glass reads as fractured rather than
        // drawn with a ruler. Calmer where it crosses the rocket, so the seam on the hull
        // stays tidy.
        const jagRand = rng(3);
        const hullHalfX = halfHull / Math.cos(angle);  // half the hull width along the crack
        function jag(macro, sideways) {
            const out = [macro[0]];
            let sign = 1;
            for (let i = 1; i < macro.length; i++) {
                const [x0, y0] = macro[i - 1], [x1, y1] = macro[i];
                const len = Math.hypot(x1 - x0, y1 - y0);
                let s = 0;
                while (true) {
                    s += cw * (2 + jagRand() * 4) / len;
                    if (s >= 0.9) break;
                    let x = x0 + (x1 - x0) * s, y = y0 + (y1 - y0) * s;
                    const calm = Math.abs(x - px) < hullHalfX + cw * 2 ? 0.35 : 1;
                    if (jagRand() < 0.7) sign = -sign;
                    const amp = (0.35 + 0.7 * jagRand()) * calm * sign;
                    if (sideways) x += amp * cw * 1.6; else y += amp * ch;
                    out.push([x, y]);
                }
                out.push([x1, y1]);
            }
            return out;
        }
        // On narrower screens, squeeze the right-hand part toward the hit point (down to
        // 60%) so the run and its downward bend end before the text-column fade
        // (scene-base.css, from 50% - 400px) instead of washing out in it.
        const fadeStart = window.innerWidth / 2 - 400 - cw;
        const k = Math.min(1, Math.max(0.6, (fadeStart - px) / (0.096 * R)));
        const squeeze = ([u, v]) => [u > 0 ? u * k : u, v];
        crackPts = jag(CRACK.map(squeeze).map(([u, v]) => [px + u * R, py + v * R]), false);
        const tailPts = jag(TAIL.map(squeeze).map(([u, v]) => [px + u * R, py + v * R]), true);

        // Split the rocket copies along the crack: real ship above, ASCII below.
        const far = 100000;
        const line = crackPts.map(([x, y]) => `${x.toFixed(2)}px ${y.toFixed(2)}px`).join(', ');
        const first = crackPts[0][1].toFixed(2), last = crackPts[crackPts.length - 1][1].toFixed(2);
        above.style.clipPath = `polygon(${-far}px ${-far}px, ${-far}px ${first}px, ${line}, ${far}px ${last}px, ${far}px ${-far}px)`;
        below.style.clipPath = `polygon(${-far}px ${far}px, ${-far}px ${first}px, ${line}, ${far}px ${last}px, ${far}px ${far}px)`;

        // ---- ASCII glass
        const pad = 0.06 * R;
        const minX = px - 0.3 * R - pad, maxX = px + 0.1 * R * k + pad;
        const minY = py - 0.1 * R, maxY = py + 0.16 * R + pad;
        const cols = Math.ceil((maxX - minX) / cw), rows = Math.ceil((maxY - minY) / ch);
        Object.assign(glass.style, {
            left: `${minX}px`, top: `${minY}px`, width: `${cols * cw}px`, height: `${rows * ch}px`,
        });
        const grids = { crack: [], span: [], shatter: [], splinters: [] };
        for (const k in grids) grids[k] = Array.from({ length: rows }, () => new Array(cols).fill(' '));
        const best = new Float32Array(rows * cols).fill(Infinity);

        // Is a screen point under the rocket at rest? (Glass there would show through
        // the ASCII hull, so it's left out; it's the hole the rocket broke.)
        function inHull(x, y, margin) {
            const dx = x - px, dy = y - py;
            const along = dx * ax + dy * ay;           // + toward the nose
            const across = Math.abs(dx * ay - dy * ax);
            const by = hitY - along / R * BOX_H;       // rocket box y at rest
            return by > TIP_Y && across < hullWidthAt(by) / 2 / BOX_H * R + margin;
        }

        // Puts glyph g in cell (c, r). The main crack keeps, per cell, the piece of line
        // nearest the cell's center (d); its cells over the hull go to the span grid
        // instead (shown only until the nose breaks through). Other grids keep the first.
        function plot(grid, c, r, g, d) {
            if (c < 0 || c >= cols || r < 0 || r >= rows) return;
            const x = minX + (c + 0.5) * cw, y = minY + (r + 0.5) * ch;
            if (grid === grids.crack) {
                const i = r * cols + c;
                if (d >= best[i]) return;
                best[i] = d;
                const hole = inHull(x, y, cw * 0.6);
                grids.crack[r][c] = hole ? ' ' : g;
                grids.span[r][c] = hole ? g : ' ';
                return;
            }
            // Keep hairlines and shards a couple of cells clear of the hull, so they never
            // read as a second hull edge.
            if (grid[r][c] !== ' ' || grids.crack[r][c] !== ' ' || grids.span[r][c] !== ' ' ||
                inHull(x, y, cw * 2)) return;
            grid[r][c] = g;
        }

        // Draws a straight line in ASCII. Shallow lines get one glyph per column: '_' or
        // '-' by where the line sits in the cell, and a slash only where it steps to the
        // next row. Steep lines get one glyph per row: '|', or a slash where it leans.
        function segment(grid, x0, y0, x1, y1) {
            // in cell units
            let c0 = (x0 - minX) / cw, r0 = (y0 - minY) / ch, c1 = (x1 - minX) / cw, r1 = (y1 - minY) / ch;
            if (Math.abs(r1 - r0) <= Math.abs(c1 - c0)) {
                if (c1 < c0) [c0, r0, c1, r1] = [c1, r1, c0, r0];
                const k = (r1 - r0) / (c1 - c0 || 1);
                for (let c = Math.round(c0); c < Math.round(c1); c++) {
                    const yl = r0 + k * (c - c0), yr = r0 + k * (c + 1 - c0);
                    const ym = (yl + yr) / 2;
                    // A level line near the top of a cell is the '_' of the cell above.
                    const lo = Math.floor(Math.min(yl, yr) - 0.22), hi = Math.floor(Math.max(yl, yr) - 0.22);
                    if (lo !== hi && Math.abs(k) > 0.12) {
                        plot(grid, c, Math.floor(ym), k < 0 ? '/' : '\\', 0.2);
                    } else {
                        const r = Math.floor(ym - 0.22), f = ym - r;
                        plot(grid, c, r, f < 0.8 ? '-' : '_', Math.abs(f - (f < 0.8 ? 0.55 : 1.05)));
                    }
                }
            } else {
                if (r1 < r0) [c0, r0, c1, r1] = [c1, r1, c0, r0];
                const k = (c1 - c0) / (r1 - r0);
                for (let r = Math.round(r0); r < Math.round(r1); r++) {
                    const xm = c0 + k * (r + 0.5 - r0);
                    const g = Math.abs(k) < 0.35 ? '|' : k > 0 ? '\\' : '/';
                    plot(grid, Math.floor(xm), r, g, Math.abs(xm % 1 - 0.5));
                }
            }
        }

        function polyline(grid, pts) {
            for (let i = 1; i < pts.length; i++) {
                segment(grid, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
            }
        }

        // Main crack and its downward tail.
        polyline(grids.crack, crackPts);
        polyline(grids.crack, tailPts);

        // Hairline cracks branching off, most of them close to where the rocket broke
        // through, plus a few small shard outlines.
        const rand = rng(7);
        const all = crackPts.concat(tailPts.slice(1));
        function pointOnCrack(s) {                     // s: 0..1 along `all`
            const f = s * (all.length - 1), i = Math.min(all.length - 2, Math.floor(f)), t = f - i;
            return [all[i][0] + (all[i + 1][0] - all[i][0]) * t, all[i][1] + (all[i + 1][1] - all[i][1]) * t];
        }
        const hitS = (crackPts.findIndex(([x]) => x >= px) - 0.5) / (all.length - 1);
        function put(grid, x, y, g) {
            const c = Math.floor((x - minX) / cw), r = Math.floor((y - minY) / ch);
            if (c < 0 || c >= cols || r < 0 || r >= rows || grid[r][c] !== ' ' || grids.crack[r][c] !== ' ' ||
                grids.span[r][c] !== ' ' || inHull(x, y, cw * 2.5)) return;
            grid[r][c] = g;
        }
        // Kept sparse: the sketch is one clean line. Branches stay near the hit and off
        // the tail.
        for (let k = 0; k < 8; k++) {
            // Bias toward the hit point.
            const spread = Math.pow(rand(), 2.2) * (rand() < 0.5 ? -0.45 : 0.15);
            const s = Math.min(1, Math.max(0, hitS + spread));
            let [x, y] = pointOnCrack(s);
            const near = 1 - Math.min(1, Math.abs(spread) * 3);
            // Hairlines run at a slant: mostly one character per row (/ and \), some
            // shallower ones that step down in stairs (_/ and -.), up or down, left or right.
            const down = rand() < 0.5;
            let a = (rand() < 0.7 ? 0.85 + rand() * 0.3 : 0.3 + rand() * 0.25) * (down ? 1 : -1);
            if (rand() < 0.5) a = Math.PI - a;
            const steps = 1 + Math.floor(rand() * (1 + 1.5 * near));
            const pts = [[x, y]];
            for (let j = 0; j < steps; j++) {
                const len = (0.01 + rand() * 0.018) * R;
                a += (rand() - 0.5) * 0.4;
                x += Math.cos(a) * len; y += Math.sin(a) * len;
                pts.push([x, y]);
            }
            polyline(grids.shatter, pts);
            // Fades out in a speck.
            put(grids.shatter, x + Math.cos(a) * cw, y + Math.sin(a) * ch * 0.6, down ? '.' : "'");
        }
        for (let k = 0; k < 2; k++) {
            // Shard outlines: small triangles hanging off the crack near the hit.
            const s = hitS + (rand() - 0.5) * 0.35;
            const [x, y] = pointOnCrack(s);
            const size = (0.018 + rand() * 0.02) * R;
            const dir = rand() < 0.5 ? -1 : 1;
            const b = [x + (rand() - 0.5) * size * 1.6, y + dir * size * (0.6 + rand() * 0.6)];
            const c = [x + (rand() < 0.5 ? -1 : 1) * size, y + dir * size * 0.15];
            polyline(grids.shatter, [[x, y], b, c]);
        }

        // Splinters thrown up and out from the hit.
        const SPL = ".'`,.'/\\.";
        for (let k = 0; k < 5; k++) {
            const a = -Math.PI / 2 + (rand() - 0.5) * 2.4;
            const d = (0.03 + rand() * 0.07) * R;
            const x = px + Math.cos(a) * d * 1.2, y = py + Math.sin(a) * d - 0.01 * R;
            put(grids.splinters, x, y, SPL[Math.floor(rand() * SPL.length)]);
        }

        for (const k in grids) {
            const pre = glass.querySelector(`.ev-glass-${k} pre`);
            pre.textContent = grids[k].map((row) => row.join('')).join('\n');
            if (window.fitAscii) window.fitAscii(pre);
        }
        // Splinters fly out from the hit point.
        glass.style.setProperty('--hit-x', `${px - minX}px`);
        glass.style.setProperty('--hit-y', `${py - minY}px`);
    }

    const sig = window.pageSignal;

    // Watches the launch and marks the scene once the nose is through the glass.
    function watch() {
        if ((sig && sig.aborted) || !rocket.isConnected || scene.classList.contains('is-pierced')) return;
        if (rocket.offsetHeight && crackPts.length) {
            const m = new DOMMatrix(getComputedStyle(rocket).transform);
            const [tx, ty] = toScreen(m, hitX, TIP_Y);
            if (ty < crackYAt(tx)) {
                scene.classList.add('is-pierced');
                return;
            }
        }
        requestAnimationFrame(watch);
    }

    build();
    watch();
    window.addEventListener('resize', build, sig ? { signal: sig } : undefined);
})();
