// Home page: swipe up (or scroll down, or press ↓) to go to Thoughts, like an app.
//
// The "Thoughts" link in the footer stays the real control; this only adds gestures on
// top of it, so without JS the page works exactly the same.
//   - Touch: attaches a live preview of /thoughts/ (.swipe-peek) right underneath Home
//     so both screens move together with your finger, then glides smoothly into place
//     matching your release speed and swaps the real DOM seamlessly at y = 0.
//   - Wheel / trackpad: scrolling down nudges the page up and goes after ~2 notches.
//   - Keyboard: ArrowDown, PageDown, Space or j.
//   - A one-time hint per session: the word rises a little, twice.

(function () {
    const stack = document.querySelector('.home-stack');
    const intro = document.querySelector('.home-intro');
    const link = document.querySelector('.home-next');
    if (!stack || !intro || !link) return;

    const TARGET = link.getAttribute('href');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const isAndroid = /Android/i.test(navigator.userAgent);
    const sig = window.pageSignal;
    const on = (opts) => (sig ? { ...(opts || {}), signal: sig } : opts);

    const MUTED = [0x6B, 0x72, 0x80];  // --muted
    const TEXT = [0x1A, 0x1A, 0x1A];   // --text

    let locked = false;
    let frame = 0;
    let pending = null;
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
        document.body.classList.toggle('has-gesture', !pageScrolls());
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
        const nextStack = doc && doc.querySelector('.thoughts-stack');
        if (!nextStack) return;
        peek = document.createElement('div');
        peek.className = 'swipe-peek';
        peek.setAttribute('aria-hidden', 'true');
        peek.appendChild(nextStack.cloneNode(true));
        document.body.appendChild(peek);
        peekH = peek.offsetHeight || stack.offsetHeight || innerHeight;
        peek.style.transform = `translate3d(0, ${peekH}px, 0)`;
    }

    // ---- Rendering ----

    function mix(a, b, t) {
        return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;
    }

    function applyTransforms(y, progress) {
        if (!reducedMotion.matches) {
            stack.style.transform = y ? `translate3d(0, ${y.toFixed(1)}px, 0)` : '';
            if (peek) {
                const py = y <= 0 ? peekH + y : peekH;
                peek.style.transform = `translate3d(0, ${py.toFixed(1)}px, 0)`;
            } else {
                intro.style.opacity = progress ? String(1 - 0.15 * progress) : '';
            }
        }
        link.style.color = progress ? mix(MUTED, TEXT, progress) : '';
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
        if (!stack.style.transform && !intro.style.opacity && !link.style.color && !peek) return;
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
        intro.style.opacity = '';
        link.style.color = '';
        locked = false;
        touch = null;
        wheelAcc = 0;
    }

    function go(viaSwipe) {
        if (locked) return;
        locked = true;
        cancelHint();
        if (window.spaNavigate) {
            window.spaNavigate(TARGET, { viaSwipe });
            return;
        }
        if (viaSwipe) {
            session('nav', 'swipe');
        }
        location.assign(TARGET);
    }

    // Glides both Home and the attached Thoughts sheet to completion from their exact
    // finger-release position, then swaps the real DOM underneath with zero jump.
    function commitSwipe(dy, v) {
        if (!peek || reducedMotion.matches || !window.spaNavigate) {
            removePeek();
            go(true);
            return;
        }
        if (locked) return;
        locked = true;
        cancelHint();
        if (frame) {
            cancelAnimationFrame(frame);
            frame = 0;
        }

        const H = peekH || stack.offsetHeight || innerHeight;
        const curY = dragOffset(Math.max(0, dy));   // <= 0
        const rem = Math.max(0, H + curY);
        if (rem < 2) {
            window.spaNavigate(TARGET, { instant: true });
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
        stack.style.transform = `translate3d(0, ${-H}px, 0)`;
        peek.style.transform = 'translate3d(0, 0px, 0)';

        let done = false;
        const finish = () => {
            if (done || (sig && sig.aborted)) return;
            done = true;
            window.spaNavigate(TARGET, { instant: true });
        };
        peek.addEventListener('transitionend', finish, { once: true });
        setTimeout(finish, dur + 40);
    }

    let suppressClickUntil = 0;

    document.addEventListener('click', (event) => {
        if (performance.now() < suppressClickUntil) {
            event.preventDefault();
            event.stopPropagation();
        }
    }, on({ capture: true }));

    // ---- Touch (Pointer Events) ----

    let touch = null;  // { id, x0, y0, dy, samples: [{ t, y }], decided, buzzed }

    function threshold() {
        return Math.min(110, innerHeight * 0.14);
    }

    // Upward drag tracks smoothly across the whole screen (0.92x when peeking).
    // Downward drag (the wrong way) is a stiff rubber band.
    function dragOffset(dy) {
        const H = peekH || innerHeight;
        if (dy >= 0) return -Math.min(dy * 0.92, H);
        const R = innerHeight * 0.12;
        return R * (1 - 1 / ((-dy * 0.55) / R + 1));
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
            if (Math.hypot(dx, dy) < 8) return;
            if (Math.abs(dx) > Math.abs(dy) * 1.5) {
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

    // ---- Wheel / trackpad (passive; never prevents scrolling or zooming) ----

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
            if (wheelAcc) wheelReset();
            return;
        }
        cancelHint();
        stack.classList.remove('is-settling');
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
    addEventListener('resize', updateTouchAction, on());

    if (sig) {
        sig.addEventListener('abort', () => {
            cancelHint();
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
        cancelHint();
        link.classList.remove('is-hinting');
        disarmWheel(DISARM_MAX);
        updateTouchAction();
    }, on());
})();
