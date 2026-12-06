// Unified 2D spatial gesture controller for Home (/), Thoughts (/thoughts/), and
// Pinboard (/pinboard/).
//
// Spatial map:
//   [0,0] Home  <-- horizontal -->  [1,0] Pinboard
//     ^
//     | vertical
//     v
//   [0,1] Thoughts
//
// Handles:
//   - Direct Touch Events with pre-staged offscreen .swipe-peek sheets for 120fps 1:1
//     GPU-composited tracking, rubber-band resistance, flick velocity commits, and
//     mid-drag bold weight transfer.
//   - Passive two-finger trackpad / wheel gestures with momentum disarming across swaps.
//   - Directional keyboard shortcuts (Arrow keys, PageDown, Space, h/j/k/l).

(function () {
    const SLOP = 4;
    const FLICK_MIN_DIST = 14;
    const FLICK_MIN_VEL = 0.35;

    const WHEEL_THRESHOLD = 8;
    const WHEEL_DECAY_MS = 180;
    const WHEEL_QUIET_MS = 300;
    const DISARM_MAX_MS = 1500;

    // Geometry for each navigation direction (`sign`: stack displacement sign along `axis`
    // as the user moves toward the destination).
    const DIRECTIONS = {
        down:  { axis: 'y', sign: -1, peekMod: 'from-bottom', navOpts: { dir: 'down' },  fallbackNav: 'swipe' },
        right: { axis: 'x', sign: -1, peekMod: 'from-right',  navOpts: { dir: 'right' }, fallbackNav: 'swipe' },
        up:    { axis: 'y', sign:  1, peekMod: 'from-top',    navOpts: { back: true },   fallbackNav: 'swipe-back' },
        left:  { axis: 'x', sign:  1, peekMod: 'from-left',   navOpts: { dir: 'left' },  fallbackNav: '' },
    };

    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const coarse = matchMedia('(pointer: coarse)');
    const isAndroid = /Android/i.test(navigator.userAgent);

    const { session, idle, onTransformEnd } = window.spa;

    // ---- Pure Kinematics & Input Guards ----

    function viewportSpan(axis) {
        return axis === 'y' ? innerHeight : innerWidth;
    }

    function swipeThreshold(axis) {
        return Math.min(96, viewportSpan(axis) * 0.12);
    }

    function translateAxis(axis, px) {
        return axis === 'y' ? `translate3d(0, ${px}px, 0)` : `translate3d(${px}px, 0, 0)`;
    }

    function effectiveDrag(raw) {
        return raw > 0 ? Math.max(0, raw - SLOP) : Math.min(0, raw + SLOP);
    }

    function rubberBandOffset(eff, span) {
        if (eff >= 0) return Math.min(eff, span);
        const R = span * 0.12;
        return -R * (1 - 1 / ((-eff * 0.55) / R + 1));
    }

    function sampleVelocity(samples, route) {
        const last = samples[samples.length - 1];
        const first = samples.find((s) => last.t - s.t <= 80) || last;
        const dt = last.t - first.t;
        if (dt <= 0) return 0;
        const delta = route.axis === 'y' ? last.y - first.y : last.x - first.x;
        return (route.sign * delta) / dt;
    }

    function computeGlideTiming(axis, rem, span, v) {
        const isY = axis === 'y';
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
        return { dur, easing: `cubic-bezier(0.2, ${y1.toFixed(2)}, 0.25, 1)` };
    }

    function isZoomed() {
        return !!window.visualViewport && visualViewport.scale > 1.01;
    }

    function hasTextSelection() {
        const sel = window.getSelection && getSelection();
        return !!sel && sel.toString() !== '';
    }

    function isEditableTarget(el) {
        return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
    }

    // Shared breadcrumb bold feedback when swiping back toward Home (Thoughts & Pinboard).
    function crumbReturnBold(crumbs) {
        return {
            onDragBold(_route, eff) {
                if (crumbs) crumbs.classList.toggle('is-heading-home', eff > 10);
            },
            onCommitBold() {
                if (crumbs) crumbs.classList.add('is-heading-home');
            },
            onResetBold() {
                if (crumbs) crumbs.classList.remove('is-heading-home');
            },
        };
    }

    // ---- Room Definitions ----

    function matchRoom() {
        const homeStack = document.querySelector('body.home > .home-stack');
        if (homeStack) {
            const intro = homeStack.querySelector('.home-intro');
            const nextLink = homeStack.querySelector('.home-next');
            if (!intro || !nextLink) return null;
            const rightLink = document.querySelector('.home-right');
            const pageScrolls = () =>
                document.documentElement.scrollHeight > Math.max(innerHeight, homeStack.offsetHeight || 0) + 8;

            return {
                stack: homeStack,
                hintEl: document.querySelector('.home-footer'),
                routes: [
                    {
                        dir: 'down',
                        target: nextLink.getAttribute('href') || '/thoughts/',
                        peekSelector: '.thoughts-stack',
                        linkEl: nextLink,
                        stageHeadingHome: true,
                    },
                    {
                        dir: 'right',
                        target: (rightLink && rightLink.getAttribute('href')) || '/pinboard/',
                        peekSelector: '.pinboard-stack',
                        linkEl: rightLink,
                        stageHeadingHome: true,
                    },
                ],
                keys: { ArrowDown: 'y', PageDown: 'y', ' ': 'y', j: 'y', ArrowRight: 'x', l: 'x' },
                canEngage: () => !pageScrolls() || scrollY + innerHeight >= document.documentElement.scrollHeight - 4,
                syncTouchClasses() {
                    const fit = !pageScrolls();
                    document.body.classList.toggle('has-gesture', fit);
                    if (coarse.matches && fit && !reducedMotion.matches) {
                        homeStack.classList.add('is-gpu');
                    }
                },
                pickTouchRoute(dx, dy, x0, byAxis) {
                    const leftDx = -dx;
                    const upDy = -dy;
                    if (Math.abs(leftDx) > Math.abs(upDy)) {
                        // Leave left-edge rightward swipe to iOS Safari's native Back gesture.
                        if (x0 < 24 && leftDx < 0) return null;
                        return byAxis.x;
                    }
                    return byAxis.y;
                },
                onDragBold(route, eff, T) {
                    const isY = route.axis === 'y';
                    nextLink.classList.toggle('is-target', isY && eff > 8);
                    if (rightLink) rightLink.classList.toggle('is-target', !isY && eff > 8);
                    const c = route.peekEl && route.peekEl.querySelector('.crumbs');
                    if (c) c.classList.toggle('is-heading-home', eff < T * 0.45);
                },
                onCommitBold(route) {
                    if (route.linkEl) route.linkEl.classList.add('is-target');
                    const c = route.peekEl && route.peekEl.querySelector('.crumbs');
                    if (c) c.classList.remove('is-heading-home');
                },
                onResetBold(routes) {
                    nextLink.classList.remove('is-target');
                    if (rightLink) rightLink.classList.remove('is-target');
                    routes.forEach((r) => {
                        const c = r.peekEl && r.peekEl.querySelector('.crumbs');
                        if (c) c.classList.add('is-heading-home');
                    });
                },
            };
        }

        const thoughtsStack = document.querySelector('body.thoughts > .thoughts-stack');
        if (thoughtsStack) {
            if (!thoughtsStack.querySelector('.posts')) return null;
            const crumbs = thoughtsStack.querySelector('.crumbs');
            const pageScrolls = () => {
                const content = thoughtsStack.querySelector('.content');
                return (content ? content.offsetHeight : 0) > innerHeight + 4;
            };
            const atTop = () => scrollY <= 2;

            return {
                stack: thoughtsStack,
                trackScroll: true,
                routes: [{ dir: 'up', target: '/', peekSelector: '.home-stack' }],
                keys: { ArrowUp: 'y', k: 'y' },
                canEngage: atTop,
                onWheelPrecheck(disarmWheel, wheelReset) {
                    if (!atTop()) {
                        wheelReset();
                        disarmWheel(WHEEL_QUIET_MS);
                        return false;
                    }
                    return true;
                },
                syncTouchClasses() {
                    const top = atTop();
                    const scrolls = pageScrolls();
                    document.body.classList.toggle('has-gesture', top && !scrolls);
                    document.body.classList.toggle('at-top', top && scrolls);
                    if (coarse.matches && !reducedMotion.matches) {
                        thoughtsStack.classList.toggle('is-gpu', top);
                    }
                },
                captureTouchMeta: () => ({ scrolls: pageScrolls() }),
                pickTouchRoute(dx, dy, _x0, byAxis, meta) {
                    if (Math.abs(dx) > Math.abs(dy) * 1.5 || (meta.scrolls && dy < 0)) return null;
                    return byAxis.y;
                },
                ...crumbReturnBold(crumbs),
            };
        }

        const pinboardStack = document.querySelector('body.pinboard > .pinboard-stack');
        if (pinboardStack) {
            const crumbs = pinboardStack.querySelector('.crumbs');
            return {
                stack: pinboardStack,
                routes: [{ dir: 'left', target: '/', peekSelector: '.home-stack' }],
                keys: { ArrowLeft: 'x', h: 'x' },
                canEngage: () => true,
                // Leave extreme left-edge swipe (< 20px) to iOS Safari's native system Back.
                canStartTouch: (t) => t.clientX >= 20,
                syncTouchClasses() {
                    document.body.classList.add('has-h-gesture');
                    if (coarse.matches && !reducedMotion.matches) {
                        pinboardStack.classList.add('is-gpu');
                    }
                },
                pickTouchRoute(dx, dy, _x0, byAxis) {
                    return Math.abs(dy) > Math.abs(dx) ? null : byAxis.x;
                },
                ...crumbReturnBold(crumbs),
            };
        }

        return null;
    }

    // ---- Unified Room Controller ----

    function mountRoomController(room) {
        const { stack } = room;
        const sig = window.pageSignal;
        const on = (opts) => (sig ? { ...(opts || {}), signal: sig } : opts);

        const routes = room.routes.map((r) => ({
            ...DIRECTIONS[r.dir],
            ...r,
            peekEl: null,
            peekSpan: 0,
        }));
        const routeByAxis = Object.fromEntries(routes.map((r) => [r.axis, r]));

        let locked = false;
        let suppressClickUntil = 0;
        let touch = null;

        function blocked() {
            return locked || isZoomed() || hasTextSelection() || !room.canEngage();
        }

        // ---- Pre-staged .swipe-peek Sheets ----

        function measurePeek(route) {
            if (!route.peekEl) return viewportSpan(route.axis);
            return route.axis === 'y'
                ? (route.peekEl.offsetHeight || stack.offsetHeight || innerHeight)
                : (route.peekEl.offsetWidth || innerWidth);
        }

        function restPeekTransform(route) {
            return translateAxis(route.axis, -route.sign * route.peekSpan);
        }

        function parkPeek(route) {
            if (!route.peekEl) return;
            route.peekSpan = measurePeek(route);
            route.peekEl.style.transform = restPeekTransform(route);
        }

        function removePeeks() {
            for (const r of routes) {
                if (r.peekEl) {
                    r.peekEl.remove();
                    r.peekEl = null;
                }
            }
        }

        function stagePeeks() {
            if (reducedMotion.matches || !window.spaGetCachedDoc) return;
            if (sig && sig.aborted) return;

            for (const r of routes) {
                if (r.peekEl) continue;
                const doc = window.spaGetCachedDoc(r.target);
                const source = doc && doc.querySelector(r.peekSelector);
                if (!source) continue;

                const el = document.createElement('div');
                el.className = `swipe-peek swipe-peek--${r.peekMod}`;
                el.setAttribute('aria-hidden', 'true');
                el.appendChild(source.cloneNode(true));
                if (r.stageHeadingHome) {
                    const c = el.querySelector('.crumbs');
                    if (c) c.classList.add('is-heading-home');
                }
                document.body.appendChild(el);
                r.peekEl = el;
                parkPeek(r);
            }
        }

        if (coarse.matches && !reducedMotion.matches) {
            idle(stagePeeks, 200);
            window.addEventListener('spa:cached', stagePeeks, on());
        }

        // ---- GPU Transform Rendering, Settle & Commit ----

        function applyDragPosition(route, mag) {
            if (reducedMotion.matches) return;
            const stackPos = route.sign * mag;
            stack.style.transform = stackPos ? translateAxis(route.axis, stackPos.toFixed(1)) : '';
            if (route.peekEl) {
                const span = route.peekSpan;
                const peekPos = mag > 0 ? route.sign * (mag - span) : -route.sign * span;
                route.peekEl.style.transform = translateAxis(route.axis, peekPos.toFixed(1));
            }
        }

        function settle() {
            room.onResetBold(routes);
            stack.classList.remove('is-dragging');
            stack.style.transition = '';
            if (!stack.style.transform) return;

            stack.classList.add('is-settling');
            for (const r of routes) {
                const p = r.peekEl;
                if (!p) continue;
                p.style.transition = '';
                const rest = restPeekTransform(r);
                if (p.style.transform && p.style.transform !== rest) {
                    p.classList.add('is-settling');
                    onTransformEnd(p, () => {
                        if (r.peekEl === p) p.classList.remove('is-settling');
                    }, { once: true, signal: sig });
                }
                p.style.transform = rest;
            }
            stack.style.transform = '';
        }

        onTransformEnd(stack, () => stack.classList.remove('is-settling'), { signal: sig });

        function navigateTo(route, viaSwipe) {
            if (locked) return;
            locked = true;
            cancelHint();
            removePeeks();
            if (window.spaNavigate) {
                window.spaNavigate(route.target, { viaSwipe, ...route.navOpts });
                return;
            }
            if (viaSwipe && route.fallbackNav) session('nav', route.fallbackNav);
            location.assign(route.target);
        }

        function commitSwipe(route, eff, v) {
            const peek = route.peekEl;
            if (!peek || reducedMotion.matches || !window.spaNavigate) {
                navigateTo(route, true);
                return;
            }
            if (locked) return;
            locked = true;
            cancelHint();
            room.onCommitBold(route);

            const span = route.peekSpan || measurePeek(route);
            const traveled = rubberBandOffset(Math.max(0, eff), span);
            const rem = Math.max(0, span - traveled);
            if (rem < 2) {
                window.spaNavigate(route.target, { instant: true, ...route.navOpts });
                return;
            }

            stack.classList.remove('is-settling');
            peek.classList.remove('is-settling');

            const { dur, easing } = computeGlideTiming(route.axis, rem, span, v);
            stack.style.transition = `transform ${dur}ms ${easing}`;
            peek.style.transition = `transform ${dur}ms ${easing}`;
            stack.style.transform = translateAxis(route.axis, route.sign * span);
            peek.style.transform = 'translate3d(0px, 0px, 0)';

            let done = false;
            const finish = () => {
                if (done || (sig && sig.aborted)) return;
                done = true;
                offEnd();
                window.spaNavigate(route.target, { instant: true, ...route.navOpts });
            };
            const offEnd = onTransformEnd(peek, finish, { once: true, signal: sig });
            setTimeout(finish, dur + 40);
        }

        document.addEventListener('click', (event) => {
            if (performance.now() < suppressClickUntil) {
                event.preventDefault();
                event.stopPropagation();
            }
        }, on({ capture: true }));

        // ---- Direct Touch Events ----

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
            if (room.canStartTouch && !room.canStartTouch(t)) return;

            cancelHint();
            stagePeeks();
            stack.classList.remove('is-settling');
            stack.style.transition = '';
            for (const r of routes) {
                if (!r.peekEl) continue;
                r.peekEl.classList.remove('is-settling');
                r.peekEl.style.transition = '';
                parkPeek(r);
            }

            touch = {
                x0: t.clientX,
                y0: t.clientY,
                route: null,
                eff: 0,
                samples: [{ t: performance.now(), x: t.clientX, y: t.clientY }],
                buzzed: false,
                meta: room.captureTouchMeta ? room.captureTouchMeta() : null,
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
            const dx = t.clientX - touch.x0;
            const dy = t.clientY - touch.y0;
            const now = performance.now();

            touch.samples.push({ t: now, x: t.clientX, y: t.clientY });
            while (touch.samples.length > 2 && now - touch.samples[0].t > 120) {
                touch.samples.shift();
            }

            if (!touch.route) {
                if (Math.hypot(dx, dy) < SLOP) return;
                const chosen = room.pickTouchRoute(dx, dy, touch.x0, routeByAxis, touch.meta);
                if (!chosen) {
                    touch = null;
                    return;
                }
                touch.route = chosen;
                stack.classList.add('is-dragging');
            }

            if (event.cancelable) event.preventDefault();

            const route = touch.route;
            const raw = route.sign * (route.axis === 'y' ? dy : dx);
            const eff = effectiveDrag(raw);
            touch.eff = eff;

            const T = swipeThreshold(route.axis);
            room.onDragBold(route, eff, T);
            if (eff >= T && !touch.buzzed) {
                touch.buzzed = true;
                if (isAndroid && navigator.vibrate) navigator.vibrate(8);
            }

            const span = route.peekSpan || viewportSpan(route.axis);
            applyDragPosition(route, rubberBandOffset(eff, span));
        }, on({ passive: false }));

        document.addEventListener('touchend', () => {
            if (!touch) return;
            const { route, eff, samples } = touch;
            touch = null;
            if (!route) {
                settle();
                return;
            }
            suppressClickUntil = performance.now() + 400;
            const v = sampleVelocity(samples, route);
            if (eff >= swipeThreshold(route.axis) || (eff >= FLICK_MIN_DIST && v > FLICK_MIN_VEL)) {
                commitSwipe(route, eff, v);
            } else {
                settle();
            }
        }, on({ passive: true }));

        document.addEventListener('touchcancel', () => {
            if (!touch) return;
            touch = null;
            settle();
        }, on({ passive: true }));

        // ---- Wheel / Trackpad ----

        let wheelAcc = { x: 0, y: 0 };
        let wheelTimer = 0;
        let wheelDisarmed = false;
        let disarmTimer = 0;

        function disarmWheel(ms = DISARM_MAX_MS) {
            wheelDisarmed = true;
            clearTimeout(disarmTimer);
            disarmTimer = setTimeout(() => { wheelDisarmed = false; }, ms);
        }

        function wheelReset() {
            clearTimeout(wheelTimer);
            wheelAcc.x = 0;
            wheelAcc.y = 0;
        }

        addEventListener('wheel', (event) => {
            if (room.onWheelPrecheck && !room.onWheelPrecheck(disarmWheel, wheelReset)) return;
            if (event.ctrlKey) return;

            const scaleY = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
            const scaleX = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1;
            const dy = event.deltaY * scaleY;
            const dx = event.deltaX * scaleX;
            const axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
            const route = routeByAxis[axis];
            if (!route) return;

            // Positive `prog` means scrolling toward `route.target`.
            const prog = -route.sign * (axis === 'y' ? dy : dx);

            if (wheelDisarmed) {
                if (prog > 0) {
                    clearTimeout(disarmTimer);
                    disarmTimer = setTimeout(() => { wheelDisarmed = false; }, WHEEL_QUIET_MS);
                } else if (prog < 0) {
                    clearTimeout(disarmTimer);
                    wheelDisarmed = false;
                }
                return;
            }
            if (blocked()) return;
            if (prog <= 0) {
                wheelReset();
                return;
            }

            cancelHint();
            clearTimeout(wheelTimer);
            const otherAxis = axis === 'y' ? 'x' : 'y';
            wheelAcc[otherAxis] = 0;
            wheelAcc[axis] += prog;
            if (wheelAcc[axis] >= WHEEL_THRESHOLD) {
                navigateTo(route, false);
                return;
            }
            wheelTimer = setTimeout(wheelReset, WHEEL_DECAY_MS);
        }, on({ passive: true }));

        // ---- Keyboard ----

        addEventListener('keydown', (event) => {
            if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const axis = room.keys[event.key];
            if (!axis) return;
            if (isEditableTarget(event.target) || blocked()) return;
            const route = routeByAxis[axis];
            if (!route) return;
            event.preventDefault();
            navigateTo(route, false);
        }, on());

        // ---- Optional Once-Per-Session Wayfinding Hint (Home) ----

        let hintTimer = 0;
        let hintCleanupTimer = 0;

        function cancelHint() {
            if (!room.hintEl) return;
            clearTimeout(hintTimer);
            clearTimeout(hintCleanupTimer);
            hintTimer = 0;
            hintCleanupTimer = 0;
            room.hintEl.classList.remove('is-hinting');
        }

        if (room.hintEl && !session('hinted') && !reducedMotion.matches) {
            hintTimer = setTimeout(() => {
                if (locked || (sig && sig.aborted)) return;
                session('hinted', '1');
                room.hintEl.classList.add('is-hinting');
                hintCleanupTimer = setTimeout(() => room.hintEl.classList.remove('is-hinting'), 1150);
            }, 1800);
            addEventListener('touchstart', cancelHint, on({ passive: true }));
            addEventListener('pointerdown', cancelHint, on({ passive: true }));
            addEventListener('keydown', cancelHint, on());
        }

        // ---- Lifecycle, Resize, Scroll & BFCache ----

        function resetState() {
            room.onResetBold(routes);
            removePeeks();
            stack.classList.remove('is-settling', 'is-dragging');
            stack.style.transition = '';
            stack.style.transform = '';
            locked = false;
            touch = null;
            wheelReset();
        }

        room.syncTouchClasses();
        if (room.trackScroll) {
            addEventListener('scroll', room.syncTouchClasses, on({ passive: true }));
        }
        addEventListener('resize', () => {
            room.syncTouchClasses();
            if (!touch) routes.forEach(parkPeek);
        }, on());

        if (sig) {
            sig.addEventListener('abort', () => {
                cancelHint();
                removePeeks();
                clearTimeout(wheelTimer);
                clearTimeout(disarmTimer);
            }, { once: true });
        }

        const navEntry = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
        if (window.__spaNavKind === 'pop' || (navEntry && navEntry.type === 'back_forward')) {
            disarmWheel(DISARM_MAX_MS);
        }

        addEventListener('pageshow', (event) => {
            if (!event.persisted) return;
            resetState();
            cancelHint();
            disarmWheel(DISARM_MAX_MS);
            room.syncTouchClasses();
        }, on());
    }

    function initSpatialGesture() {
        const room = matchRoom();
        if (room) mountRoomController(room);
    }

    window.__initSpatialGesture = initSpatialGesture;
    initSpatialGesture();
})();
