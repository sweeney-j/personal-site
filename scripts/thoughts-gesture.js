// Thoughts index (/thoughts/): swipe down at the top (or scroll up past the top) to
// return to Home (/), mirroring scripts/home-gesture.js in reverse.
//
// Normal scrolling through posts is untouched:
//   - Touch only engages when the gesture starts at the top of the page (scrollY <= 2)
//     and pulls downward (or rubber-bands upward when the list fits the screen). When
//     the list overflows, swiping up scrolls down through the posts natively.
//   - Wheel / trackpad only engages at scrollY <= 2, and disarms while scrolling up from
//     lower on the page until the wheel stream goes quiet, so scrolling back to the top
//     never overshoots onto Home.

(function () {
    const stack = document.querySelector('.thoughts-stack');
    const posts = document.querySelector('.posts');
    if (!stack || !posts) return;

    const TARGET = '/';
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const isAndroid = /Android/i.test(navigator.userAgent);

    let locked = false;
    let frame = 0;
    let pending = null;
    let suppressClickUntil = 0;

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

    // Short list: handle all vertical drags here (pan-x pinch-zoom).
    // Long list at top: let upward finger movement scroll down natively (pan-down),
    // while downward finger movement pulls toward Home. Once scrolled, leave everything native.
    function updateTouchAction() {
        const top = atTop();
        const scrolls = pageScrolls();
        document.body.classList.toggle('has-gesture', top && !scrolls);
        document.body.classList.toggle('at-top', top && scrolls);
    }

    // ---- Rendering ----

    function render(offset, p) {
        pending = { offset, p };
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            const { offset: y, p: progress } = pending;
            if (!reducedMotion.matches) {
                stack.style.transform = y ? `translate3d(0, ${y.toFixed(1)}px, 0)` : '';
                posts.style.opacity = progress ? String(1 - 0.15 * progress) : '';
            }
        });
    }

    function settle() {
        stack.classList.remove('is-dragging');
        if (!stack.style.transform && !posts.style.opacity) return;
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
        posts.style.opacity = '';
        locked = false;
        touch = null;
        wheelAcc = 0;
    }

    function go(viaSwipe) {
        if (locked) return;
        locked = true;
        if (viaSwipe) {
            session('nav', 'swipe-back');
        }
        location.assign(TARGET);
    }

    // Suppress synthetic click on a post/crumb link right after a drag gesture.
    document.addEventListener('click', (event) => {
        if (performance.now() < suppressClickUntil) {
            event.preventDefault();
            event.stopPropagation();
        }
    }, true);

    // ---- Touch (Pointer Events) ----

    let touch = null;  // { id, x0, y0, dy, samples: [{ t, y }], decided, buzzed, scrolls }

    function threshold() {
        return Math.min(110, innerHeight * 0.14);
    }

    // Downward drag (dy >= 0) follows at 0.6x, with extra resistance past the threshold.
    // Upward drag (dy < 0, only when the page doesn't scroll) is a stiff rubber band.
    function dragOffset(dy, T) {
        if (dy >= 0) return dy <= T ? dy * 0.6 : T * 0.6 + (dy - T) * 0.25;
        const R = innerHeight * 0.12;
        return -R * (1 - 1 / ((-dy * 0.55) / R + 1));
    }

    // Downward speed in px/ms over the last 80ms of movement.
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
        stack.classList.remove('is-settling');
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
    });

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
            // Give up on horizontal swipes, or upward swipes when the post list scrolls.
            if (Math.abs(dx) > Math.abs(dy) * 1.5 || (touch.scrolls && dy < 0)) {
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
        if (decided) suppressClickUntil = performance.now() + 400;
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

    // WebKit (iOS Safari) fallback: cancel vertical downward touchmove (and upward
    // rubber-band when the page doesn't scroll) so Safari doesn't claim pull-to-refresh
    // or rubber-band panning. Upward swipes on a scrollable list stay native.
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
        }, { passive: false });
    }

    // ---- Wheel / trackpad (passive) ----

    let wheelAcc = 0;
    let wheelTimer = 0;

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
        // While scrolled down the list, disarm so scrolling back to the top stops cleanly
        // at the top instead of overshooting onto Home.
        if (!atTop()) {
            if (wheelAcc) wheelReset();
            disarmWheel(WHEEL_QUIET);
            return;
        }
        if (wheelDisarmed) {
            clearTimeout(disarmTimer);
            disarmTimer = setTimeout(() => { wheelDisarmed = false; }, WHEEL_QUIET);
            return;
        }
        if (event.ctrlKey || blocked()) return;
        if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        const d = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
        // Pulling up past the top has deltaY < 0.
        if (d >= 0) {
            if (wheelAcc) wheelReset();
            return;
        }
        stack.classList.remove('is-settling');
        wheelAcc += -d;
        clearTimeout(wheelTimer);
        if (wheelAcc >= 120) {
            go(false);
            return;
        }
        wheelTimer = setTimeout(wheelReset, 180);
        render(Math.min(wheelAcc * 0.35, 48), Math.min(wheelAcc / 120, 1));
    }, { passive: true });

    // ---- Lifecycle ----

    updateTouchAction();
    addEventListener('scroll', updateTouchAction, { passive: true });
    addEventListener('resize', updateTouchAction);

    const entry = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (entry && entry.type === 'back_forward') disarmWheel();

    addEventListener('pageshow', (event) => {
        if (!event.persisted) return;
        reset();
        disarmWheel();
        updateTouchAction();
    });
})();
