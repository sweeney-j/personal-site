// Loads ASCII art into <pre data-ascii-src="..."> elements and scales each one so it
// exactly fills its parent box (used by post themes, e.g. escape-velocity).

(function () {
    const pres = Array.from(document.querySelectorAll('pre[data-ascii-src]'));

    function fit(pre) {
        const box = pre.parentElement.getBoundingClientRect();
        pre.style.transform = 'none';
        const sx = box.width / pre.scrollWidth;
        const sy = box.height / pre.scrollHeight;
        pre.style.transform = `scale(${sx}, ${sy})`;
    }

    function fitAll() {
        pres.forEach((pre) => pre.textContent && fit(pre));
    }

    Promise.all(pres.map((pre) =>
        fetch(pre.dataset.asciiSrc)
            .then((res) => res.text())
            .then((text) => { pre.textContent = text; })
    )).then(fitAll);

    window.addEventListener('resize', fitAll);
})();
