// Builds the "Thoughts" posts. Run by .github/workflows/build-posts.yml.
//
// For every markdown file in pages/thoughts/markdown-pages/ it:
//   1. reads the front-matter (title, description, date, and optionally theme / draft),
//   2. renders the body into pages/thoughts/html-pages/<name>.html using base-page.html,
// and then rewrites configuration/notes.json with all posts, newest first.
//
// Optional front-matter:
//   theme: <name>   inserts pages/thoughts/themes/<name>.html into the page (decorations)
//   draft: true     page is built (reachable by URL) but left out of the post list
//
// Everything is regenerated on each run, so edits and deletions are picked up too.

const fs = require('node:fs');
const path = require('node:path');
const { marked } = require('marked');

const root = path.join(__dirname, '..', '..');
const markdownDir = path.join(root, 'pages', 'thoughts', 'markdown-pages');
const htmlDir = path.join(root, 'pages', 'thoughts', 'html-pages');
const themesDir = path.join(root, 'pages', 'thoughts', 'themes');
const templatePath = path.join(htmlDir, 'base-page.html');
const jsonPath = path.join(root, 'configuration', 'notes.json');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
                'August', 'September', 'October', 'November', 'December'];

function formatDate(isoDate) {
    const [year, month, day] = isoDate.split('-').map(Number);
    return `${MONTHS[month - 1]} ${day}, ${year}`;
}

function loadTheme(theme, file) {
    if (!theme) return '';
    const themePath = path.join(themesDir, `${theme}.html`);
    if (!fs.existsSync(themePath)) {
        throw new Error(`${file}: theme "${theme}" not found (expected pages/thoughts/themes/${theme}.html)`);
    }
    return fs.readFileSync(themePath, 'utf8');
}

const REQUIRED_FIELDS = ['title', 'description', 'date'];

// Splits "---\nkey: value\n---\nbody" into { data, body }.
function parseFrontMatter(source, file) {
    const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!match) {
        throw new Error(`${file}: missing front-matter block (--- title/description/date ---)`);
    }
    const data = {};
    for (const line of match[1].split(/\r?\n/)) {
        if (!line.trim()) continue;
        const idx = line.indexOf(':');
        if (idx === -1) throw new Error(`${file}: invalid front-matter line "${line}"`);
        const key = line.slice(0, idx).trim();
        const value = line.slice(idx + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
        data[key] = value;
    }
    for (const field of REQUIRED_FIELDS) {
        if (!data[field]) throw new Error(`${file}: front-matter is missing "${field}"`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
        throw new Error(`${file}: date must be YYYY-MM-DD, got "${data.date}"`);
    }
    return { data, body: match[2] };
}

function escapeHtml(text) {
    return text.replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
}

function main() {
    const template = fs.readFileSync(templatePath, 'utf8');

    // Remove previously generated pages so deleted posts disappear.
    for (const file of fs.readdirSync(htmlDir)) {
        if (file.endsWith('.html') && file !== 'base-page.html') {
            fs.unlinkSync(path.join(htmlDir, file));
        }
    }

    const posts = fs.readdirSync(markdownDir)
        .filter((file) => file.endsWith('.md'))
        .map((file) => {
            const name = file.slice(0, -3);
            const source = fs.readFileSync(path.join(markdownDir, file), 'utf8');
            const { data, body } = parseFrontMatter(source, file);

            const page = template
                .replaceAll('__TITLE__', () => escapeHtml(data.title))
                .replace('__DESCRIPTION__', () => escapeHtml(data.description))
                .replace('__DATE__', () => formatDate(data.date))
                .replace('__THEME__', () => loadTheme(data.theme, file))
                .replace('__PLACEHOLDER__', () => marked.parse(body));
            fs.writeFileSync(path.join(htmlDir, `${name}.html`), page);

            if (data.draft === 'true') {
                console.log(`Draft (not listed): ${name}`);
                return null;
            }
            return { title: data.title, description: data.description, date: data.date, name };
        })
        .filter(Boolean)
        .sort((a, b) => b.date.localeCompare(a.date));

    fs.writeFileSync(jsonPath, JSON.stringify({ posts }, null, 2) + '\n');
    console.log(`Built ${posts.length} post(s).`);
}

main();
