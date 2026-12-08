# BOUPROD

BOUPROD is an independent audiovisual production and creative event company based in Ottawa–Gatineau and serving Ontario and Quebec. This repository contains the public placeholder, the local administration app, and the Supabase content and inquiry infrastructure.

Boukine is the DJ, founder, and resident artist of BOUPROD.

## Current website

The live site is deployed through Vercel. The checkout contains an English “Under Construction” page in [index.html](index.html), with inline CSS and JavaScript. Branding, icons, and the social preview image are at the repository root. The page loads Inter from Google Fonts and has no package install or build step.

## Local preview

From the repository root, run the following command if Python 3 is available.

```sh
preview_dir=$(mktemp -d)
cp index.html apple-touch-icon.png dvd.png favicon-32-dark.png favicon-32-light.png favicon.svg logo.png og-image.png "$preview_dir"
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$preview_dir"
```

Open [the local site](http://127.0.0.1:8000/) and press Ctrl+C in the terminal to stop the server. Serve the copied public files over HTTP so root-relative assets resolve. The preview directory keeps private local configuration outside the document root.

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

## Administration app

The standalone app in `admin/` uses React, Vite, TypeScript, Tailwind CSS, shadcn/ui (Radix), Lucide, React Router, and Supabase JS. It uses npm with a committed lockfile and runs on its own loopback port.

Start local BOUPROD Supabase first. From `admin/`, run `npm ci`, then copy `.env.example` to `.env.local`. Set `VITE_SUPABASE_URL` to `http://127.0.0.1:55321` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the local publishable key. The legacy local anon key is also supported. Run `supabase status` from the repository root in a private terminal to find the client-safe key. Keep privileged keys out of Vite variables.

Run `npm run dev` from `admin/` and open [the local admin app](http://127.0.0.1:5174/). Press Ctrl+C to stop Vite. See [local administrator provisioning](docs/ARCHITECTURE.md#first-local-administrator) before first sign-in.

### Restart the local admin after reboot

On macOS, run `open -a OrbStack` and wait until `docker info` succeeds. Then run these commands from the BOUPROD repository root. Create the dedicated network using the one-time setup above if it is missing.

```sh
supabase start --network-id bouprod-local
npm --prefix admin run dev
```

Open the [local admin app](http://127.0.0.1:5174/) once Vite reports that it is ready. The ignored environment file and local administrator account are reused after a reboot.

From `admin/`, run `npm run typecheck`, `npm run lint`, and `npm run build`. `npm test` runs the integration suite with desktop Chrome installed and the local Supabase stack running. The suite starts Vite on port 5174 and uses temporary local accounts and content that it removes after testing. Stop any manually started Vite process before running it, or run `BOUPROD_REUSE_ADMIN_SERVER=1 npm test` to reuse the BOUPROD Vite server on port 5174. Run the suites sequentially so their fixtures stay separate. Run [database tests and lint](docs/ARCHITECTURE.md#local-migrations-and-tests) from the repository root.

Regenerate the checked-in types after applying schema changes locally. Run this from the repository root.

```sh
supabase gen types typescript --schema public | sed -e 's/[[:blank:]]*$//' -e '1{/^$/d;}' > admin/src/lib/database.types.ts
```

### Overview, Team and Account

**Overview** shows effectively public projects, drafts, Media Library assets, new inquiries, and delivery items that need attention. It links to draft creation, uploads, Inquiries, and Featured work. Published editions in a hidden series are excluded from the public count.

Administrators open **Team** to send an invitation, change a membership role, deactivate access, or reactivate it. Invitations default to Editor. A duplicate or pre-existing Auth account keeps its current access. Deactivation keeps the Auth account and the database prevents a concurrent change from removing the final active administrator.

Open **Account** from the account menu to review your email and role, change your password, or sign out. If you cannot sign in, use **Forgot your password?**. Invitation and recovery links open a verification step followed by password setup. For local testing, only send invitations to synthetic `.test` addresses, and open the link from [Mailpit](http://127.0.0.1:55324). Serve the functions using the instructions below. Use the same local admin origin, `http://127.0.0.1:5174`, to request and open links.

Run `BOUPROD_REUSE_ADMIN_SERVER=1 npm --prefix admin test -- team.spec.ts` for the Auth workflows and `bash supabase/tests/team-concurrency.sh` for the administrator protection tests in a disposable database.

### Inquiries

Active staff can open the [inquiry inbox](http://127.0.0.1:5174/inquiries), search submissions, change their saved status and internal note, and reply from their email application. Opening a record leaves its status as-is. Staff can retry a failed notification after its cooldown. Administrators can permanently delete closed or spam inquiries after confirmation. Use synthetic details when testing locally.

For a first run, copy [the function environment example](supabase/functions/.env.example) to `supabase/functions/.env`. Set `INQUIRY_HASH_SECRET` and `INQUIRY_WORKER_TOKEN` to separate values from `openssl rand -hex 32`. Keep both in the ignored server environment file. Leave the synthetic `.test` mailboxes in place for local capture.

With the local stack running, run these commands from the repository root. Leave the functions command running in its own terminal.

```sh
supabase migration up
supabase functions serve --network-id bouprod-local --env-file supabase/functions/.env
```

The submission URL is `http://127.0.0.1:55321/functions/v1/submit-inquiry`. Check local notifications in [Mailpit](http://127.0.0.1:55324). The inquiry suite uses real Edge Functions and Mailpit. Run it with `BOUPROD_REUSE_ADMIN_SERVER=1 npm --prefix admin test -- inquiries.spec.ts` while Vite and the functions are serving. The full browser suite uses the same local services. Set `BOUPROD_VERIFY_MAIL_OUTAGE=1` for the optional outage check. It briefly pauses only the BOUPROD Mailpit container and restores it after confirming the inquiry was saved. See the [frontend submission contract](docs/FRONTEND_HANDOFF.md#inquiry-submissions) and [production gates](docs/ARCHITECTURE.md#inquiry-production-gates).

### Projects module

The admin [Projects page](http://127.0.0.1:5174/projects) is available to active administrators and editors. Portfolio totals cover all projects visible to the signed-in user. The list searches English and French titles and venue names and filters by publication status, category, series, and featured status. List and grid share the same 12-record server pages. Date sorts put undated projects last, and title sort uses English then French fields. The grid loads cover thumbnails as cards enter view and uses a placeholder when a thumbnail is unavailable.

Select **New project** and then **Create draft** to save a draft, even when its fields are incomplete. Open a project from the list, grid, or overview to edit it. Switch between English and French in **Bilingual content** and use **Save changes** to save both languages together. The editor defaults to a single event date. Enable **Multi-day event** to set a separate end date. On save, a draft with no page URL uses its English title, with a numeric suffix if needed. Use **Advanced settings → Page URL** for a custom draft address. Saving a published project preserves its URL. Public visibility also depends on the status of its event series, if it has one. If someone else saved the project first, the editor keeps your inputs and asks you to reopen the project before trying again.

Save changes before using the publication controls. The checklist requires a saved page URL, primary category, and complete English and French titles and descriptions. A cover and gallery are recommended. Publish, return to draft, archive, or republish without changing the saved URL or media links. **Preview saved project** opens a staff-only bilingual preview. An administrator can permanently delete a draft or archived project after confirmation. Its project links are removed and the library assets are kept.

Use **Featured work** on the Projects page to add, remove and reorder homepage selections. The project editor also lets you include or remove the current project. Staff can prepare featured selections while drafts are private. Only publicly visible published projects appear in the public selection.

Create or open a saved project and use **Project media** to upload multiple files or attach existing assets from the searchable Media Library picker. Uploads are registered in the library first and then added to the gallery. If attachment fails, use **Retry attachment**. After leaving the page, find the registered asset in the picker.

Choose a cover from the library or set a gallery image as the cover. Drag gallery tiles or use the earlier and later buttons to reorder them. **Clear cover** and **Remove from project** preserve the library asset. Media changes save immediately. Their public visibility follows the project and event series. Project details still use **Save changes**.

Run `npm test -- --grep 'Projects|Project editor|Project media'` from `admin/` for the listing and editor checks against local Supabase.

### Categories and event series

Use **Categories** to add English and French names and choose a display order. Lower numbers appear first. A new category gets a page URL from its name, while renaming keeps the saved URL. The list shows how many projects use each category.

Use **Event series** to search both languages, filter by status, and open or create a series. New series start as drafts and can be incomplete. Edit the two languages under **Bilingual content** and use **Save changes**. Open **Advanced settings** to see the page URL. Draft series can change it. Publish a series after both titles and descriptions are saved. Before staff confirm a visibility change, the editor shows the number of published editions affected. Their own statuses and media associations are kept.

A saved series lists its editions newest first by event date. **New project** opens the project editor with the series selected. **Associate existing project** adds a standalone project. To move an existing edition, open its project editor, choose the new series, and confirm the change before saving. A published project linked to a draft or archived series stays hidden from the public.

Only active administrators can delete an unused category or series, after confirmation. If projects still reference it, change those associations in the project editor first. The database blocks deletion while any reference remains.

### Partners & Clients

Create one organization for each client, partner, sponsor, venue, or collaborator in **Partners & Clients**. Add an optional HTTP or HTTPS website and English and French descriptions. Choose a logo from the Media Library or upload one in the editor. Review the logo on light and dark backgrounds, then save the organization to apply the change. Replacement and clearing keep the original asset in the library.

On a saved project, expand **Partners & Sponsors** to select an organization, choose its relationship, and adjust its order. Associations save immediately. Manage an edition’s sponsors from that edition’s project. Remove a project association to detach the organization from that project. Administrators can delete an unused organization after confirmation.

Use **Homepage organizations** to add, remove, and order the homepage selection. Staff can prepare the list using draft organizations. A published organization becomes visible when featured or when a publicly visible project links to it. Archived and draft organizations stay private.

### Testimonials

Use **Testimonials** to create a draft from genuine client feedback. Save the approved display name, enter the original quote verbatim, and add the translation in the other language. Select the original language so the public frontend can identify the translation. Subtitles and project or organization links are optional. Keep private contact details and consent records outside the testimonial.

Choose Weddings, Production, or General for the website placement. **Include on the homepage** is independent of placement. **Arrange testimonials** sets the order used by all placements and the homepage. Save both quotes, the display name, the original language, and the permission confirmation before using **Publish testimonial**. If permission is withdrawn, return the testimonial to draft or archive it before clearing the confirmation.

A linked testimonial stays private whenever its project or organization is private. Administrators can delete a draft or archived testimonial without affecting either linked record. To delete a linked project or organization, use **View linked testimonials** and explicitly change or clear the associations first.

### Music

Open **Music** and select **New DJ set**. Paste a YouTube watch, mobile, embed, or `youtu.be` link, enter a title, and confirm the artist name. Supported HTTP links are normalized to HTTPS. New drafts default to Boukine. Use **Load video preview** to open the player, or **Watch on YouTube** if playback is unavailable. Save before changing publication status. A title, artist name, and valid video link are required to publish.

Use **Optional set details** to add recording information, genre, descriptions, or a related project. The public site can use the description from the other language when the selected language is blank. A set linked to a private project stays private. Use **Custom thumbnail** to select or upload an image with the existing Media Library workflow. Clearing it restores the YouTube thumbnail and preserves the library asset.

**Feature in Music** selects sets for prominent placement within Music. **Arrange DJ sets** sets the display order for both the full list and the featured selection. Administrators can delete a draft or archived set without affecting its project or thumbnail. Clear the set’s association explicitly if it blocks project deletion.

### Capabilities

Open **Capabilities** to create a draft and add English and French titles and descriptions. Choose **Production**, **Weddings**, or **Both**. Save all four text fields before publishing. **Arrange capabilities** sets the shared display order across both sections.

Use **Cover image** to select or upload a photo through the Media Library. Save to apply a selected or cleared cover. Changing a cover preserves the library asset and its files. After creating the draft, use **Select projects** to attach and order portfolio examples. Associations save immediately. Visitors see only effectively public projects. Archiving keeps all copy, images, and associations. Administrators can permanently delete a draft or archived capability while preserving its projects and media.

### Media library

Open the [Media library](http://127.0.0.1:5174/media) to drop or choose multiple files, browse assets, preview photos and clips, or edit English and French alternative text and credits. Photos are prepared in the browser before upload. JPEG, PNG, WebP and Apple iPhone DNG are supported on the tested desktop browser path. HEIC/HEIF requires a browser with native decoding, such as recent Safari. Source photos can be up to 100 MiB. Stored variants and direct MP4/WebM clips are limited to 24 MiB each. Leave the page open during transfers and use the individual retry actions for interrupted jobs. Completed assets survive refresh, while the in-progress queue does not.

Apply pending local migrations with `supabase migration up` from the repository root to provision the private media bucket. Run `npm test -- media-storage.spec.ts` from `admin/` for local Storage API integration checks. The helper and bucket workflows are documented under [media storage and delivery](docs/ARCHITECTURE.md#media-storage-and-delivery).

## Project documentation

- [Project scope](docs/PROJECT_SCOPE.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Content model](docs/CONTENT_MODEL.md)
- [Roadmap](docs/ROADMAP.md)
- [Production readiness](docs/PRODUCTION_READINESS.md)
- [Frontend handoff](docs/FRONTEND_HANDOFF.md)
- [Engineering instructions](AGENTS.md)
