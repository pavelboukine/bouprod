# BOUPROD

BOUPROD is an independent audiovisual production and creative event company based in Ottawa–Gatineau and serving Ontario and Quebec. This repository contains the public site and documentation for its planned content and administration infrastructure.

## Current website

The live site is deployed through Vercel. The checkout contains an English “Under Construction” page in [index.html](index.html), with inline CSS and JavaScript. Branding, icons, and the social preview image are at the repository root. The page loads Inter from Google Fonts and has no package install or build step.

## Local preview

From the repository root, run the following command if Python 3 is available.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the local site](http://127.0.0.1:8000/) and press Ctrl+C in the terminal to stop the server. Any local static server can serve the repository root. Use HTTP so the page's root-relative favicon and DVD asset URLs resolve.

## Project documentation

- [Project scope](docs/PROJECT_SCOPE.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Conceptual content model](docs/CONTENT_MODEL.md)
- [Roadmap](docs/ROADMAP.md)
- [Frontend handoff](docs/FRONTEND_HANDOFF.md)
- [Engineering instructions](AGENTS.md)
