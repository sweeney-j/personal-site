// Pinboard (/pinboard/): sits to the right of Home (/).
// Swipe right (drag finger rightward, pulling Home in from the left), scroll left on a
// trackpad, or press ArrowLeft to return smoothly to Home.

(function () {
    function initPinboardGesture() {
        const stack = document.querySelector('body.pinboard > .pinboard-stack');
        if (!stack) return;

        const TARGET = '/';
        const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
        const coarse = matchMedia('(pointer: coarse)');
        const isAndroid = /Android/i.test(navigator.userAgent);
        const sig = window.pageSignal;
        const on = (opts) => (sig ? { ...(opts || {}), signal: sig } : opts);

        let locked = false;
        let suppressClickUntil = 0;
        let peek = null;
        let peekW = 0;

        function zoomed() {
            return !!window.visualViewport && visualViewport.scale > 1.01;
        }

        function hasSelection() {
            const selection = window.getSelection && getSelection();
            return !!selection && selection.toString() !== '';
        }

        function blocked() {
            return locked || zoomed() || hasSelection();
        }

        function updateTouchAction() {
            document.body.classList.add('has-h-gesture');
            if (coarse.matches && !reducedMotion.matches) {
                stack.classList.add('is-gpu');
            }
        }

        // ---- Pre-staged Home sheet (.swipe-peek) parked to the left ----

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
            const homeStack = doc && doc.querySelector('.home-stack');
            if (!homeStack) return;
            peek = document.createElement('div');
            peek.className = 'swipe-peek swipe-peek--from-left';
            peek.setAttribute('aria-hidden', 'true');
            peek.appendChild(homeStack.cloneNode(true));
            document.body.appendChild(peek);
            peekW = peek.offsetWidth || innerWidth;
            peek.style.transform = `translate3d(${-peekW}px, 0, 0)`;
        }

        if (coarse.matches && !reducedMotion.matches) {
            if ('requestIdleCallback' in window) requestIdleCallback(stagePeek, { timeout: 200 });
            else setTimeout(stagePeek, 40);
            window.addEventListener('spa:cached', stagePeek, on());
        }

        // ---- Rendering (GPU horizontal transform only) ----

        function setPositions(x) {
            if (reducedMotion.matches) return;
            stack.style.transform = x ? `translate3d(${x.toFixed(1)}px, 0, 0)` : '';
            if (peek) {
                const px = x >= 0 ? x - peekW : -peekW;
                peek.style.transform = `translate3d(${px.toFixed(1)}px, 0, 0)`;
            }
        }

        const crumbs = stack.querySelector('.crumbs');

        function settle() {
            if (crumbs) crumbs.classList.remove('is-heading-home');
            stack.classList.remove('is-dragging');
            stack.style.transition = '';
            if (!stack.style.transform) return;
            stack.classList.add('is-settling');
            if (peek) {
                peek.style.transition = '';
                peek.classList.add('is-settling');
                const p = peek;
                const onSettle = (event) => {
                    if (event.target !== p || event.propertyName !== 'transform') return;
                    p.removeEventListener('transitionend', onSettle);
                    if (peek === p) p.classList.remove('is-settling');
                };
                p.addEventListener('transitionend', onSettle);
            }
            setPositions(0);
        }

        stack.addEventListener('transitionend', (event) => {
            if (event.target === stack && event.propertyName === 'transform') {
                stack.classList.remove('is-settling');
            }
        }, on());

        function reset() {
            if (crumbs) crumbs.classList.remove('is-heading-home');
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
            removePeek();
            if (window.spaNavigate) {
                window.spaNavigate(TARGET, { viaSwipe, dir: 'left' });
                return;
            }
            location.assign(TARGET);
        }

        function commitSwipe(effDx, v) {
            if (!peek || reducedMotion.matches || !window.spaNavigate) {
                go(true);
                return;
            }
            if (locked) return;
            locked = true;
            if (crumbs) crumbs.classList.add('is-heading-home');

            const W = peekW || innerWidth;
            const curX = effOffset(Math.max(0, effDx));  // >= 0
            const rem = Math.max(0, W - curX);
            if (rem < 2) {
                window.spaNavigate(TARGET, { instant: true, dir: 'left' });
                return;
            }

            stack.classList.remove('is-settling');
            peek.classList.remove('is-settling');

            const frac = rem / W;
            const baseDur = Math.round(210 + 170 * frac);
            const dur = v > 0.5
                ? Math.round(Math.min(baseDur, Math.max(180, (rem / v) * 1.3)))
                : baseDur;
            const slope = (v * dur) / rem;
            const y1 = Math.min(0.92, Math.max(0.32, slope * 0.2));
            const easing = `cubic-bezier(0.2, ${y1.toFixed(2)}, 0.25, 1)`;

            stack.style.transition = `transform ${dur}ms ${easing}`;
            peek.style.transition = `transform ${dur}ms ${easing}`;
            stack.style.transform = `translate3d(${W}px, 0, 0)`;
            peek.style.transform = 'translate3d(0px, 0, 0)';

            let done = false;
            const finish = () => {
                if (done || (sig && sig.aborted)) return;
                done = true;
                peek.removeEventListener('transitionend', onEnd);
                window.spaNavigate(TARGET, { instant: true, dir: 'left' });
            };
            const onEnd = (event) => {
                if (event.target === peek && event.propertyName === 'transform') finish();
            };
            peek.addEventListener('transitionend', onEnd);
            setTimeout(finish, dur + 40);
        }

        document.addEventListener('click', (event) => {
            if (performance.now() < suppressClickUntil) {
                event.preventDefault();
                event.stopPropagation();
            }
        }, on({ capture: true }));

        // ---- Touch (Direct Touch Events) ----

        const SLOP = 4;
        let touch = null;

        function threshold() {
            return Math.min(96, innerWidth * 0.12);
        }

        function effOffset(effDx) {
            const W = peekW || innerWidth;
            if (effDx >= 0) return Math.min(effDx, W);
            const R = innerWidth * 0.12;
            return -R * (1 - 1 / ((-effDx * 0.55) / R + 1));
        }

        function velocity(samples) {
            const last = samples[samples.length - 1];
            const first = samples.find((s) => last.t - s.t <= 80) || last;
            const dt = last.t - first.t;
            return dt > 0 ? (last.x - first.x) / dt : 0;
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
            // Leave extreme left-edge swipe (< 20px) to iOS Safari's native system Back if present.
            if (t.clientX < 20) return;
            stagePeek();
            stack.classList.remove('is-settling');
            stack.style.transition = '';
            if (peek) {
                peek.classList.remove('is-settling');
                peek.style.transition = '';
                peekW = peek.offsetWidth || innerWidth;
                peek.style.transform = `translate3d(${-peekW}px, 0, 0)`;
            }
            touch = {
                x0: t.clientX,
                y0: t.clientY,
                effDx: 0,
                samples: [{ t: performance.now(), x: t.clientX }],
                decided: false,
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
            const dx = t.clientX - touch.x0;   // positive = dragging rightward (toward Home)
            const dy = t.clientY - touch.y0;
            const now = performance.now();

            touch.samples.push({ t: now, x: t.clientX });
            while (touch.samples.length > 2 && now - touch.samples[0].t > 120) {
                touch.samples.shift();
            }

            if (!touch.decided) {
                if (Math.hypot(dx, dy) < SLOP) return;
                // Yield vertical drags to native scrolling.
                if (Math.abs(dy) > Math.abs(dx)) {
                    touch = null;
                    return;
                }
                touch.decided = true;
                stack.classList.add('is-dragging');
            }

            if (event.cancelable) event.preventDefault();

            const effDx = dx > 0 ? Math.max(0, dx - SLOP) : Math.min(0, dx + SLOP);
            touch.effDx = effDx;

            const T = threshold();
            if (crumbs) crumbs.classList.toggle('is-heading-home', effDx > 10);
            if (effDx >= T && !touch.buzzed) {
                touch.buzzed = true;
                if (isAndroid && navigator.vibrate) navigator.vibrate(8);
            }
            setPositions(effOffset(effDx));
        }, on({ passive: false }));

        document.addEventListener('touchend', () => {
            if (!touch) return;
            const { effDx, samples, decided } = touch;
            touch = null;
            if (decided) suppressClickUntil = performance.now() + 400;
            const v = velocity(samples);
            if (decided && (effDx >= threshold() || (effDx >= 14 && v > 0.35))) {
                commitSwipe(effDx, v);
            } else {
                settle();
            }
        }, on({ passive: true }));

        document.addEventListener('touchcancel', () => {
            if (!touch) return;
            touch = null;
            settle();
        }, on({ passive: true }));

        // ---- Wheel / trackpad horizontal scroll (passive) ----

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
            if (Math.abs(event.deltaY) >= Math.abs(event.deltaX)) return;
            const d = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1);
            if (wheelDisarmed) {
                if (d < 0) {
                    clearTimeout(disarmTimer);
                    disarmTimer = setTimeout(() => { wheelDisarmed = false; }, WHEEL_QUIET);
                } else if (d > 0) {
                    clearTimeout(disarmTimer);
                    wheelDisarmed = false;
                }
                return;
            }
            if (blocked()) return;
            if (d >= 0) {
                wheelReset();
                return;
            }
            wheelAcc += -d;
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
            if (!['ArrowLeft', 'h'].includes(event.key)) return;
            const el = event.target;
            if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
            if (blocked()) return;
            event.preventDefault();
            go(false);
        }, on());

        // ---- Lifecycle ----

        updateTouchAction();
        addEventListener('resize', () => {
            if (peek) {
                peekW = peek.offsetWidth || innerWidth;
                if (!touch) peek.style.transform = `translate3d(${-peekW}px, 0, 0)`;
            }
        }, on());

        if (sig) {
            sig.addEventListener('abort', () => {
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
            disarmWheel(DISARM_MAX);
            updateTouchAction();
        }, on());
    }

    window.__initPinboardGesture = initPinboardGesture;
    initPinboardGesture();
})();
