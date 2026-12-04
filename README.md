# jedsweeney.com

Code for my personal site, served by GitHub Pages straight from `main`.

**Write a post:** add `src/posts/<name>.md` (the file name becomes the URL, `/thoughts/<name>`). Start it with front-matter:

```
---
title: My post
description: One line shown in the list and in link previews.
date: 2026-01-31
---
```

Optional: `theme: <name>` adds a decoration from `src/themes/`, and `draft: true` builds the page (reachable by URL) but leaves it out of the list.

**Publish:** push to `main`. The *Build posts* Action (`.github/scripts/build-posts.js`) renders `thoughts/<name>.html` and the list in `thoughts/index.html` from `src/templates/`, and commits them. Don't edit the generated files.

**Preview locally:** `npm install --no-save marked@15 && node .github/scripts/build-posts.js`, then `python3 -m http.server 8000` and open http://localhost:8000. Locally, add `.html` to post URLs (`/thoughts/<name>.html`); GitHub Pages serves them without it.
