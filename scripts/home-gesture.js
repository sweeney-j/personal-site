// Home page: swipe up (or scroll down, or press ↓) to go to Thoughts, like an app.
//
// The "Thoughts" link in the footer stays the real control; this only adds gestures on
// top of it, so without JS the page works exactly the same.
//   - Touch: .home-stack follows the finger (slightly heavier than 1:1, with resistance
//     past the threshold and a rubber band the wrong way). Release past the threshold,
//     or flick, to go; otherwise it springs back.
//   - Wheel / trackpad: scrolling down nudges the page up and goes after ~2 notches.
//   - Keyboard: ArrowDown, PageDown, Space or j.
//   - A one-time hint per session: the word rises a little, twice (plus a small chevron
//     on touch screens).
// A committed swipe sets sessionStorage.nav = 'swipe', which scripts/transitions.js
// turns into the shorter "swipe" view transition (style/home.css). The page is left
// where the finger dropped it, so the transition continues from there.

(function () {
    const stack = document.querySelector('.home-stack');
    const intro = document.querySelector('.home-intro');
    const link = document.querySelector('.home-next');
    if (!stack || !intro || !link) return;

    const TARGET = link.getAttribute('href');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const coarse = matchMedia('(pointer: coarse)');
    const isAndroid = /Android/i.test(navigator.userAgent);

    const MUTED = [0x6B, 0x72, 0x80];  // --muted
    const TEXT = [0x1A, 0x1A, 0x1A];   // --text

    let locked = false;           // navigating; ignore everything
    let frame = 0;
    let pending = null;           // { offset, p } to apply on the next animation frame

    function session(key, value) {
        try {
            if (value === undefined) return sessionStorage.getItem(key);
            sessionStorage.setItem(key, value);
        } catch (e) { /* storage blocked */ }
        return null;
    }

    // ---- Guards ----

    // The page really scrolls (e.g. 200% text size): leave vertical input to the browser.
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

    // touch-action: pan-x pinch-zoom only while the page fits the screen, so native
    // vertical scrolling still works when it doesn't.
    function updateTouchAction() {
        document.body.classList.toggle('has-gesture', !pageScrolls());
    }

    // ---- Rendering ----

    function mix(a, b, t) {
        return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;
    }

    function render(offset, p) {
        pending = { offset, p };
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            const { offset: y, p: progress } = pending;
            if (!reducedMotion.matches) {
                stack.style.transform = y ? `translate3d(0, ${y.toFixed(1)}px, 0)` : '';
                intro.style.opacity = progress ? String(1 - 0.15 * progress) : '';
            }
            link.style.color = progress ? mix(MUTED, TEXT, progress) : '';
        });
    }

    function settle() {
        stack.classList.remove('is-dragging');
        if (!stack.style.transform && !intro.style.opacity && !link.style.color) return;
        stack.classList.add('is-settling');
        render(0, 0);
    }

    stack.addEventListener('transitionend', (event) => {
        if (event.target === stack) stack.classList.remove('is-settling');
    });

    function reset() {
        cancelAnimationFrame(frame);
        frame = 0;
        stack.classList.remove('is-settling', 'is-dragging');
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
        if (viaSwipe) {
            session('nav', 'swipe');
            session('swiped', '1');
            if (chevron) chevron.classList.add('is-faded');
        }
        location.assign(TARGET);
    }

    // ---- Touch (Pointer Events) ----

    let touch = null;  // { id, x0, y0, dy, samples: [{ t, y }], decided, buzzed }

    function threshold() {
        return Math.min(110, innerHeight * 0.14);
    }

    // Upward drag follows at 0.6x, with extra resistance past the threshold. A downward
    // drag (the wrong way) is a rubber band that barely moves.
    function dragOffset(dy, T) {
        if (dy >= 0) return dy <= T ? -dy * 0.6 : -(T * 0.6 + (dy - T) * 0.25);
        const R = innerHeight * 0.12;
        return R * (1 - 1 / ((-dy * 0.55) / R + 1));
    }

    // Upward speed in px/ms over the last 80ms of movement.
    function velocity(samples) {
        const last = samples[samples.length - 1];
        const first = samples.find((s) => last.t - s.t <= 80) || last;
        const dt = last.t - first.t;
        return dt > 0 ? (first.y - last.y) / dt : 0;
    }

    document.addEventListener('pointerdown', (event) => {
        // A second finger (pinch-zoom) ends the drag and leaves it to the browser.
        if (touch && event.pointerId !== touch.id) {
            touch = null;
            settle();
            return;
        }
        if (event.pointerType !== 'touch' || !event.isPrimary || blocked()) return;
        cancelHint();
        stack.classList.remove('is-settling');
        touch = {
            id: event.pointerId,
            x0: event.clientX,
            y0: event.clientY,
            dy: 0,
            samples: [{ t: event.timeStamp, y: event.clientY }],
            decided: false,
            buzzed: false,
        };
    });

    document.addEventListener('pointermove', (event) => {
        if (!touch || event.pointerId !== touch.id) return;
        const dx = event.clientX - touch.x0;
        const dy = touch.y0 - event.clientY;  // positive = upward

        touch.samples.push({ t: event.timeStamp, y: event.clientY });
        while (touch.samples.length > 2 && event.timeStamp - touch.samples[0].t > 120) {
            touch.samples.shift();
        }

        // Within the first 8px, give up on mostly horizontal swipes.
        if (!touch.decided) {
            if (Math.hypot(dx, dy) < 8) return;
            if (Math.abs(dx) > Math.abs(dy) * 1.5) {
                touch = null;
                settle();
                return;
            }
            touch.decided = true;
            stack.classList.add('is-dragging');
        }

        touch.dy = dy;

        const T = threshold();
        const p = Math.min(Math.max(dy / T, 0), 1);
        if (p === 1 && !touch.buzzed) {
            touch.buzzed = true;
            if (isAndroid && navigator.vibrate) navigator.vibrate(8);
        }
        render(dragOffset(dy, T), p);
    });

    document.addEventListener('pointerup', (event) => {
        if (!touch || event.pointerId !== touch.id) return;
        const { dy, samples, decided } = touch;
        touch = null;
        if (decided && (dy >= threshold() || (dy >= 24 && velocity(samples) > 0.45))) {
            go(true);
        } else {
            settle();
        }
    });

    document.addEventListener('pointercancel', (event) => {
        if (!touch || event.pointerId !== touch.id) return;
        touch = null;
        settle();
    });

    // WebKit (iOS Safari) doesn't support the pinch-zoom keyword in touch-action, so
    // "pan-x pinch-zoom" falls back to auto and Safari claims vertical pans unless the
    // first vertical touchmove is cancelled. Browsers that support "pan-x pinch-zoom"
    // handle this on the compositor and keep a purely passive touch path.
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
        }, { passive: false });
    }

    // ---- Wheel / trackpad (passive; never prevents scrolling or zooming) ----

    let wheelAcc = 0;
    let wheelTimer = 0;

    // After Back, trackpad momentum from scrolling on Thoughts can keep arriving here,
    // sometimes starting well after the page shows. So the wheel stays disarmed until
    // the incoming stream has been quiet for WHEEL_QUIET ms (every event while disarmed
    // restarts that clock), or until DISARM_MAX ms pass without any wheel event at all.
    const WHEEL_QUIET = 300;
    const DISARM_MAX = 1500;
    let wheelDisarmed = false;
    let disarmTimer = 0;

    function disarmWheel() {
        wheelDisarmed = true;
        clearTimeout(disarmTimer);
        disarmTimer = setTimeout(() => { wheelDisarmed = false; }, DISARM_MAX);
    }

    function wheelReset() {
        clearTimeout(wheelTimer);
        wheelAcc = 0;
        settle();
    }

    addEventListener('wheel', (event) => {
        if (wheelDisarmed) {
            clearTimeout(disarmTimer);
            disarmTimer = setTimeout(() => { wheelDisarmed = false; }, WHEEL_QUIET);
            return;
        }
        if (event.ctrlKey || blocked()) return;
        if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        const d = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
        if (d <= 0) {
            if (wheelAcc) wheelReset();
            return;
        }
        cancelHint();
        stack.classList.remove('is-settling');
        wheelAcc += d;
        clearTimeout(wheelTimer);
        if (wheelAcc >= 120) {
            go(false);
            return;
        }
        wheelTimer = setTimeout(wheelReset, 180);
        render(-Math.min(wheelAcc * 0.35, 48), Math.min(wheelAcc / 120, 1));
    }, { passive: true });

    // ---- Keyboard ----

    addEventListener('keydown', (event) => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (!['ArrowDown', 'PageDown', ' ', 'j'].includes(event.key)) return;
        const el = event.target;
        if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
        if (blocked()) return;
        event.preventDefault();
        go(false);
    });

    // ---- Hint (once per session) ----

    let chevron = null;
    let hintTimer = 0;

    if (coarse.matches && !session('swiped')) {
        const svgNS = 'http://www.w3.org/2000/svg';
        chevron = document.createElementNS(svgNS, 'svg');
        chevron.setAttribute('class', 'home-chevron');
        chevron.setAttribute('viewBox', '0 0 9 9');
        chevron.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', 'M1 6 4.5 2.5 8 6');
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', 'currentColor');
        path.setAttribute('stroke-width', '1.25');
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        chevron.append(path);
        link.prepend(chevron);
    }

    function cancelHint() {
        clearTimeout(hintTimer);
        hintTimer = 0;
    }

    if (!session('hinted') && !reducedMotion.matches) {
        hintTimer = setTimeout(() => {
            if (locked) return;
            session('hinted', '1');
            link.classList.add('is-hinting');
            link.addEventListener('animationend', () => link.classList.remove('is-hinting'), { once: true });
        }, 2400);
    }
    // Any interaction counts; the hint is only for people who haven't found the way yet.
    addEventListener('pointerdown', cancelHint, { passive: true });
    addEventListener('keydown', cancelHint);

    // ---- Lifecycle ----

    updateTouchAction();
    addEventListener('resize', updateTouchAction);

    // Arriving here with Back/Forward: disarm the wheel so the tail of trackpad momentum
    // doesn't bounce straight back to Thoughts.
    const entry = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (entry && entry.type === 'back_forward') disarmWheel();

    // Coming back with Back restores this page from the bfcache exactly as it was left
    // (half-dragged, locked). Reset it, and ignore the inertia here too.
    addEventListener('pageshow', (event) => {
        if (!event.persisted) return;
        reset();
        cancelHint();
        link.classList.remove('is-hinting');
        disarmWheel();
        updateTouchAction();
    });
})();
