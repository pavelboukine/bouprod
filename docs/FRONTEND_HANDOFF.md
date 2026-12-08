# Frontend handoff for Matia

Matia owns the public frontend framework, navigation, layouts, visual design, typography, responsive behavior, and motion. Pavel owns Supabase, authentication and permissions, media workflows, administration, inquiries, content population, and integration support.

The standalone administration application uses React, Vite, and its own dependencies inside `admin/`. Matia retains ownership of the public frontend stack and continues to integrate through the framework-independent Supabase content contract.

## Core public read contract

Use the Supabase Data API at `SUPABASE_URL/rest/v1` with the environment's publishable key in the `apikey` header. The following read queries use public permissions. Frontend configuration can expose the project URL and publishable key. Supabase service-role or secret keys, invitation configuration credentials, email and scheduler tokens, and the Turnstile verification secret stay server-side. The Turnstile site key is public. The Team and Account workflows belong to the separate administration app.

- Use `projects` for the portfolio and filter `is_featured=eq.true` for Home. The portfolio sorts by `display_order`, then slug and ID. Home uses `featured_order` first with unpositioned items last, then the same portfolio tie-breakers. Draft and archived projects are hidden. Published editions also require a published `event_series`. A draft or archived series and its editions are hidden from public reads, including reads that query a project directly.
- Shared slugs identify projects, categories, and series. Render the matching `_en` or `_fr` copy. Published project and series titles and descriptions are available in both languages. Optional fields may be null.
- Embed `categories`, `event_series`, and `project_media` using foreign-key relationships. Gallery items have a display order and the cover uses `placement=cover`. `media_assets` returns metadata through a visible project association or an eligible public organization logo, DJ set thumbnail, or capability cover. Use the private Storage delivery contract below for hosted assets.
- Snowy Après can use its own layout with the same series and editions data. Localized routes, homepage configuration, and the public Music layout remain open.

### Example API paths

Run these queries with the anonymous publishable client. Replace example slugs with published content and paginate portfolios and edition lists. Request both localized fields or select the matching language fields for the current route.

```text
GET /rest/v1/projects?select=slug,title_en,title_fr,event_date,category:categories(slug,name_en,name_fr)&order=display_order.asc,slug.asc,id.asc&limit=12
GET /rest/v1/projects?select=slug,title_en,title_fr,event_date,cover:project_media(media_assets(storage_bucket,thumbnail_object_path,alt_text_en,alt_text_fr))&cover.placement=eq.cover&is_featured=eq.true&order=featured_order.asc.nullslast,display_order.asc,slug.asc,id.asc
GET /rest/v1/projects?category.slug=eq.live-events&select=slug,title_en,title_fr,event_date,category:categories!inner(slug,name_en,name_fr)&order=display_order.asc,slug.asc,id.asc&limit=12
GET /rest/v1/projects?slug=eq.example-project&select=slug,title_en,title_fr,description_en,description_fr,cover:project_media(media_assets(media_type,storage_bucket,object_path,thumbnail_object_path,provider,external_id,alt_text_en,alt_text_fr,credits)),gallery:project_media(display_order,media_assets(media_type,storage_bucket,object_path,thumbnail_object_path,provider,external_id,alt_text_en,alt_text_fr,credits))&cover.placement=eq.cover&gallery.placement=eq.gallery&gallery.order=display_order.asc,media_asset_id.asc
GET /rest/v1/categories?select=slug,name_en,name_fr,display_order&order=display_order.asc,slug.asc
GET /rest/v1/event_series?select=slug,title_en,title_fr,display_order&order=display_order.asc,slug.asc
GET /rest/v1/event_series?slug=eq.snowy-apres&select=slug,title_en,title_fr,description_en,description_fr,projects(slug,title_en,title_fr,event_date,end_date,display_order)&projects.order=event_date.desc.nullslast,slug.asc&projects.limit=12
GET /rest/v1/projects?event_series.slug=eq.snowy-apres&select=slug,title_en,title_fr,event_date,end_date,event_series!inner(slug)&order=event_date.desc.nullslast,slug.asc&limit=12&offset=12
```

The `cover` array contains zero or one association. Render the `gallery` array in returned order. The same asset can appear in both arrays. A detached asset remains available to the public when another published project still exposes it.

Categories are returned in editorial display order. For editions, the examples order by newest event date, then slug, with undated editions last. Use the final query with an offset for subsequent edition pages. An absent or hidden project or series returns an empty result. A visible series can have an empty `projects` array. Use [content model](CONTENT_MODEL.md) for field and relationship details and [project scope](PROJECT_SCOPE.md) for creative direction.

## Organizations and edition sponsors

Query with the same anonymous publishable client. An organization appears when it is published and either featured or linked to a publicly visible project. A relationship is visible only when both the project and organization are public. For Snowy Après or another recurring series, use the individual edition project slug and filter its associations to `sponsor`.

```text
GET /rest/v1/organizations?select=id,name,website_url,description_en,description_fr,logo:media_assets!organizations_logo_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path,alt_text_en,alt_text_fr)&is_featured=eq.true&status=eq.published&order=featured_order.asc.nullslast,name.asc,id.asc
GET /rest/v1/projects?slug=eq.example-project&select=slug,project_organizations(relationship,display_order,organizations(name,website_url,logo:media_assets!organizations_logo_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path)))&project_organizations.order=display_order.asc,organization_id.asc
GET /rest/v1/projects?slug=eq.example-edition&select=slug,project_organizations(relationship,display_order,organizations(name,website_url,logo:media_assets!organizations_logo_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path)))&project_organizations.relationship=eq.sponsor&project_organizations.order=display_order.asc,organization_id.asc
```

The featured list can be empty. A visible project can have an empty `project_organizations` array, while a hidden project or edition returns no project row. The relationship codes are `client`, `sponsor`, `production_partner`, `creative_collaborator`, and `venue_partner`. A missing logo is `null`. Sign the thumbnail path when available, with the full-size path as a fallback. Render logos with containment to preserve transparent padding and proportions. See the delivery rules below.

## Testimonials

Use the anonymous `public_testimonials` endpoint. It returns only effectively public rows. A testimonial with a private linked project, edition, or organization is omitted. An empty result is valid for each placement, the homepage, and any project. The same display order applies to all selections, with ID as a stable tie-breaker.

```text
GET /rest/v1/public_testimonials?placement=eq.weddings&select=id,display_name,subtitle_en,subtitle_fr,quote_en,quote_fr,original_language&order=display_order.asc,id.asc
GET /rest/v1/public_testimonials?placement=eq.production&select=id,display_name,subtitle_en,subtitle_fr,quote_en,quote_fr,original_language&order=display_order.asc,id.asc
GET /rest/v1/public_testimonials?placement=eq.general&select=id,display_name,subtitle_en,subtitle_fr,quote_en,quote_fr,original_language&order=display_order.asc,id.asc
GET /rest/v1/public_testimonials?is_featured=eq.true&select=id,display_name,subtitle_en,subtitle_fr,quote_en,quote_fr,original_language&order=display_order.asc,id.asc
GET /rest/v1/public_testimonials?project_id=eq.<project-id>&select=id,display_name,subtitle_en,subtitle_fr,quote_en,quote_fr,original_language&order=display_order.asc,id.asc
```

Include `id` when reading a public project, then substitute that ID in the last query. On an English page, render `quote_en` and optional `subtitle_en`. On a French page, use `quote_fr` and `subtitle_fr`. Compare the rendered language with `original_language`. When it differs, label the displayed quote as a translation. Preserve the stored line breaks and wording. Permission confirmation and administrative timestamps are unavailable in this projection.

## Music

Music presents BOUPROD’s artistic work and introduces Boukine as its founder and resident artist. Use the anonymous `dj_sets` feed. It returns only effectively public published sets. A set with a private linked project or hidden edition is omitted. The featured filter applies within Music. An empty array is valid. Paginate longer collections and sort by configured order, then ID.

```text
GET /rest/v1/dj_sets?select=id,title,artist_name,youtube_video_id,description_en,description_fr,recording_date,recording_location,genre,thumbnail:media_assets!dj_sets_thumbnail_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path,alt_text_en,alt_text_fr)&order=display_order.asc,id.asc
GET /rest/v1/dj_sets?is_featured=eq.true&select=id,title,artist_name,youtube_video_id,description_en,description_fr,thumbnail:media_assets!dj_sets_thumbnail_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path)&order=display_order.asc,id.asc
GET /rest/v1/dj_sets?project_id=eq.<project-id>&select=id,title,artist_name,youtube_video_id,description_en,description_fr&order=display_order.asc,id.asc
```

Include `id` when reading a public project to use the last query. Use `description_en` or `description_fr` for the selected language, with the other nonblank description as a fallback. If both are absent, omit the description. Titles and artist names are shared across languages.

Validate the ID against eleven ASCII letters, digits, underscores, or hyphens before constructing URLs. Use `https://www.youtube-nocookie.com/embed/VIDEO_ID?autoplay=0` after a visitor requests the player. Include a referrer for the embed and keep an external `https://www.youtube.com/watch?v=VIDEO_ID` fallback. A syntactically valid ID may point to a private, unavailable, deleted, or embedding-restricted video. [YouTube embed help](https://support.google.com/youtube/answer/171780?hl=en)

Use a signed custom thumbnail when supplied, preferring its thumbnail path over the full-size path. Otherwise use `https://i.ytimg.com/vi/VIDEO_ID/hqdefault.jpg` and show a neutral placeholder if it fails. Keep previews consistently 16:9 without altering the stored asset. Both custom image variants follow the same public visibility rules. [YouTube thumbnail format](https://developers.google.com/youtube/data/getting-started)

## Capabilities

Read from `capabilities` with the anonymous publishable client. Production includes `production` and `both`. Weddings includes `weddings` and `both`. The `both` filter alone shows only shared offerings. The same capability keeps its ID and order across both placements. Use the stable UUID if the frontend needs to retrieve one record. Route and presentation choices remain with Matia.

```text
GET /rest/v1/capabilities?placement=in.(production,both)&select=id,title_en,title_fr,description_en,description_fr,cover:media_assets!capabilities_cover_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path,alt_text_en,alt_text_fr)&order=display_order.asc,id.asc
GET /rest/v1/capabilities?placement=in.(weddings,both)&select=id,title_en,title_fr,description_en,description_fr,cover:media_assets!capabilities_cover_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path,alt_text_en,alt_text_fr)&order=display_order.asc,id.asc
GET /rest/v1/capabilities?placement=eq.both&select=id,title_en,title_fr,description_en,description_fr,cover:media_assets!capabilities_cover_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path,alt_text_en,alt_text_fr)&order=display_order.asc,id.asc
GET /rest/v1/capabilities?id=eq.<capability-id>&select=id,title_en,title_fr,description_en,description_fr,cover:media_assets!capabilities_cover_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path,alt_text_en,alt_text_fr),capability_projects(display_order,project:projects(id,slug,title_en,title_fr,event_date))&capability_projects.order=display_order.asc,project_id.asc
```

Choose the matching `_en` or `_fr` title and description. Both languages are available for published capabilities. An empty collection or absent individual record returns `[]`. A missing cover returns `null`. Sign cover paths with the media delivery procedure below, preferring the thumbnail for small displays. Use the full path for large views or when the thumbnail is absent.

The individual query returns related projects in their configured order. A published capability with no effectively public projects returns an empty `capability_projects` array. Private projects and editions hidden by their series are omitted along with their junction records. Read each visible project by its slug via the portfolio contract above to retrieve its media.

## Public media delivery

Select `storage_bucket`, `object_path`, and the optional `thumbnail_object_path` from visible `media_assets` for hosted files. Use the thumbnail for small previews and the main path for detail views. Both use the same authorization rules. Use the existing public Supabase client to call `storage.from(storage_bucket).createSignedUrl(object_path, 120)` when a source is needed. Storage checks visibility at signing time. Treat failures as unavailable media and request a fresh URL on expiry. Do not persist signed URLs or attach credentials to them. URLs already issued can remain usable until expiration after content becomes private. The 120-second duration used by the app is a client convention. Direct Storage clients may request a different duration.

The administration preview requires active staff membership and uses saved content. It is separate from these public reads.

External YouTube records supply an external ID for embedding. They require no signing. See [media storage and delivery](ARCHITECTURE.md#media-storage-and-delivery) for formats and policy details.

## Inquiry submissions

Use `POST {SUPABASE_URL}/functions/v1/submit-inquiry` with `Content-Type: application/json` and an `Idempotency-Key` UUID v4. The local base URL is `http://127.0.0.1:55321`. Visitors submit without signing in. Send only the publishable key in the `apikey` header if required by the configured gateway. Privileged keys belong exclusively in the Edge runtime.

Preselect `general` from Contact, `production` from Production, and `wedding` from Weddings. Preselect an originating service when appropriate. Visitors can change the inquiry type and service selections. Use the [capability feeds](#capabilities) for selectable services. Production accepts `production` or `both` placement, Wedding accepts `weddings` or `both`, and General can use all published capabilities. Reconcile selections when the type changes. The source describes where the visitor began and can stay fixed when the type changes.

| Field | Requirement and format |
| --- | --- |
| `first_name`, `last_name` | Required strings, up to 80 characters each. |
| `email` | Required mailbox, up to 254 characters. Use a standard email input. Internationalized domains are normalized. |
| `inquiry_type` | Required `production`, `wedding`, or `general`. |
| `message` | Required plain text, up to 5,000 characters. Line breaks are preserved. |
| `language` | Required `en` or `fr`. Default to the page language and allow the visitor to choose. |
| `phone`, `organization`, `event_type`, `venue`, `partner_name` | Optional strings, up to 40, 160, 120, 250, and 160 characters respectively. Phone accepts common international formatting and extensions. |
| `event_date` | Optional real calendar date in `YYYY-MM-DD` from 1900 to 2199. Send a date string directly from the form without converting timezones. |
| `attendance` | Optional JSON integer from 1 to 1,000,000. |
| `source` | Optional `contact`, `production`, `weddings`, `project`, or `capability`. |
| `project_id`, `capability_id` | Optional UUIDs from effectively public content. Include an originating capability independently of the editable services selection. |
| `selected_capability_ids` | Optional array of up to 12 unique capability UUIDs. The order of accepted selections is preserved. |
| `website` | Optional honeypot string, up to 200 characters. Keep it empty and hide it from the visual interface, tab order, and assistive technology. A filled honeypot receives the ordinary success response and is discarded. |
| `challenge_token` | Required in production, up to 2,048 characters. Supply a fresh Turnstile token for action `inquiry`. Omit for local testing. |

Omit unused optional fields. JSON `null`, unexpected keys, invalid types, and malformed UUIDs are rejected. The body limit is 32 KiB of UTF-8 JSON. Use current IDs from anonymous feeds. References that become private, disappear, or fall outside the selected placement are omitted from an otherwise valid inquiry. The public response never reports which references were retained. No titles, full referrer URLs, tracking data, or payment fields belong in the request.

### Example request bodies

Production with an optional project, originating capability, and selected service. Replace the example UUIDs with IDs from the public feeds.

```json
{"first_name":"Élodie","last_name":"Roy","email":"elodie@example.test","inquiry_type":"production","language":"fr","message":"J’aimerais discuter de l’éclairage de notre événement.","organization":"Équipe Démo","attendance":120,"source":"project","project_id":"10000000-0000-4000-8000-000000000001","capability_id":"10000000-0000-4000-8000-000000000002","selected_capability_ids":["10000000-0000-4000-8000-000000000002"],"website":""}
```

Wedding with a date and optional partner name.

```json
{"first_name":"Jamie","last_name":"Lee","email":"jamie@example.test","inquiry_type":"wedding","language":"en","message":"We’d like to discuss entertainment for our wedding.","event_date":"2028-09-16","partner_name":"Morgan","source":"weddings","website":""}
```

General inquiry without event details.

```json
{"first_name":"Sam","last_name":"Patel","email":"sam@example.test","inquiry_type":"general","language":"en","message":"Could we schedule a conversation about an upcoming event?","source":"contact","website":""}
```

### Responses and accessible form behavior

| Status | Response and treatment |
| --- | --- |
| 200 | `{"ok":true}`. Show the localized confirmation only after receiving this response. It confirms receipt independently of internal email. |
| 400 | `{"ok":false,"code":"invalid_fields","fields":{"email":"invalid"}}` for field errors. Codes in `fields` are `required`, `invalid`, or `unexpected`. Use `invalid_json` for malformed JSON and `challenge_required` for a missing or invalid production token. |
| 403 / 405 / 415 | `origin_not_allowed`, `method_not_allowed`, or `unsupported_media_type`. Check deployment configuration and request headers. |
| 408 / 413 | `request_timeout` or `payload_too_large`. Keep form values. Offer a retry after timeout and let the visitor shorten the payload after a size error. |
| 409 | `idempotency_conflict`. The request key already belongs to different content. Use a new key after the visitor intentionally changes the submission. |
| 429 | `rate_limited` with `Retry-After` in seconds. Keep the form and offer a retry after that interval. |
| 503 | `temporarily_unavailable`. Keep the form, honor `Retry-After` when present, and retry with the same key and payload. Treat other transport failures as an unconfirmed submission. |

Generate the request key once for a logical submission. Reuse that key and payload on double-clicks, timeouts, retries, and reconnects. Obtain a fresh challenge token after a challenge error without changing the submission key. A success replay protects the original submission for 48 hours. If the response is uncertain, retry unchanged content first to avoid submitting an edited copy alongside an already received inquiry.

Use visible labels, associate errors with their fields, and announce progress or confirmation in an accessible status region. Disable the submit button while a request is pending. Preserve fields in the form after errors and keep them out of analytics, client logs, URLs, and persistent browser storage. A general message should fit within the server limits without asking for a finalized date, venue, attendance, or budget. Hosted integration requires exact configured origins, verified Turnstile, and an approved production launch. See [inquiry production gates](ARCHITECTURE.md#inquiry-production-gates).

### Draft privacy notice for owner approval

**English** — BOUPROD uses the contact details and message you provide to respond to your inquiry. Please avoid sharing payment details or sensitive information unrelated to your request. Sending an inquiry does not subscribe you to marketing messages.

**Français** — BOUPROD utilise les coordonnées et le message que vous fournissez pour répondre à votre demande. Évitez de transmettre des renseignements de paiement ou des renseignements sensibles sans lien avec votre demande. L’envoi d’une demande ne vous abonne pas à des communications promotionnelles.
