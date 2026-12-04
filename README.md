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

## Local Supabase

Use the stable Supabase CLI and a running Docker-compatible runtime such as OrbStack. This checkout was initialized with CLI 3.5.0, installed via `brew install supabase/tap/supabase`. Check prerequisites with `supabase --version` and `docker version`.

The checked-in [Supabase configuration](supabase/config.jsonc) uses project ID `bouprod` and ports in the `55320–55329` range. Create the dedicated loopback-bound Docker network once, then start BOUPROD on it from the repository root.

```sh
docker network create -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 bouprod-local
supabase start --network-id bouprod-local
```

Use `supabase stop` from the repository root to shut down BOUPROD. The CLI may display local development credentials. Keep its output private. Check that BOUPROD's published Docker ports bind only to loopback before using the stack.

| Service | Local address |
| --- | --- |
| API gateway | `http://127.0.0.1:55321` |
| REST API | `http://127.0.0.1:55321/rest/v1/` |
| Auth | `http://127.0.0.1:55321/auth/v1/` |
| Storage | `http://127.0.0.1:55321/storage/v1/` |
| PostgreSQL | `127.0.0.1:55322` |
| Studio | `http://127.0.0.1:55323` |
| Email testing inbox | `http://127.0.0.1:55324` |
| Analytics | `http://127.0.0.1:55327` |

The shadow database uses port `55320` when needed. The optional SMTP/POP3 host ports `55325` and `55326`, edge inspector port `55328`, and disabled pooler port `55329` are unpublished during normal startup.

When an application needs Supabase access, use the names in [.env.example](.env.example) in an ignored local environment file or the target deployment's environment settings. Pair the URL with the publishable key from the same environment. The static placeholder page does not consume these variables.

For schema changes and policy tests, see [local migrations and tests](docs/ARCHITECTURE.md#local-migrations-and-tests).

## Project documentation

- [Project scope](docs/PROJECT_SCOPE.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Content model](docs/CONTENT_MODEL.md)
- [Roadmap](docs/ROADMAP.md)
- [Frontend handoff](docs/FRONTEND_HANDOFF.md)
- [Engineering instructions](AGENTS.md)
