// Home page: 2D spatial gestures to Thoughts (/thoughts/, below) and Pinboard
// (/pinboard/, to the right):
//   - Touch: drag up -> Thoughts rises from the bottom; drag left -> Pinboard slides in
//     from the right (both pre-staged offscreen on idle for 120fps 1:1 tracking).
//   - Wheel / trackpad: scroll down -> Thoughts; scroll right -> Pinboard (8px threshold).
//   - Keyboard: ArrowDown / PageDown / Space / j -> Thoughts; ArrowRight / l -> Pinboard.

(function () {
    function initHomeGesture() {
        const stack = document.querySelector('body.home > .home-stack');
        if (!stack) return;
        const intro = stack.querySelector('.home-intro');
        const link = stack.querySelector('.home-next');
        if (!intro || !link) return;

        const THOUGHTS = link.getAttribute('href') || '/thoughts/';
        const rightLink = document.querySelector('.home-right');
        const PINBOARD = (rightLink && rightLink.getAttribute('href')) || '/pinboard/';

        const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
        const coarse = matchMedia('(pointer: coarse)');
        const isAndroid = /Android/i.test(navigator.userAgent);
        const sig = window.pageSignal;
        const on = (opts) => (sig ? { ...(opts || {}), signal: sig } : opts);

        let locked = false;
        let peekY = null;
        let peekH = 0;
        let peekX = null;
        let peekW = 0;

        function session(key, value) {
            try {
                if (value === undefined) return sessionStorage.getItem(key);
                sessionStorage.setItem(key, value);
            } catch (e) { /* storage blocked */ }
            return null;
        }

        // ---- Guards ----

        function pageScrolls() {
            const base = Math.max(innerHeight, stack.offsetHeight || 0);
            return document.documentElement.scrollHeight > base + 8;
        }

        function atBottom() {
            return scrollY + innerHeight >= document.documentElement.scrollHeight - 4;
        }

        function zoomed() {
            return !!window.visualViewport && visualViewport.scale > 1.01;
        }

        function hasSelection() {
            const selection = window.getSelection && getSelection();
            return !!selection && selection.toString() !== '';
        }

        function blocked() {
            return locked || zoomed() || hasSelection() || (pageScrolls() && !atBottom());
        }

        function updateTouchAction() {
            const fit = !pageScrolls();
            document.body.classList.toggle('has-gesture', fit);
            if (coarse.matches && fit && !reducedMotion.matches) {
                stack.classList.add('is-gpu');
            }
        }

        // ---- Pre-staged destination sheets (.swipe-peek) ----

        function removePeeks() {
            if (peekY) { peekY.remove(); peekY = null; }
            if (peekX) { peekX.remove(); peekX = null; }
        }

        function stagePeeks() {
            if (reducedMotion.matches || !window.spaGetCachedDoc) return;
            if (sig && sig.aborted) return;

            if (!peekY) {
                const docY = window.spaGetCachedDoc(THOUGHTS);
                const nextY = docY && docY.querySelector('.thoughts-stack');
                if (nextY) {
                    peekY = document.createElement('div');
                    peekY.className = 'swipe-peek swipe-peek--from-bottom';
                    peekY.setAttribute('aria-hidden', 'true');
                    peekY.appendChild(nextY.cloneNode(true));
                    const cY = peekY.querySelector('.crumbs');
                    if (cY) cY.classList.add('is-heading-home');
                    document.body.appendChild(peekY);
                    peekH = peekY.offsetHeight || stack.offsetHeight || innerHeight;
                    peekY.style.transform = `translate3d(0, ${peekH}px, 0)`;
                }
            }

            if (!peekX) {
                const docX = window.spaGetCachedDoc(PINBOARD);
                const nextX = docX && docX.querySelector('.pinboard-stack');
                if (nextX) {
                    peekX = document.createElement('div');
                    peekX.className = 'swipe-peek swipe-peek--from-right';
                    peekX.setAttribute('aria-hidden', 'true');
                    peekX.appendChild(nextX.cloneNode(true));
                    const cX = peekX.querySelector('.crumbs');
                    if (cX) cX.classList.add('is-heading-home');
                    document.body.appendChild(peekX);
                    peekW = peekX.offsetWidth || innerWidth;
                    peekX.style.transform = `translate3d(${peekW}px, 0, 0)`;
                }
            }
        }

        if (coarse.matches && !reducedMotion.matches) {
            if ('requestIdleCallback' in window) requestIdleCallback(stagePeeks, { timeout: 200 });
            else setTimeout(stagePeeks, 40);
            window.addEventListener('spa:cached', stagePeeks, on());
        }

        function resetBold() {
            link.classList.remove('is-target');
            if (rightLink) rightLink.classList.remove('is-target');
            for (const p of [peekY, peekX]) {
                const c = p && p.querySelector('.crumbs');
                if (c) c.classList.add('is-heading-home');
            }
        }

        function updateSwipeBold(axis, eff, T) {
            const isY = axis === 'y';
            link.classList.toggle('is-target', isY && eff > 8);
            if (rightLink) rightLink.classList.toggle('is-target', !isY && eff > 8);
            const peek = isY ? peekY : peekX;
            const c = peek && peek.querySelector('.crumbs');
            if (c) c.classList.toggle('is-heading-home', eff < T * 0.45);
        }

        // ---- Rendering (GPU transform only) ----

        function setPositionsY(y) {
            if (reducedMotion.matches) return;
            stack.style.transform = y ? `translate3d(0, ${y.toFixed(1)}px, 0)` : '';
            if (peekY) {
                const py = y <= 0 ? peekH + y : peekH;
                peekY.style.transform = `translate3d(0, ${py.toFixed(1)}px, 0)`;
            }
        }

        function setPositionsX(x) {
            if (reducedMotion.matches) return;
            stack.style.transform = x ? `translate3d(${x.toFixed(1)}px, 0, 0)` : '';
            if (peekX) {
                const px = x <= 0 ? peekW + x : peekW;
                peekX.style.transform = `translate3d(${px.toFixed(1)}px, 0, 0)`;
            }
        }

        function settle() {
            resetBold();
            stack.classList.remove('is-dragging');
            stack.style.transition = '';
            if (!stack.style.transform) return;
            stack.classList.add('is-settling');
            for (const p of [peekY, peekX]) {
                if (!p) continue;
                p.style.transition = '';
                p.classList.add('is-settling');
                const onSettle = (event) => {
                    if (event.target !== p || event.propertyName !== 'transform') return;
                    p.removeEventListener('transitionend', onSettle);
                    p.classList.remove('is-settling');
                };
                p.addEventListener('transitionend', onSettle);
            }
            stack.style.transform = '';
            if (peekY) peekY.style.transform = `translate3d(0, ${peekH}px, 0)`;
            if (peekX) peekX.style.transform = `translate3d(${peekW}px, 0, 0)`;
        }

        stack.addEventListener('transitionend', (event) => {
            if (event.target === stack && event.propertyName === 'transform') {
                stack.classList.remove('is-settling');
            }
        }, on());

        function reset() {
            resetBold();
            removePeeks();
            stack.classList.remove('is-settling', 'is-dragging');
            stack.style.transition = '';
            stack.style.transform = '';
            locked = false;
            touch = null;
            wheelAccY = 0;
            wheelAccX = 0;
        }

        function go(target, dir, viaSwipe) {
            if (locked) return;
            locked = true;
            cancelHint();
            removePeeks();
            if (window.spaNavigate) {
                window.spaNavigate(target, { viaSwipe, dir });
                return;
            }
            if (viaSwipe) session('nav', 'swipe');
            location.assign(target);
        }

        function commitSwipe(axis, eff, v) {
            const isY = axis === 'y';
            const target = isY ? THOUGHTS : PINBOARD;
            const dir = isY ? 'down' : 'right';
            const peek = isY ? peekY : peekX;

            if (!peek || reducedMotion.matches || !window.spaNavigate) {
                go(target, dir, true);
                return;
            }
            if (locked) return;
            locked = true;
            cancelHint();

            if (isY) link.classList.add('is-target');
            else if (rightLink) rightLink.classList.add('is-target');
            const peekCrumbs = peek.querySelector('.crumbs');
            if (peekCrumbs) peekCrumbs.classList.remove('is-heading-home');

            const span = isY
                ? (peekH || stack.offsetHeight || innerHeight)
                : (peekW || innerWidth);
            const cur = -Math.min(Math.max(0, eff), span);  // <= 0
            const rem = Math.max(0, span + cur);
            if (rem < 2) {
                window.spaNavigate(target, { instant: true, dir });
                return;
            }

            stack.classList.remove('is-settling');
            peek.classList.remove('is-settling');

            const frac = rem / span;
            const minDur = isY ? 250 : 180;
            const baseDur = isY
                ? Math.round(240 + 180 * frac)   // 240..420ms (matches taller vertical travel)
                : Math.round(210 + 170 * frac);  // 210..380ms
            const dur = v > 0.5
                ? Math.round(Math.min(baseDur, Math.max(minDur, (rem / v) * 1.3)))
                : baseDur;
            const slope = (v * dur) / rem;
            const y1 = Math.min(0.92, Math.max(0.32, slope * 0.2));
            const easing = `cubic-bezier(0.2, ${y1.toFixed(2)}, 0.25, 1)`;

            stack.style.transition = `transform ${dur}ms ${easing}`;
            peek.style.transition = `transform ${dur}ms ${easing}`;
            stack.style.transform = isY
                ? `translate3d(0, ${-span}px, 0)`
                : `translate3d(${-span}px, 0, 0)`;
            peek.style.transform = 'translate3d(0px, 0px, 0)';

            let done = false;
            const finish = () => {
                if (done || (sig && sig.aborted)) return;
                done = true;
                peek.removeEventListener('transitionend', onEnd);
                window.spaNavigate(target, { instant: true, dir });
            };
            const onEnd = (event) => {
                if (event.target === peek && event.propertyName === 'transform') finish();
            };
            peek.addEventListener('transitionend', onEnd);
            setTimeout(finish, dur + 40);
        }

        let suppressClickUntil = 0;

        document.addEventListener('click', (event) => {
            if (performance.now() < suppressClickUntil) {
                event.preventDefault();
                event.stopPropagation();
            }
        }, on({ capture: true }));

        // ---- Touch (2D Direct Touch Events) ----

        const SLOP = 4;
        let touch = null;

        function threshold(axis) {
            return Math.min(96, (axis === 'y' ? innerHeight : innerWidth) * 0.12);
        }

        function effOffset(axis, eff) {
            const span = axis === 'y' ? (peekH || innerHeight) : (peekW || innerWidth);
            if (eff >= 0) return -Math.min(eff, span);
            const R = span * 0.12;
            return R * (1 - 1 / ((-eff * 0.55) / R + 1));
        }

        function velocity(samples, axis) {
            const last = samples[samples.length - 1];
            const first = samples.find((s) => last.t - s.t <= 80) || last;
            const dt = last.t - first.t;
            if (dt <= 0) return 0;
            return axis === 'y' ? (first.y - last.y) / dt : (first.x - last.x) / dt;
        }

        document.addEventListener('touchstart', (event) => {
            if (event.touches.length > 1) {
                if (touch) {
                    touch = null;
                    settle();
                }
                return;
            }
            if (blocked()) return;
            const t = event.touches[0];
            cancelHint();
            stagePeeks();
            stack.classList.remove('is-settling');
            stack.style.transition = '';
            if (peekY) {
                peekY.classList.remove('is-settling');
                peekY.style.transition = '';
                peekH = peekY.offsetHeight || stack.offsetHeight || innerHeight;
                peekY.style.transform = `translate3d(0, ${peekH}px, 0)`;
            }
            if (peekX) {
                peekX.classList.remove('is-settling');
                peekX.style.transition = '';
                peekW = peekX.offsetWidth || innerWidth;
                peekX.style.transform = `translate3d(${peekW}px, 0, 0)`;
            }
            touch = {
                x0: t.clientX,
                y0: t.clientY,
                axis: null,   // 'y' | 'x'
                eff: 0,
                samples: [{ t: performance.now(), x: t.clientX, y: t.clientY }],
                buzzed: false,
            };
        }, on({ passive: true }));

        document.addEventListener('touchmove', (event) => {
            if (!touch) return;
            if (event.touches.length !== 1) {
                touch = null;
                settle();
                return;
            }
            const t = event.touches[0];
            const leftDx = touch.x0 - t.clientX;   // positive = finger moving LEFT (revealing Pinboard on right)
            const upDy = touch.y0 - t.clientY;     // positive = finger moving UP (revealing Thoughts below)
            const now = performance.now();

            touch.samples.push({ t: now, x: t.clientX, y: t.clientY });
            while (touch.samples.length > 2 && now - touch.samples[0].t > 120) {
                touch.samples.shift();
            }

            if (!touch.axis) {
                if (Math.hypot(leftDx, upDy) < SLOP) return;
                if (Math.abs(leftDx) > Math.abs(upDy)) {
                    // Leave left-edge rightward swipe to iOS Safari's native Back gesture.
                    if (touch.x0 < 24 && leftDx < 0) {
                        touch = null;
                        return;
                    }
                    touch.axis = 'x';
                } else {
                    touch.axis = 'y';
                }
                stack.classList.add('is-dragging');
            }

            if (event.cancelable) event.preventDefault();

            const raw = touch.axis === 'y' ? upDy : leftDx;
            const eff = raw > 0 ? Math.max(0, raw - SLOP) : Math.min(0, raw + SLOP);
            touch.eff = eff;

            const T = threshold(touch.axis);
            updateSwipeBold(touch.axis, eff, T);
            if (eff >= T && !touch.buzzed) {
                touch.buzzed = true;
                if (isAndroid && navigator.vibrate) navigator.vibrate(8);
            }

            const pos = effOffset(touch.axis, eff);
            if (touch.axis === 'y') setPositionsY(pos);
            else setPositionsX(pos);
        }, on({ passive: false }));

        document.addEventListener('touchend', () => {
            if (!touch) return;
            const { axis, eff, samples } = touch;
            touch = null;
            if (!axis) return;
            suppressClickUntil = performance.now() + 400;
            const v = velocity(samples, axis);
            if (eff >= threshold(axis) || (eff >= 14 && v > 0.35)) {
                commitSwipe(axis, eff, v);
            } else {
                settle();
            }
        }, on({ passive: true }));

        document.addEventListener('touchcancel', () => {
            if (!touch) return;
            touch = null;
            settle();
        }, on({ passive: true }));

        // ---- Wheel / trackpad (2D passive: scroll down -> Thoughts, scroll right -> Pinboard) ----

        let wheelAccY = 0;
        let wheelAccX = 0;
        let wheelTimer = 0;

        const WHEEL_THRESHOLD = 8;
        const WHEEL_QUIET = 300;
        const DISARM_MAX = 1500;
        let wheelDisarmed = false;
        let disarmTimer = 0;

        function disarmWheel(ms) {
            wheelDisarmed = true;
            clearTimeout(disarmTimer);
            disarmTimer = setTimeout(() => { wheelDisarmed = false; }, ms || DISARM_MAX);
        }

        function wheelReset() {
            clearTimeout(wheelTimer);
            wheelAccY = 0;
            wheelAccX = 0;
        }

        addEventListener('wheel', (event) => {
            if (event.ctrlKey) return;
            const scaleY = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
            const scaleX = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1;
            const dy = event.deltaY * scaleY;
            const dx = event.deltaX * scaleX;
            const horiz = Math.abs(dx) > Math.abs(dy);
            const d = horiz ? dx : dy;

            if (wheelDisarmed) {
                if (d > 0) {
                    clearTimeout(disarmTimer);
                    disarmTimer = setTimeout(() => { wheelDisarmed = false; }, WHEEL_QUIET);
                } else if (d < 0) {
                    clearTimeout(disarmTimer);
                    wheelDisarmed = false;
                }
                return;
            }
            if (blocked()) return;
            if (d <= 0) {
                wheelReset();
                return;
            }
            cancelHint();
            clearTimeout(wheelTimer);
            if (horiz) {
                wheelAccY = 0;
                wheelAccX += dx;
                if (wheelAccX >= WHEEL_THRESHOLD) {
                    go(PINBOARD, 'right', false);
                    return;
                }
            } else {
                wheelAccX = 0;
                wheelAccY += dy;
                if (wheelAccY >= WHEEL_THRESHOLD) {
                    go(THOUGHTS, 'down', false);
                    return;
                }
            }
            wheelTimer = setTimeout(wheelReset, 180);
        }, on({ passive: true }));

        // ---- Keyboard ----

        addEventListener('keydown', (event) => {
            if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const el = event.target;
            if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
            if (blocked()) return;

            if (['ArrowDown', 'PageDown', ' ', 'j'].includes(event.key)) {
                event.preventDefault();
                go(THOUGHTS, 'down', false);
            } else if (['ArrowRight', 'l'].includes(event.key)) {
                event.preventDefault();
                go(PINBOARD, 'right', false);
            }
        }, on());

        // ---- Hint (once per session: subtle dual-axis arrow nudge) ----

        const footer = document.querySelector('.home-footer');
        let hintTimer = 0;
        let hintCleanupTimer = 0;

        function cancelHint() {
            clearTimeout(hintTimer);
            clearTimeout(hintCleanupTimer);
            hintTimer = 0;
            hintCleanupTimer = 0;
            if (footer) footer.classList.remove('is-hinting');
        }

        if (footer && !session('hinted') && !reducedMotion.matches) {
            hintTimer = setTimeout(() => {
                if (locked || (sig && sig.aborted)) return;
                session('hinted', '1');
                footer.classList.add('is-hinting');
                hintCleanupTimer = setTimeout(() => footer.classList.remove('is-hinting'), 1150);
            }, 1800);
        }
        addEventListener('touchstart', cancelHint, on({ passive: true }));
        addEventListener('pointerdown', cancelHint, on({ passive: true }));
        addEventListener('keydown', cancelHint, on());

        // ---- Lifecycle ----

        updateTouchAction();
        addEventListener('resize', () => {
            updateTouchAction();
            if (peekY) {
                peekH = peekY.offsetHeight || innerHeight;
                if (!touch) peekY.style.transform = `translate3d(0, ${peekH}px, 0)`;
            }
            if (peekX) {
                peekW = peekX.offsetWidth || innerWidth;
                if (!touch) peekX.style.transform = `translate3d(${peekW}px, 0, 0)`;
            }
        }, on());

        if (sig) {
            sig.addEventListener('abort', () => {
                cancelHint();
                removePeeks();
                clearTimeout(wheelTimer);
                clearTimeout(disarmTimer);
            }, { once: true });
        }

        const entry = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
        if (window.__spaNavKind === 'pop' || (entry && entry.type === 'back_forward')) {
            disarmWheel(DISARM_MAX);
        }

        addEventListener('pageshow', (event) => {
            if (!event.persisted) return;
            reset();
            cancelHint();
            disarmWheel(DISARM_MAX);
            updateTouchAction();
        }, on());
    }

    window.__initHomeGesture = initHomeGesture;
    initHomeGesture();
})();
