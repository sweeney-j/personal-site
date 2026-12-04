// Page-to-page "scroll" transitions (cross-document View Transitions).
//
// The site is treated as a vertical stack: home -> Thoughts -> a post. Going deeper
// slides the current page up and out while the next one rises from below, as if you
// scrolled down to it; going back slides the other way. A swipe up on home (see
// scripts/home-gesture.js) sets sessionStorage.nav = 'swipe' and gets a shorter,
// ease-out version. The animations themselves are in style/home.css. Browsers without
// View Transitions just navigate normally.
//
// It also signals when the page has settled, for post-theme animations ("the launch"):
// right away on a normal load, or once the transition has finished. It adds .is-launched
// to <html> (CSS animations key on it) and resolves window.evLaunched (used by
// scripts/ascii-fire.js). This has to run in <head> so it never misses pagereveal.

(function () {
    function depth(url) {
        const path = new URL(url, location.href).pathname;
        if (path === '/' || path === '/index.html') return 0;
        if (/^\/thoughts\/?(index\.html)?$/.test(path)) return 1;
        return 2;
    }

    let launch;
    window.evLaunched = new Promise((resolve) => {
        launch = () => {
            document.documentElement.classList.add('is-launched');
            resolve();
        };
    });
    if (!('onpagereveal' in window)) launch();

    window.addEventListener('pagereveal', (event) => {
        let swiped = false;
        try {
            swiped = sessionStorage.getItem('nav') === 'swipe';
            sessionStorage.removeItem('nav');
        } catch (e) { /* storage blocked: default transition */ }

        if (!event.viewTransition) {
            launch();
            return;
        }
        event.viewTransition.finished.then(launch, launch);
        if (swiped) event.viewTransition.types.add('swipe');
        const from = window.navigation && navigation.activation && navigation.activation.from;
        if (!from || !from.url) return;  // default direction ("up") applies
        if (depth(location.href) < depth(from.url)) {
            event.viewTransition.types.add('back');
        }
    });
})();
