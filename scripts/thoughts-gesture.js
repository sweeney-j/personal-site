// Thoughts index (/thoughts/): swipe down at the top (or scroll up past the top) to
// return to Home (/), mirroring scripts/home-gesture.js in reverse with the same
// pre-staged GPU sheet, synchronous 1:1 pointermove tracking, and velocity-matched glide.

(function () {
    function initThoughtsGesture() {
        const stack = document.querySelector('.thoughts-stack');
        const posts = document.querySelector('.posts');
        if (!stack || !posts) return;

        const TARGET = '/';
        const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
        const coarse = matchMedia('(pointer: coarse)');
        const isAndroid = /Android/i.test(navigator.userAgent);
        const sig = window.pageSignal;
        const on = (opts) => (sig ? { ...(opts || {}), signal: sig } : opts);

        let locked = false;
        let suppressClickUntil = 0;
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

        function atTop() {
            return scrollY <= 2;
        }

        function zoomed() {
            return !!window.visualViewport && visualViewport.scale > 1.01;
        }

        function hasSelection() {
            const selection = window.getSelection && getSelection();
            return !!selection && selection.toString() !== '';
        }

        function blocked() {
            return locked || zoomed() || hasSelection() || !atTop();
        }

        function updateTouchAction() {
            const top = atTop();
            const scrolls = pageScrolls();
            document.body.classList.toggle('has-gesture', top && !scrolls);
            document.body.classList.toggle('at-top', top && scrolls);
            if (coarse.matches && !reducedMotion.matches) {
                stack.classList.toggle('is-gpu', top);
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
            const homeStack = doc && doc.querySelector('.home-stack');
            if (!homeStack) return;
            peek = document.createElement('div');
            peek.className = 'swipe-peek';
            peek.setAttribute('aria-hidden', 'true');
            peek.style.visibility = 'hidden';
            peek.appendChild(homeStack.cloneNode(true));
            document.body.appendChild(peek);
            peekH = peek.offsetHeight || innerHeight;
            peek.style.transform = `translate3d(0, ${-peekH}px, 0)`;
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
                const py = y >= 0 ? y - peekH : -peekH;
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
            removePeek();
            if (window.spaNavigate) {
                window.spaNavigate(TARGET, { viaSwipe, back: true });
                return;
            }
            if (viaSwipe) session('nav', 'swipe-back');
            location.assign(TARGET);
        }

        function commitSwipe(effDy, v) {
            if (!peek || reducedMotion.matches || !window.spaNavigate) {
                go(true);
                return;
            }
            if (locked) return;
            locked = true;

            const H = peekH || innerHeight;
            const curY = effOffset(Math.max(0, effDy));  // >= 0
            const rem = Math.max(0, H - curY);
            if (rem < 2) {
                window.spaNavigate(TARGET, { instant: true, back: true });
                return;
            }

            stack.classList.remove('is-settling');
            peek.classList.remove('is-settling');

            const frac = rem / H;
            const baseDur = Math.round(210 + 170 * frac);   // 210..380ms
            const dur = v > 0.5
                ? Math.round(Math.min(baseDur, Math.max(170, (rem / v) * 1.3)))
                : baseDur;
            const slope = (v * dur) / rem;
            const y1 = Math.min(0.92, Math.max(0.32, slope * 0.2));
            const easing = `cubic-bezier(0.2, ${y1.toFixed(2)}, 0.25, 1)`;

            stack.style.transition = `transform ${dur}ms ${easing}`;
            peek.style.transition = `transform ${dur}ms ${easing}`;
            stack.style.transform = `translate3d(0, ${H}px, 0)`;
            peek.style.transform = 'translate3d(0, 0px, 0)';

            let done = false;
            const finish = () => {
                if (done || (sig && sig.aborted)) return;
                done = true;
                window.spaNavigate(TARGET, { instant: true, back: true });
            };
            peek.addEventListener('transitionend', finish, { once: true });
            setTimeout(finish, dur + 35);
        }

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

        function effOffset(effDy) {
            const H = peekH || innerHeight;
            if (effDy >= 0) return Math.min(effDy, H);
            const R = innerHeight * 0.12;
            return -R * (1 - 1 / ((-effDy * 0.55) / R + 1));
        }

        function velocity(samples) {
            const last = samples[samples.length - 1];
            const first = samples.find((s) => last.t - s.t <= 80) || last;
            const dt = last.t - first.t;
            return dt > 0 ? (last.y - first.y) / dt : 0;
        }

        document.addEventListener('pointerdown', (event) => {
            if (touch && event.pointerId !== touch.id) {
                touch = null;
                settle();
                return;
            }
            if (event.pointerType !== 'touch' || !event.isPrimary || blocked()) return;
            stagePeek();
            stack.classList.remove('is-settling');
            stack.style.transition = '';
            if (peek) {
                peek.classList.remove('is-settling');
                peek.style.transition = '';
                peekH = peekH || peek.offsetHeight || innerHeight;
                peek.style.transform = `translate3d(0, ${-peekH}px, 0)`;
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
                scrolls: pageScrolls(),
            };
        }, on());

        document.addEventListener('pointermove', (event) => {
            if (!touch || event.pointerId !== touch.id) return;
            const dx = event.clientX - touch.x0;
            const dy = event.clientY - touch.y0;  // positive = downward (toward Home)

            touch.samples.push({ t: event.timeStamp, y: event.clientY });
            while (touch.samples.length > 2 && event.timeStamp - touch.samples[0].t > 120) {
                touch.samples.shift();
            }

            if (!touch.decided) {
                if (Math.hypot(dx, dy) < SLOP) return;
                if (Math.abs(dx) > Math.abs(dy) * 1.5 || (touch.scrolls && dy < 0)) {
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

        const supportsTouchAction = typeof CSS !== 'undefined' && CSS.supports &&
            CSS.supports('touch-action', 'pan-x pan-down pinch-zoom');
        if (!supportsTouchAction) {
            document.addEventListener('touchmove', (event) => {
                if (!touch || event.touches.length !== 1 || !event.cancelable) return;
                const t = event.touches[0];
                const dx = t.clientX - touch.x0;
                const dy = t.clientY - touch.y0;
                if (touch.scrolls && dy < 0) return;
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
            if (!atTop()) {
                wheelReset();
                disarmWheel(WHEEL_QUIET);
                return;
            }
            if (event.ctrlKey) return;
            if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
            const d = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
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

        // ---- Lifecycle ----

        updateTouchAction();
        addEventListener('scroll', updateTouchAction, on({ passive: true }));
        addEventListener('resize', () => {
            updateTouchAction();
            if (peek) peekH = peek.offsetHeight || innerHeight;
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

    window.__initThoughtsGesture = initThoughtsGesture;
    initThoughtsGesture();
})();
