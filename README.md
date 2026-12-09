# hugin

Local directory of OSINT tools: one search box, categories, filters and favorites over a single YAML file of links. Served as static files from a small nginx container.

Built as a lightweight signpost to the tools in use, easy to run on a home server or share as a container.

## Stack

HTML, CSS, vanilla JavaScript, nginx (unprivileged, Alpine), Docker Compose, Python 3 standard library for the bookmark import.

## Requirements

- Docker with Compose
- Free port 8080, or set `HUGIN_PORT`
- macOS with Safari for `make import`; any browser's bookmark export works with `--html`

## Setup

```
git clone <repo-url> hugin
cd hugin
make up
```

Open http://localhost:8080.

## Usage

```
make import       # add new bookmarks from the Safari folder "hugin" to data/tools.yaml
make import-dry   # show what import would add
make test         # JS and Python tests
make down
```

- Subfolders of the Safari folder map to categories by id or name, e.g. `hugin/Email`. Create them in Safari's bookmark editor (Option-Command-B). Bookmarks without a subfolder go to Unsorted.
- Safari writes bookmark changes to disk with a delay. If `make import` does not see a change, quit Safari with Command-Q first.
- Moving an imported bookmark into a category subfolder fills in its category on the next import, if it has none. An existing category is never changed.
- Imported tools get `review: true` and show a "new" badge until the line is removed.
- `data/` is mounted read-only into the container. Edit `data/tools.yaml` and reload the page; no rebuild.
- Changes under `public/` need `make up` to rebuild the image.
- Import from another browser: `python3 scripts/import_bookmarks.py --html bookmarks.html`.
- `http://localhost:8080/?q=<query>` opens straight on search results.

Keyboard: `/` search, arrow keys select, `Enter` open, `f` favorite, `Esc` new search (clears the box, category and favorites).

Favorites and language are stored in the browser's localStorage.

## Structure

```
data/       tools.yaml: categories and tools
public/     the site: html, css, js, icons
scripts/    bookmark import
tests/      parser, search and import tests
```

## Configuration

- `data/tools.yaml`: categories and tools; field reference at the top of the file
- `HUGIN_PORT`: host port, default 8080
- `nginx.conf`: headers, caching, MIME types

License: MIT
