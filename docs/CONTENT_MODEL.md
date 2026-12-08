# Content model

Project is the primary content entity. The [core migration](../supabase/migrations/20261204061600_core_content_and_access.sql) defines the portfolio entities.

| Table | Fields and relationships |
| --- | --- |
| `team_members` | One row per `auth.users.id`, with an `administrator` or `editor` role and an active flag. Deleting the Auth user cascades to the membership. A supported Auth invitation consumes an administrator-approved role reservation. Member deactivation changes access while preserving the Auth account. The final active administrator is protected by a database trigger. |
| `categories` | Editable event classification with a unique slug, English and French names, and display order. A project has one primary category when published. |
| `event_series` | Recurring event brand with a unique slug, bilingual title and description, status, and display order. An edition is a project linked to the series. Snowy Après shares this structure. |
| `projects` | Shared slug, bilingual titles and descriptions, optional bilingual BOUPROD involvement, one category, optional series, event date and optional end date, venue, location, attendance, featured flag, optional featured order, portfolio display order, status, and publication timestamp. |
| `media_assets` | A reusable image, hosted video, or external YouTube video. Hosted records use bucket and object path, with optional original filename, MIME type and size. YouTube records use the provider and video ID. Dimensions, duration for videos, bilingual alt text, and credits are optional. Each hosted object or YouTube ID identifies one record. Image rows can also identify one immutable thumbnail and its byte size. The stored-byte total counts both objects. |
| `project_media` | Links projects and media with a cover or gallery placement and display order. A project has at most one cover, which must be an image. The same asset can appear in both placements. Gallery saves assign consecutive `display_order` values, starting at zero. An asset can appear on multiple projects. |
| `organizations` | Reusable organization name, optional HTTP(S) website, optional bilingual descriptions, optional image logo, status, homepage flag, and homepage order. Names are unique ignoring capitalization and surrounding spaces. |
| `project_organizations` | One association per organization and project. The relationship can be client, sponsor, production partner, creative collaborator, or venue partner. Lower display order comes first, then organization ID. |
| `testimonials` | Client display name, optional localized subtitles, verbatim English and French quote fields, original language, placement, homepage flag, display order, status, permission confirmation, and timestamps. Optional project and organization references use restrictive foreign keys. |
| `inquiries` | Private client contact, inquiry type, message, language, optional event details, validated public context snapshots, status, an internal note, and timestamps. |
| `inquiry_notifications` | Private outbox with one row per inquiry, delivery state, attempt count, retry deadline, lease, and safe outcome details. |
| `capabilities` | Bilingual titles and descriptions, website placement, optional cover, display order, publication status, and timestamps. |
| `capability_projects` | Ordered portfolio project associations. Each capability and project pair appears once. |
| `dj_sets` | Shared title, artist name, unique YouTube ID, optional bilingual descriptions, date, location, genre, image thumbnail, and project link. The Music feature flag, display order, publication status, and timestamps follow the editorial workflow. |

Primary records have creation and update timestamps. Slugs use lowercase letters and digits separated by hyphens and are shared across languages. Preserve published slugs to avoid broken links until routing and redirects are agreed. Project involvement uses bilingual free text independent of the category. Dates, category, slug, media, and copy can be filled in over time on a draft. An end date requires an event date and cannot precede it. Attendance must be non-negative.

## Publication

Projects and series start as drafts and may be published or archived. Publishing requires non-blank English and French titles and descriptions. Projects also require a slug and category. The database sets `published_at` on each transition to published and keeps it when a project leaves publication. A published edition appears publicly only while its series is published. A standalone published project can appear without a series. Archiving a series hides its editions and their media links from public access without changing the editions' own status.

## Featured ordering

`is_featured` selects homepage candidates independently of publication status. `featured_order` is a zero-based position set by the Featured work manager. Newly featured projects without a position follow explicitly ordered entries, ordered by portfolio `display_order`, then slug and ID. Homepage edits leave portfolio order intact. Use anonymous RLS-backed project queries so hidden candidates are excluded before returning results.

Organization homepage order uses `featured_order` with unpositioned entries last, then name and ID. An organization’s homepage order is independent of its project-specific placement. Draft and archived organizations are private. Published organizations appear publicly when featured or when linked to a public project.

## Testimonials

A testimonial can be independent or link to a project, organization, or both. It is effectively public when published, permission is confirmed, and each linked record is publicly visible. Removing a link requires an explicit edit because that can make a testimonial visible. Project and organization deletion is blocked while a testimonial references either record. Deleting a draft or archived testimonial preserves both associated records.

Placement is `weddings`, `production`, or `general`, independent of project category and the homepage flag. All views use `display_order`, then ID. The public projection exposes `original_language` so a frontend can mark the other quote as translated. No private contact or consent record belongs in the quotes or display fields.

## DJ sets

Drafts may be incomplete. The editor defaults new sets to Boukine. Publication requires a nonblank title and artist name, plus a valid YouTube video ID. Descriptions, recording details, project reference, and thumbnail are optional. Public copy falls back to the available description when the requested language is blank.

Published sets are visible when independent or when their linked project is effectively public. The Music feature flag is independent of publication. Order both the full and featured Music selections by `display_order`, then ID. Deleting a draft or archived set preserves its project and thumbnail asset. Project and asset deletion are subject to restrictive set references.

## Capabilities

A draft can be empty and defaults to `production`. Publication requires nonblank titles and descriptions in both languages. `weddings` places a capability in Weddings. `both` includes the same record in Production and Weddings. Both sections use `display_order`, then ID. A stable UUID identifies the capability in public reads and can carry future inquiry context. The public frontend can choose how to present the content.

The optional cover references a BOUPROD library image. Related projects have a per-capability order. Staff can associate private projects. Public clients see the capability when it is published and each association only when its project is effectively public. Archive or return to draft to hide a capability while keeping its data. Deleting either parent removes only its junction rows. Deleting a capability preserves its cover and stored files.

## Inquiries

Production, Wedding, and General use the same storage model. Only the names, email, type, language, and message are required. Event dates use a date-only column. Staff can update status and a private internal note. Status is New initially and can be set to In progress, Closed, or Spam. Opening a record leaves the saved status in place.

Optional snapshots hold the validated ID and bilingual titles of the public project, originating capability, and selected capabilities. A project snapshot also stores the public slug. The server builds these snapshots at submission so history survives renames, unpublishing, and deletions. An administrator can permanently delete Closed or Spam records after confirmation. The notification row is deleted with the inquiry, while public content is independent. Submission receipts contain temporary opaque keyed fingerprints and expire independently.

## Deletion and media

Administrators can permanently delete draft or archived projects through the admin. Deleting a project removes its link rows and preserves reusable assets and stored objects. Foreign keys prevent deletion of a referenced asset, category, or series. Category and series deletion requires an active administrator. Staff can change project associations before deletion. Organization deletion is restricted while any project references it. Deleting an unused organization preserves the logo asset and its stored variants. Public media metadata becomes visible when a visible project references it or a public organization, DJ set, or capability references it as a logo, thumbnail, or cover. A private project that reuses the same asset stays private. The private media bucket uses the same visibility chain for signing and reads. Persist bucket and immutable object paths. Keep signed URLs in memory for delivery. Use filenames suitable for public metadata on assets linked to public projects. See [media storage and delivery](ARCHITECTURE.md#media-storage-and-delivery).

## Deferred

Additional homepage configuration, and large video handling remain open. Category seed records, localized routes, and the final video strategy remain open.
