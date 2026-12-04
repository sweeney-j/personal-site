// Home page: swipe up (or scroll down, or press ↓) to go to Thoughts, like an app.
//
// Zero-lag touch pipeline:
//   - On touch devices, .home-stack and the offscreen .swipe-peek (/thoughts/) are
//     pre-built and GPU-promoted on idle BEFORE the user touches the screen, avoiding
//     any DOM creation, HTML parse, layout reflow, or Retina layer upload mid-swipe.
//   - pointermove updates ONLY GPU-composited translate3d synchronously (no 1-frame rAF
//     delay, no style.color/opacity CPU repaints) with true 1:1 finger tracking.
//   - Release uses a velocity-continuous cubic-bezier whose initial tangent matches your
//     exact thumb velocity, then swaps the real DOM seamlessly at y = 0.

(function () {
    function initHomeGesture() {
        const stack = document.querySelector('.home-stack');
        const intro = document.querySelector('.home-intro');
        const link = document.querySelector('.home-next');
        if (!stack || !intro || !link) return;

        const TARGET = link.getAttribute('href');
        const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
        const coarse = matchMedia('(pointer: coarse)');
        const isAndroid = /Android/i.test(navigator.userAgent);
        const sig = window.pageSignal;
        const on = (opts) => (sig ? { ...(opts || {}), signal: sig } : opts);

        let locked = false;
        let peek = null;
        let peekH = 0;

        function session(key, value) {
            try {
                if (value === undefined) return sessionStorage.getItem(key);
                sessionStorage.setItem(key, value);
            } catch (e) { /* storage blocked */ }
            return null;
        }

        // ---- Guards ----

        function pageScrolls() {
            return document.documentElement.scrollHeight > innerHeight + 2;
        }

        function atBottom() {
            return scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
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

        // ---- Pre-staged destination sheet (.swipe-peek) ----

        function removePeek() {
            if (peek) {
                peek.remove();
                peek = null;
            }
        }

        function stagePeek() {
            if (peek || reducedMotion.matches || !window.spaGetCachedDoc) return;
            if (sig && sig.aborted) return;
            const doc = window.spaGetCachedDoc(TARGET);
            const nextStack = doc && doc.querySelector('.thoughts-stack');
            if (!nextStack) return;
            peek = document.createElement('div');
            peek.className = 'swipe-peek';
            peek.setAttribute('aria-hidden', 'true');
            peek.style.visibility = 'hidden';
            peek.appendChild(nextStack.cloneNode(true));
            document.body.appendChild(peek);
            peekH = peek.offsetHeight || stack.offsetHeight || innerHeight;
            peek.style.transform = `translate3d(0, ${peekH}px, 0)`;
        }

        if (coarse.matches && !reducedMotion.matches) {
            if ('requestIdleCallback' in window) requestIdleCallback(stagePeek, { timeout: 200 });
            else setTimeout(stagePeek, 40);
            window.addEventListener('spa:cached', stagePeek, on());
        }

        // ---- Rendering (GPU transform only; zero paint invalidation) ----

        function setPositions(y) {
            if (reducedMotion.matches) return;
            stack.style.transform = y ? `translate3d(0, ${y.toFixed(1)}px, 0)` : '';
            if (peek) {
                const py = y <= 0 ? peekH + y : peekH;
                peek.style.transform = `translate3d(0, ${py.toFixed(1)}px, 0)`;
            }
        }

        function settle() {
            stack.classList.remove('is-dragging');
            stack.style.transition = '';
            if (!stack.style.transform && (!peek || peek.style.visibility === 'hidden')) return;
            stack.classList.add('is-settling');
            if (peek) {
                peek.style.transition = '';
                peek.classList.add('is-settling');
                const p = peek;
                p.addEventListener('transitionend', () => {
                    if (peek === p) {
                        p.classList.remove('is-settling');
                        p.style.visibility = 'hidden';
                    }
                }, { once: true });
            }
            setPositions(0);
        }

        stack.addEventListener('transitionend', (event) => {
            if (event.target === stack) stack.classList.remove('is-settling');
        }, on());

        function reset() {
            removePeek();
            stack.classList.remove('is-settling', 'is-dragging');
            stack.style.transition = '';
            stack.style.transform = '';
            locked = false;
            touch = null;
            wheelAcc = 0;
        }

        function go(viaSwipe) {
            if (locked) return;
            locked = true;
            cancelHint();
            removePeek();
            if (window.spaNavigate) {
                window.spaNavigate(TARGET, { viaSwipe });
                return;
            }
            if (viaSwipe) session('nav', 'swipe');
            location.assign(TARGET);
        }

        function commitSwipe(effDy, v) {
            if (!peek || reducedMotion.matches || !window.spaNavigate) {
                go(true);
                return;
            }
            if (locked) return;
            locked = true;
            cancelHint();

            const H = peekH || stack.offsetHeight || innerHeight;
            const curY = effOffset(Math.max(0, effDy));  // <= 0
            const rem = Math.max(0, H + curY);
            if (rem < 2) {
                window.spaNavigate(TARGET, { instant: true });
                return;
            }

            stack.classList.remove('is-settling');
            peek.classList.remove('is-settling');

            const frac = rem / H;
            const baseDur = Math.round(210 + 170 * frac);   // 210..380ms
            const dur = v > 0.5
                ? Math.round(Math.min(baseDur, Math.max(170, (rem / v) * 1.3)))
                : baseDur;
            // Match initial Bezier slope (y1 / 0.2) to exact finger velocity (v * dur / rem).
            const slope = (v * dur) / rem;
            const y1 = Math.min(0.92, Math.max(0.32, slope * 0.2));
            const easing = `cubic-bezier(0.2, ${y1.toFixed(2)}, 0.25, 1)`;

            stack.style.transition = `transform ${dur}ms ${easing}`;
            peek.style.transition = `transform ${dur}ms ${easing}`;
            stack.style.transform = `translate3d(0, ${-H}px, 0)`;
            peek.style.transform = 'translate3d(0, 0px, 0)';

            let done = false;
            const finish = () => {
                if (done || (sig && sig.aborted)) return;
                done = true;
                window.spaNavigate(TARGET, { instant: true });
            };
            peek.addEventListener('transitionend', finish, { once: true });
            setTimeout(finish, dur + 35);
        }

        let suppressClickUntil = 0;

        document.addEventListener('click', (event) => {
            if (performance.now() < suppressClickUntil) {
                event.preventDefault();
                event.stopPropagation();
            }
        }, on({ capture: true }));

        // ---- Touch (Pointer Events) ----

        const SLOP = 8;
        let touch = null;

        function threshold() {
            return Math.min(100, innerHeight * 0.13);
        }

        // True 1:1 finger tracking upward; stiff rubber band downward.
        function effOffset(effDy) {
            const H = peekH || innerHeight;
            if (effDy >= 0) return -Math.min(effDy, H);
            const R = innerHeight * 0.12;
            return R * (1 - 1 / ((-effDy * 0.55) / R + 1));
        }

        function velocity(samples) {
            const last = samples[samples.length - 1];
            const first = samples.find((s) => last.t - s.t <= 80) || last;
            const dt = last.t - first.t;
            return dt > 0 ? (first.y - last.y) / dt : 0;
        }

        document.addEventListener('pointerdown', (event) => {
            if (touch && event.pointerId !== touch.id) {
                touch = null;
                settle();
                return;
            }
            if (event.pointerType !== 'touch' || !event.isPrimary || blocked()) return;
            cancelHint();
            stagePeek();
            stack.classList.remove('is-settling');
            stack.style.transition = '';
            if (peek) {
                peek.classList.remove('is-settling');
                peek.style.transition = '';
                peekH = peekH || peek.offsetHeight || innerHeight;
                peek.style.transform = `translate3d(0, ${peekH}px, 0)`;
                peek.style.visibility = 'visible';
            }
            touch = {
                id: event.pointerId,
                x0: event.clientX,
                y0: event.clientY,
                effDy: 0,
                samples: [{ t: event.timeStamp, y: event.clientY }],
                decided: false,
                buzzed: false,
            };
        }, on());

        document.addEventListener('pointermove', (event) => {
            if (!touch || event.pointerId !== touch.id) return;
            const dx = event.clientX - touch.x0;
            const dy = touch.y0 - event.clientY;  // positive = upward

            touch.samples.push({ t: event.timeStamp, y: event.clientY });
            while (touch.samples.length > 2 && event.timeStamp - touch.samples[0].t > 120) {
                touch.samples.shift();
            }

            if (!touch.decided) {
                if (Math.hypot(dx, dy) < SLOP) return;
                if (Math.abs(dx) > Math.abs(dy) * 1.5) {
                    touch = null;
                    if (peek) peek.style.visibility = 'hidden';
                    return;
                }
                touch.decided = true;
                stack.classList.add('is-dragging');
            }

            const effDy = dy > 0 ? Math.max(0, dy - SLOP) : Math.min(0, dy + SLOP);
            touch.effDy = effDy;

            const T = threshold();
            if (effDy >= T && !touch.buzzed) {
                touch.buzzed = true;
                if (isAndroid && navigator.vibrate) navigator.vibrate(8);
            }
            // Synchronous compositor transform update (no 1-frame rAF delay).
            setPositions(effOffset(effDy));
        }, on());

        document.addEventListener('pointerup', (event) => {
            if (!touch || event.pointerId !== touch.id) return;
            const { effDy, samples, decided } = touch;
            touch = null;
            if (decided) suppressClickUntil = performance.now() + 400;
            const v = velocity(samples);
            if (decided && (effDy >= threshold() || (effDy >= 16 && v > 0.42))) {
                commitSwipe(effDy, v);
            } else {
                settle();
            }
        }, on());

        document.addEventListener('pointercancel', (event) => {
            if (!touch || event.pointerId !== touch.id) return;
            touch = null;
            settle();
        }, on());

        const supportsTouchAction = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('touch-action', 'pan-x pinch-zoom');
        if (!supportsTouchAction) {
            document.addEventListener('touchmove', (event) => {
                if (!touch || event.touches.length !== 1 || !event.cancelable || pageScrolls()) return;
                const t = event.touches[0];
                const dx = t.clientX - touch.x0;
                const dy = touch.y0 - t.clientY;
                if (touch.decided || (Math.hypot(dx, dy) >= 6 && Math.abs(dx) <= Math.abs(dy) * 1.5)) {
                    event.preventDefault();
                }
            }, on({ passive: false }));
        }

        // ---- Wheel / trackpad (passive) ----

        let wheelAcc = 0;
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
            wheelAcc = 0;
        }

        addEventListener('wheel', (event) => {
            if (event.ctrlKey) return;
            if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
            const d = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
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
            wheelAcc += d;
            clearTimeout(wheelTimer);
            if (wheelAcc >= WHEEL_THRESHOLD) {
                go(false);
                return;
            }
            wheelTimer = setTimeout(wheelReset, 180);
        }, on({ passive: true }));

        // ---- Keyboard ----

        addEventListener('keydown', (event) => {
            if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (!['ArrowDown', 'PageDown', ' ', 'j'].includes(event.key)) return;
            const el = event.target;
            if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
            if (blocked()) return;
            event.preventDefault();
            go(false);
        }, on());

        // ---- Hint (once per session) ----

        let hintTimer = 0;

        function cancelHint() {
            clearTimeout(hintTimer);
            hintTimer = 0;
        }

        if (!session('hinted') && !reducedMotion.matches) {
            hintTimer = setTimeout(() => {
                if (locked || (sig && sig.aborted)) return;
                session('hinted', '1');
                link.classList.add('is-hinting');
                link.addEventListener('animationend', () => link.classList.remove('is-hinting'), { once: true });
            }, 2400);
        }
        addEventListener('pointerdown', cancelHint, on({ passive: true }));
        addEventListener('keydown', cancelHint, on());

        // ---- Lifecycle ----

        updateTouchAction();
        addEventListener('resize', () => {
            updateTouchAction();
            if (peek) peekH = peek.offsetHeight || innerHeight;
        }, on());

        if (sig) {
            sig.addEventListener('abort', () => {
                cancelHint();
                removePeek();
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
            link.classList.remove('is-hinting');
            disarmWheel(DISARM_MAX);
            updateTouchAction();
        }, on());
    }

    window.__initHomeGesture = initHomeGesture;
    initHomeGesture();
})();
