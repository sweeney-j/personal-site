// Page-to-page "scroll" transitions (cross-document View Transitions).
//
// The site is treated as a vertical stack: home -> Thoughts -> a post. Going deeper
// slides the current page up and out while the next one rises from below, as if you
// scrolled down to it; going back slides the other way. The animations themselves are
// in style/home.css. Browsers without View Transitions just navigate normally.

(function () {
    function depth(url) {
        const path = new URL(url, location.href).pathname;
        if (path === '/' || path === '/index.html') return 0;
        if (path === '/pages/notes.html') return 1;
        return 2;
    }

    window.addEventListener('pagereveal', (event) => {
        if (!event.viewTransition) return;
        const from = window.navigation && navigation.activation && navigation.activation.from;
        if (!from || !from.url) return;  // default direction ("up") applies
        if (depth(location.href) < depth(from.url)) {
            event.viewTransition.types.add('back');
        }
    });
})();
