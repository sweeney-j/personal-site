// Thoughts index (/thoughts/): swipe down at the top (or scroll up past the top) to
// return to Home (/), mirroring scripts/home-gesture.js in reverse.
//
// Attaches a live preview of Home (.swipe-peek) right above Thoughts during a downward
// touch drag so both screens glide together seamlessly without an abrupt jump on release.

(function () {
    const stack = document.querySelector('.thoughts-stack');
    const posts = document.querySelector('.posts');
    if (!stack || !posts) return;

    const TARGET = '/';
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const isAndroid = /Android/i.test(navigator.userAgent);
    const sig = window.pageSignal;
    const on = (opts) => (sig ? { ...(opts || {}), signal: sig } : opts);

    let locked = false;
    let frame = 0;
    let pending = null;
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
    }

    // ---- Live destination sheet (.swipe-peek) ----

    function removePeek() {
        if (peek) {
            peek.remove();
            peek = null;
        }
    }

    function ensurePeek() {
        if (peek || reducedMotion.matches || !window.spaGetCachedDoc) return;
        const doc = window.spaGetCachedDoc(TARGET);
        const homeStack = doc && doc.querySelector('.home-stack');
        if (!homeStack) return;
        peek = document.createElement('div');
        peek.className = 'swipe-peek';
        peek.setAttribute('aria-hidden', 'true');
        peek.appendChild(homeStack.cloneNode(true));
        document.body.appendChild(peek);
        peekH = peek.offsetHeight || innerHeight;
        peek.style.transform = `translate3d(0, ${-peekH}px, 0)`;
    }

    // ---- Rendering ----

    function applyTransforms(y, progress) {
        if (!reducedMotion.matches) {
            stack.style.transform = y ? `translate3d(0, ${y.toFixed(1)}px, 0)` : '';
            if (peek) {
                const py = y >= 0 ? y - peekH : -peekH;
                peek.style.transform = `translate3d(0, ${py.toFixed(1)}px, 0)`;
            } else {
                posts.style.opacity = progress ? String(1 - 0.15 * progress) : '';
            }
        }
    }

    function render(offset, p) {
        pending = { offset, p };
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            if (sig && sig.aborted) return;
            applyTransforms(pending.offset, pending.p);
        });
    }

    function settle() {
        if (frame) {
            cancelAnimationFrame(frame);
            frame = 0;
        }
        stack.classList.remove('is-dragging');
        stack.style.transition = '';
        if (!stack.style.transform && !posts.style.opacity && !peek) return;
        stack.classList.add('is-settling');
        if (peek) {
            peek.style.transition = '';
            peek.classList.add('is-settling');
            const p = peek;
            p.addEventListener('transitionend', () => {
                if (peek === p) removePeek();
            }, { once: true });
        }
        applyTransforms(0, 0);
    }

    stack.addEventListener('transitionend', (event) => {
        if (event.target === stack) stack.classList.remove('is-settling');
    }, on());

    function reset() {
        cancelAnimationFrame(frame);
        frame = 0;
        removePeek();
        stack.classList.remove('is-settling', 'is-dragging');
        stack.style.transition = '';
        stack.style.transform = '';
        posts.style.opacity = '';
        locked = false;
        touch = null;
        wheelAcc = 0;
    }

    function go(viaSwipe) {
        if (locked) return;
        locked = true;
        if (window.spaNavigate) {
            window.spaNavigate(TARGET, { viaSwipe, back: true });
            return;
        }
        if (viaSwipe) {
            session('nav', 'swipe-back');
        }
        location.assign(TARGET);
    }

    function commitSwipe(dy, v) {
        if (!peek || reducedMotion.matches || !window.spaNavigate) {
            removePeek();
            go(true);
            return;
        }
        if (locked) return;
        locked = true;
        if (frame) {
            cancelAnimationFrame(frame);
            frame = 0;
        }

        const H = peekH || innerHeight;
        const curY = dragOffset(Math.max(0, dy));   // >= 0
        const rem = Math.max(0, H - curY);
        if (rem < 2) {
            window.spaNavigate(TARGET, { instant: true, back: true });
            return;
        }

        stack.classList.remove('is-settling');
        peek.classList.remove('is-settling');
        stack.style.transition = '';
        peek.style.transition = '';
        applyTransforms(curY, 1);
        void peek.offsetHeight;

        const frac = rem / H;
        const maxDur = Math.round(280 + 280 * frac);
        const moving = v >= 0.35;
        const dur = moving ? Math.round(Math.min(maxDur, Math.max(280, (rem / v) * 1.4))) : maxDur;
        const easing = moving
            ? 'cubic-bezier(0.22, 0.84, 0.32, 1)'
            : 'cubic-bezier(0.33, 0.7, 0.25, 1)';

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
        setTimeout(finish, dur + 40);
    }

    // Suppress synthetic click on a post/crumb link right after a drag gesture.
    document.addEventListener('click', (event) => {
        if (performance.now() < suppressClickUntil) {
            event.preventDefault();
            event.stopPropagation();
        }
    }, on({ capture: true }));

    // ---- Touch (Pointer Events) ----

    let touch = null;  // { id, x0, y0, dy, samples: [{ t, y }], decided, buzzed, scrolls }

    function threshold() {
        return Math.min(110, innerHeight * 0.14);
    }

    function dragOffset(dy) {
        const H = peekH || innerHeight;
        if (dy >= 0) return Math.min(dy * 0.92, H);
        const R = innerHeight * 0.12;
        return -R * (1 - 1 / ((-dy * 0.55) / R + 1));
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
        removePeek();
        stack.classList.remove('is-settling');
        stack.style.transition = '';
        touch = {
            id: event.pointerId,
            x0: event.clientX,
            y0: event.clientY,
            dy: 0,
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
            if (Math.hypot(dx, dy) < 8) return;
            if (Math.abs(dx) > Math.abs(dy) * 1.5 || (touch.scrolls && dy < 0)) {
                touch = null;
                settle();
                return;
            }
            touch.decided = true;
            stack.classList.add('is-dragging');
            ensurePeek();
        }

        touch.dy = dy;

        const T = threshold();
        const p = Math.min(Math.max(dy / T, 0), 1);
        if (p === 1 && !touch.buzzed) {
            touch.buzzed = true;
            if (isAndroid && navigator.vibrate) navigator.vibrate(8);
        }
        render(dragOffset(dy), p);
    }, on());

    document.addEventListener('pointerup', (event) => {
        if (!touch || event.pointerId !== touch.id) return;
        const { dy, samples, decided } = touch;
        touch = null;
        if (decided) suppressClickUntil = performance.now() + 400;
        const v = velocity(samples);
        if (decided && (dy >= threshold() || (dy >= 24 && v > 0.45))) {
            commitSwipe(dy, v);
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
        settle();
    }

    addEventListener('wheel', (event) => {
        if (!atTop()) {
            if (wheelAcc) wheelReset();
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
            if (wheelAcc) wheelReset();
            return;
        }
        stack.classList.remove('is-settling');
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
    addEventListener('resize', updateTouchAction, on());

    if (sig) {
        sig.addEventListener('abort', () => {
            removePeek();
            clearTimeout(wheelTimer);
            clearTimeout(disarmTimer);
            cancelAnimationFrame(frame);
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
})();
