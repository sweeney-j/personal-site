// Renders the post list on pages/notes.html from configuration/notes.json,
// grouped under "Season Year" headings. Posts are already sorted newest first.

const SEASONS = ['Winter', 'Winter', 'Spring', 'Spring', 'Spring', 'Summer',
                 'Summer', 'Summer', 'Fall', 'Fall', 'Fall', 'Winter'];

function el(tag, props = {}, children = []) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
}

fetch('/configuration/notes.json')
    .then((res) => res.json())
    .then(({ posts }) => {
        const list = document.getElementById('posts');
        let previousHeading = null;

        posts.forEach((post) => {
            const [year, month] = post.date.split('-');
            const heading = `${SEASONS[Number(month) - 1]} ${year}`;
            if (heading !== previousHeading) {
                list.append(el('h3', { className: 'season', textContent: heading }));
                previousHeading = heading;
            }
            list.append(el('div', { className: 'post' }, [
                el('a', { href: `/pages/thoughts/html-pages/${post.name}.html`, textContent: post.title }),
                el('p', { textContent: post.description }),
            ]));
        });
    });
