// Loads ASCII art into <pre data-ascii-src="..."> elements and scales each one so it
// exactly fills its parent box (used by post themes, e.g. escape-velocity).
// Also exposes window.fitAscii(pre) for scripts that generate ASCII themselves.

(function () {
    function fit(pre) {
        const box = pre.parentElement;
        pre.style.transform = 'none';
        const sx = box.clientWidth / pre.scrollWidth;
        const sy = box.clientHeight / pre.scrollHeight;
        pre.style.transform = `scale(${sx}, ${sy})`;
    }

    function fitAll() {
        document.querySelectorAll('.ev-scene pre').forEach((pre) => pre.textContent && fit(pre));
    }

    window.fitAscii = fit;

    const sig = window.pageSignal;
    const pres = Array.from(document.querySelectorAll('pre[data-ascii-src]'));
    Promise.all(pres.map((pre) =>
        fetch(pre.dataset.asciiSrc)
            .then((res) => res.text())
            .then((text) => { pre.textContent = text; })
    )).then(() => {
        if (sig && sig.aborted) return;
        fitAll();
        // Scene animations wait for this, so they never start on unscaled text.
        document.documentElement.classList.add('is-ready');
    });

    window.addEventListener('resize', fitAll, sig ? { signal: sig } : undefined);
})();
