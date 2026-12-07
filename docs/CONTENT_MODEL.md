# Content model

Project is the primary content entity. The [core migration](../supabase/migrations/20261204061600_core_content_and_access.sql) defines six tables.

| Table | Fields and relationships |
| --- | --- |
| `team_members` | One row per `auth.users.id`, with an `administrator` or `editor` role and an active flag. Deleting the Auth user cascades to the membership. Signup creates no membership. |
| `categories` | Editable event classification with a unique slug, English and French names, and display order. A project has one primary category when published. |
| `event_series` | Recurring event brand with a unique slug, bilingual title and description, status, and display order. An edition is a project linked to the series. Snowy Après shares this structure. |
| `projects` | Shared slug, bilingual titles and descriptions, optional bilingual BOUPROD involvement, one category, optional series, event date and optional end date, venue, location, attendance, featured flag, optional featured order, portfolio display order, status, and publication timestamp. |
| `media_assets` | A reusable image, hosted video, or external YouTube video. Hosted records use bucket and object path, with optional original filename, MIME type and size. YouTube records use the provider and video ID. Dimensions, duration for videos, bilingual alt text, and credits are optional. Each hosted object or YouTube ID identifies one record. Image rows can also identify one immutable thumbnail and its byte size. The stored-byte total counts both objects. |
| `project_media` | Links projects and media with a cover or gallery placement and display order. A project has at most one cover, which must be an image. The same asset can appear in both placements. Gallery saves assign consecutive `display_order` values, starting at zero. An asset can appear on multiple projects. |

Primary records have creation and update timestamps. Slugs use lowercase letters and digits separated by hyphens and are shared across languages. Preserve published slugs to avoid broken links until routing and redirects are agreed. Project involvement uses bilingual free text independent of the category. Dates, category, slug, media, and copy can be filled in over time on a draft. An end date requires an event date and cannot precede it. Attendance must be non-negative.

## Publication

Projects and series start as drafts and may be published or archived. Publishing requires non-blank English and French titles and descriptions. Projects also require a slug and category. The database sets `published_at` on each transition to published and keeps it when a project leaves publication. A published edition appears publicly only while its series is published. A standalone published project can appear without a series. Archiving a series hides its editions and their media links from public access without changing the editions' own status.

## Featured ordering

`is_featured` selects homepage candidates independently of publication status. `featured_order` is a zero-based position set by the Featured work manager. Newly featured projects without a position follow explicitly ordered entries, ordered by portfolio `display_order`, then slug and ID. Homepage edits leave portfolio order intact. Use anonymous RLS-backed project queries so hidden candidates are excluded before returning results.

## Deletion and media

Administrators can permanently delete draft or archived projects through the admin. Deleting a project removes its link rows and preserves reusable assets and stored objects. Foreign keys prevent deletion of a referenced asset, category, or series. Category and series deletion requires an active administrator. Staff can change project associations before deletion. Public media metadata becomes visible when at least one visible project references it. A private project that reuses the same asset stays private. The private media bucket uses the same visibility chain for signing and reads. Persist bucket and immutable object paths. Keep signed URLs in memory for delivery. Use filenames suitable for public metadata on assets linked to public projects. See [media storage and delivery](ARCHITECTURE.md#media-storage-and-delivery).

## Deferred

Partners, sponsors, testimonials, services, DJ sets, inquiries, homepage configuration, media uploads, video handling, and administration interfaces will be addressed in later phases. Category seed records, localized routes, and the final video strategy remain open.
