# Architecture

## Confirmed decisions

- Supabase is the selected backend platform for content data, authentication, database authorization, and Storage for suitable website assets.
- The backend will provide a documented content contract independent of Matia's public frontend framework. Use TypeScript where applicable.
- A lightweight custom administration system will manage content, media, access, and inquiry review.
- Enforce access through database and Storage policies. Public users can read only published content and public media. Drafts, private media, and inquiry records require authorized access. Keep privileged credentials server-side and validate untrusted input, including inquiry submissions.
- Store inquiries securely and notify BOUPROD by email. Visitors can change page-specific defaults.
- Collect and upload media incrementally. Keep large event media collections outside Git. Expected inputs include professional and iPhone photos, short clips, recap videos, logos, and YouTube DJ sets.

## Local and hosted Supabase

BOUPROD has a dedicated hosted Supabase project. Local development uses isolated containers and requires no hosted login or link. See the [README](../README.md#local-supabase) for local setup and service addresses.

If hosted access is needed later, confirm the BOUPROD project reference in its Supabase dashboard, then run `supabase login` and `supabase link <BOUPROD_PROJECT_REF>` from this checkout. For CLI versions that take the reference as a flag, use `supabase link --project-ref <BOUPROD_PROJECT_REF>`. Linking records the remote target locally. Remote-targeting commands can affect the hosted project, and applying hosted migrations requires approval.

Use the environment's publishable key for client access under database and Storage policies. Keep privileged keys, database passwords, and CLI access tokens out of client code, Git, and shared logs.

## Local migrations and tests

Create versioned SQL with `supabase migration new <name>`. From the repository root, confirm the database container is `supabase_db_bouprod`, its host endpoint is `127.0.0.1:55322`, and the CLI reports the local stack. Run these commands without remote target options.

```sh
supabase migration up
supabase test db --network-id bouprod-local
supabase db lint --schema public,private --fail-on warning
```

To verify a clean replay, first confirm the target and that existing local content, Auth, Storage, and other development data are disposable. Then run `supabase db reset --no-seed --network-id bouprod-local` and repeat the tests and lint. This resets the local database. The pgTAP fixtures run inside a transaction and roll back. Hosted migrations require separate approval.

## Content authorization

Application content tables use row-level security. Supabase's authenticated database role applies both to ordinary signed-in users and to staff. The caller's active row in `team_members` determines staff permissions. Auth metadata grants no staff access.

| Access | Public or signed-in non-member | Editor | Administrator |
| --- | --- | --- | --- |
| Read categories and publicly visible content | Yes | Yes | Yes |
| Read draft and archived content and private media metadata | No | Yes | Yes |
| Create and edit core content, publish and archive | No | Yes | Yes |
| Add, reorder, and remove project-media links | No | Yes | Yes |
| Permanently delete core content | No | No | Yes, subject to references |
| List, invite, and change team access | No | No | Yes, subject to the final-administrator guard |

Inactive staff have ordinary signed-in permissions. The private schema is outside the Data API. Its membership helper resolves only the caller's active role and uses a fixed empty search path. Execution is granted to the authenticated role for policy evaluation, while the schema grants no client usage. Membership management and the first-admin bootstrap have separate privilege boundaries.

Category and series management uses the existing Data API grants and policies. Admin forms use the original `updated_at` on edits and deletes to detect concurrent changes. The series picker updates a project only when its original edit timestamp still matches and its series is still empty. The project editor handles explicit reassignment. Foreign keys enforce the restriction on deleting categories and series with associated projects.

Project publication and deletion use the original project edit timestamp. Publication sends only the status change and leaves the existing database trigger responsible for recording when a project most recently entered publication. The admin requires a project to be private before offering permanent deletion, and the delete request also filters out published projects. The existing database policy authorizes administrator deletes. Project media links cascade on project deletion, while assets and Storage objects remain.

Series publication verifies the saved version and the confirmed count of published editions in a single invoker transaction. Featured selection likewise compares the complete ordered snapshot before applying changes. Both functions use existing staff permissions and hold a short project-table write lock so concurrent project edits cannot invalidate the checks. Public reads and media delivery continue to use the existing RLS policies. The administration preview uses staff authorization and the shared signed media delivery helper. It displays saved content.

### Organizations and project relationships

Active administrators and editors manage organizations, homepage selection, and project associations. Organization deletion requires an active administrator and an absence of project references. The homepage and project association functions compare the saved selection with the editor’s snapshot in an invoker transaction. The homepage transaction briefly serializes organization writes. Project association writes lock the target project and existing association rows.

Public organization metadata requires a published organization and either homepage selection or a visible project association. The relationship policy checks project visibility through existing project RLS and organization publication through a private status-only function. Its fixed search path and boolean result keep the policy dependency acyclic. RLS authorizes the exact logo media row through a visible organization. Storage continues to use its existing bucket, operation, and object-path checks against visible media metadata. There is no new Storage grant.

### Testimonials

Staff edit the RLS-protected `testimonials` table. Publication requires both nonblank quotes, a nonblank approved display name, a selected original language, and a saved permission confirmation. The shared publication trigger records the time of the latest publication. The editor uses an edit timestamp for optimistic concurrency, and the order RPC compares the entire ordered snapshot before assigning positions in one transaction.

Public clients use `public_testimonials`, a projection that omits the confirmation and administrative timestamps. Its owner is the unprivileged `anon` role, so the view uses anonymous RLS for the testimonial and both optional references, even when the caller is signed in. The migration revokes schema creation privileges after the ownership transfer. Authenticated nonmembers and inactive accounts have no staff table rows. Project and organization references are restrictive foreign keys. Only administrators can delete a testimonial after it leaves publication.

### Music

The Music editor stores an optional unique YouTube ID until publish time, then requires it along with a title and artist name. The existing timestamp triggers and edit-version checks handle publication and concurrency. The invoker ordering function checks the full ordered snapshot and assigns positions atomically. A project link is optional and restrictive, so project deletion cannot turn a hidden set into independent public content.

The public set policy checks publication and existing project RLS. A custom thumbnail adds an exact media metadata reference from a publicly visible set. The Storage policy continues to authorize the primary or thumbnail path through that metadata, with other public references remaining valid. Draft or hidden sets have access only through staff authorization or another public media reference.

The admin validates the video URL against an explicit host and path allowlist, then stores only an 11-character video ID. It builds fixed HTTPS thumbnail, watch, and privacy-enhanced embed URLs. The embedded player is created after an explicit action, with autoplay disabled. Configured availability and embedding restrictions are decided by YouTube. [YouTube embed help](https://support.google.com/youtube/answer/171780?hl=en)

### Capabilities

RLS grants staff access to manage capabilities and their ordered project associations. Public reads are limited to published capabilities. Junction reads also require an effectively public project under existing project RLS. A published capability remains visible when all related projects are private. Active administrators can permanently delete a draft or archived capability. Junctions cascade when either parent is deleted, and the cover reference protects its Media Library record.

Capability edits and publication use the shared timestamps and optimistic edit-version check. The invoker ordering functions compare the saved ordered snapshots before applying changes atomically. A project association has a unique capability and project key. Cover uploads use the existing photo preparation and Media Library workflow. Publishing authorizes both cover variants through the existing private Storage policy.

## Inquiry submission and review

`submit-inquiry` is the public Edge Function. It accepts bounded JSON, validates all values, applies a honeypot and durable admission controls, and calls a service-only transaction. That transaction resolves optional references against publication and placement rules, then saves the inquiry, its notification, and its idempotency receipt together. Hidden, archived, wrong-placement, and missing references are omitted uniformly where applicable. The success response carries no database ID or client information.

Inquiries and delivery rows use RLS. Active administrators and editors can read inquiries and delivery summaries. Staff can update only status and note, with the original edit timestamp protecting normal admin edits. An administrator-only RPC checks current eligibility, the saved edit version, and active delivery leases before deletion. The outbox cascades on deletion. The privileged connection stays in the Edge runtime. Raw body, notes, addresses, tokens, and upstream responses stay out of application logs and analytics.

### Admission and retries

Required UUID v4 request keys protect network retries for 48 hours. An HMAC of normalized content detects a changed submission under the same key. A separate HMAC of the normalized email supports five accepted submissions per sender per rolling hour alongside a 100-per-hour project limit. An advisory lock serializes receipt, limit and insert checks. The limits live in the admission migration and can be tuned with a reviewed migration. Receipts are pruned on submission and on worker runs. They retain no email or raw IP. Keep the hash secret stable over the retry window and coordinate any rotation. The function ignores forwarding headers and applies no IP-based limit, so users sharing a network have independent sender quotas. The HTTP layer caps body size at 32 KiB, allows five seconds for reading, and bounds upstream requests.

Each accepted inquiry gets one pending delivery row. After committing, submission attempts to deliver the notification immediately. The worker can recover pending jobs and retry failures with delays of 2, 4, 8, and 16 minutes between automatic attempts. Automatic delivery stops after five attempts. Staff can retry saved failures after 30 seconds, with at most eight total attempts. The worker skips Spam records. A 90-second lease coordinates workers and lets abandoned attempts recover. Provider errors are stored as broad codes. **Sent** means the local capture or provider accepted the message.

The local transport posts plain text to the existing BOUPROD Mailpit container, uses `.test` sender and recipient addresses, and includes the protected inquiry URL. The hosted path is designed for Resend with a stable per-inquiry provider idempotency key. A timeout after provider acceptance can leave an ambiguous attempt. The provider’s time-limited idempotency reduces duplicates. A retry after that window or on the local transport can deliver another email. Email copies and backups can outlive a deleted inquiry. [Resend idempotency](https://resend.com/changelog/idempotency-keys)

### Inquiry production gates

- Obtain approval to migrate and deploy against the dedicated hosted BOUPROD project. Keep the endpoint disabled until the controls below have been verified in the target environment.
- Configure exact HTTPS frontend and admin origins in `INQUIRY_ALLOWED_ORIGINS`. Test browser preflight and rejected origins at the hosted gateway. The Edge Function independently checks the Origin header. Local Kong may emit its own wildcard header, so the HTTP status and server-side origin check determine whether the request is accepted.
- Before enabling `INQUIRY_MODE=production`, configure the approved Turnstile site key in the frontend and secret and expected hostnames in the server runtime. The function verifies token, hostname, and action `inquiry`. Confirm hosted gateway volume protection and monitoring for invalid or rotating-address traffic. Honeypot and post-validation sender limits alone are local development safeguards. [Turnstile validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- Approve the email provider, verify the BOUPROD sending domain, set the confirmed sender, recipient, HTTPS admin URL, and server-only API key, and verify delivery and Reply-To in a controlled hosted test. Local capture exercises the message and outbox without any outbound email. Production mode requires the hosted Edge runtime.
- Schedule a trusted minute-by-minute invocation of `POST /functions/v1/inquiry-notifications` with JSON `{}` and the server bearer `INQUIRY_WORKER_TOKEN`. Store the token in the scheduler's secret store. A run claims up to three due jobs and prunes expired receipts. Test scheduler execution, recovery, queue capacity, and failure monitoring before launch. The checked-in code supplies the worker. Hosted scheduling remains to be configured. [Scheduling Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions)
- Approve bilingual privacy wording, access to personal data, and retention for stored submissions, email copies, provider and platform logs, and backups. Verify that analytics and logging omit personal data. Manual deletion does not purge copies from these systems. Automatic destructive retention jobs require a separate approval.

## Media storage and delivery

BOUPROD uses the private `bouprod-media` bucket, created by the [Storage migration](../supabase/migrations/20261204074243_secure_media_storage.sql). The bucket limit is 24 MiB per object. It accepts JPEG, PNG, WebP, MP4, and WebM MIME types. The admin prepares supported photographs locally before upload. TIFF, non-iPhone RAW, and MOV remain outside the current ingest workflow. Direct SVG upload needs a sanitization and delivery design. YouTube records use a provider ID and have no Storage object.

Active staff can read the bucket and upload to generated `assets/<uuid>.<ext>` paths. Standard uploads and authenticated TUS are scoped to BOUPROD and maintain the same role checks. The bucket allowlist and size cap are enforced by Storage. The upload client also checks file headers as an early validation step. These checks do not decode or scan files. Upload access is limited to trusted staff, and stronger content validation is an open deployment decision. Signed uploads, overwrites, and client-side object deletion are unavailable. The database still restricts deletion of media records referenced by projects.

Public clients may read or sign a known object only when a visible media record references it as the original web rendition or its thumbnail. Metadata RLS inherits visibility through project links, published projects, and published event series for editions. A logo can also become visible through a published organization placed on the homepage or on a public project. An asset remains eligible while at least one public project uses it or a public organization, DJ set, or capability references it as a logo, thumbnail, or cover. Public callers cannot list the bucket. The client signs on demand for 120 seconds and coalesces concurrent requests within the same session. Previously issued signed URLs may continue to work until expiry after a project, series, organization, set, or capability is unpublished. The 120-second value is a client convention. Direct Storage callers supply their own expiry. A hosted deployment that requires an enforced ceiling needs a trusted signing endpoint and a policy that disables direct signing for public callers.

### Upload and recovery

The upload helper uses an immutable random object path and keeps the original filename in media metadata. It registers metadata only after uploading and verifying the size and MIME type of each stored variant. Only alternative text and credits can be updated by ordinary clients. The immutable variant path uses `assets/<uuid>.thumb.webp` or `assets/<uuid>.thumb.png`. Replacement should use a new object path. Existing links can then be migrated deliberately during future media management.

The queue keeps stable object paths, prepared variants, resumable state, and registration receipts in memory. Retry a failed transfer from its confirmed objects or resumable offset and retry a registration failure using the same receipt. A lost response can be reconciled by checking the intended immutable object. The queue and its retry state are lost on refresh or navigation. Completed assets remain in the library. An operator may remove an abandoned object only after checking both `object_path` and `thumbnail_object_path` for references and confirming no registration is pending. Compare bucket inventory with the metadata paths using a privileged session, then remove only positively identified orphan paths. Use the privileged Storage API or Dashboard for removal so it deletes the bytes as well as the Storage metadata. Keep credentials out of the browser and routine admin workflows.

Project uploads use that same queue. Each registered asset is associated with the saved project as a gallery item. Failed associations can be retried independently and retain their registered library asset. The authenticated `save_project_media` RPC uses invoker privileges, active membership, and existing RLS. It locks the project and compares the submitted cover and ordered gallery snapshot before applying the changes together. A stale save returns a conflict and the editor reloads the gallery. Cover replacement, reordering, and detachment change project associations only. Storage and asset data retain their existing rules.

Files over 6 MiB use authenticated TUS in 6 MiB chunks with progress from the transport. Smaller uploads show an indeterminate stage. Supabase expires abandoned TUS sessions. Video conversion and hosting, coordinated replacement and deletion, and origin isolation for hosted delivery remain open. Apply the bucket migration to hosted Supabase only with deployment approval and verify policies and limits against its Storage version.

### Local photo preparation

Source photos are limited to 100 MiB and decoded images to 64 megapixels. Jobs prepare one photo at a time while the queue handles up to three transfers. Browser-native JPEG, PNG and WebP decoding uses orientation and colour conversion before drawing into sRGB canvases. HEIC/HEIF uses native decoding where present, verified on macOS WebKit. Recent Safari is the current HEIC path. libheif-js was investigated as a fallback, but broader support requires validating its output colour and orientation and handling its LGPL distribution terms.

The Apple DNG path uses LibRaw-Wasm 1.6.0 after a full-resolution browser probe with real 12 and 48 MP ProRAW. It validates Apple iPhone DNG metadata, decodes image pixels with camera white balance and sRGB output, and checks full decoded dimensions before downsizing. It does not read the embedded JPEG as a substitute. It produces a web rendering, so tonal rendering can differ from Apple Photos. The 48 MP benchmark took about 5 seconds on the development Mac and added roughly 815 MiB to the aggregate Chrome process peak. Memory limits vary by device. A local macOS Core Image converter is the fallback architecture to evaluate if browser memory or RAW compatibility becomes insufficient. Third-party codec licenses and corresponding source are listed in [codec notices](../admin/public/licenses/NOTICE.txt).

The pipeline renders a maximum 3840-pixel longest edge and a maximum 640-pixel thumbnail without enlarging smaller originals. Outputs use WebP with a browser-local encoder fallback and PNG if WebP encoding is unavailable. Canvas re-encoding preserves transparency and omits source EXIF, including GPS. The 1–3 MB target is approximate. Source files are read-only and are never uploaded.

## Administration authentication

The independent React app uses Supabase email/password authentication and restores its session in the browser. Public signup is disabled in the local stack. An authenticated-only `admin_membership_role()` RPC returns the current caller’s active role or null through the private helper. Navigation, session changes, renewed focus, and a 30-second interval while visible trigger role checks. Failed checks close the workspace. Database RLS and privileged operations read the current role from the membership row on each request. Deactivation keeps the Auth account, and an existing token loses staff access without waiting for it to expire. Auth tokens may still be valid as ordinary signed-in sessions. Previously issued signed media URLs remain usable until their expiry.

**Team** is available only to active administrators. The browser sends invitations through the `team-invite` Edge Function. It verifies the current administrator, validates the email and selected role, and reserves a short-lived role approval. The function calls Supabase Auth’s supported invitation API. The Auth insert consumes the approval and creates the membership transactionally. Metadata and link parameters confer no authority. Duplicate and pre-existing Auth accounts are left alone. For an expired invite, use supported Auth recovery with the verified mailbox or contact the owner. Team has no account-deletion operation. [Supabase Auth invitations](https://supabase.com/docs/guides/auth/users#inviting-users)

Administrators can update only the role and active flag through the Data API. A database trigger serializes reductions to the set of active administrators and rejects removal of the last administrator with a confirmed email and a password. Pending invites do not satisfy that requirement. It covers role updates, deactivation, direct deletes and Auth foreign-key cascades. A guard-row write also forces concurrent repeatable-read transactions to serialize or fail. The administrator list exposes only the Auth identity fields needed to manage team membership.

**Account** uses Auth’s current-password enforcement for signed-in changes and requires passwords of at least 12 characters for new or changed credentials. Recovery and invitation emails point to fixed application endpoints. The temporary link session verifies its Auth token and active membership, and stays in memory separately from the ordinary administration session. Token hashes travel in URL fragments. The app clears the fragment and verifies the token only after an explicit action. [Supabase Auth password flows](https://supabase.com/docs/guides/auth/passwords)

Overview uses a staff-only invoker RPC for exact counts and an RLS-backed five-project query. It counts projects with effectively public visibility, including the series rule, and summarizes new inquiries and unsent notifications without exposing contact details.

### First local administrator

1. Confirm the CLI is running BOUPROD locally and that `docker port supabase_db_bouprod 5432/tcp` reports `127.0.0.1:55322`.
2. In [local Studio](http://127.0.0.1:55323), open **Authentication → Users** and create Pavel’s user using the privileged **Add user** action. Create a confirmed email/password account and use a unique password kept in a password manager. Copy the Auth user UUID from Studio.
3. Open a privileged session using `docker exec -it -u postgres supabase_db_bouprod psql -X -d postgres`. Run the following in that session, pasting the UUID at the prompt.

```sql
\prompt 'Verified local Auth UUID: ' local_user_id
begin;
insert into public.team_members (user_id, role, is_active)
select id, 'administrator', true
from auth.users
where id = :'local_user_id'::uuid and email_confirmed_at is not null
returning role, is_active;
```

4. If exactly one active administrator row is returned, run `commit;` and exit psql with `\q`. If anything differs, run `rollback;` and check the UUID and confirmation status. Verify access by signing into the local admin app. Keep credentials out of commands, logs, source, and seed data.
5. A local database reset can delete the Auth user and membership. Reprovision them afterward if needed.

The current local app uses its own origin. Hosted provisioning requires approval of the HTTPS admin origin, SPA rewrites, verified Auth SMTP, and exact `/auth/invite` and `/auth/recovery` redirects and templates. If a shared `/admin/` path is chosen, adapt and verify routing and Auth destinations before deploying. See [production readiness](PRODUCTION_READINESS.md).

## Responsibilities

Pavel owns backend architecture, Supabase, authentication and authorization, media management, administration, inquiries, content population, technical documentation, and deployment and integration support. Matia owns the public frontend framework, visual design, layouts, typography, responsive behavior, animations, and creative implementation, including Three.js or WebGL where appropriate.

## Open decisions

- Matia will choose the public frontend stack. The admin deployment arrangement remains open.
- Refine the public read contract with Matia, including locale selection, routing, and media delivery URLs.
- Approve and verify hosted Auth configuration for the implemented team, invitation, and account workflows.
- Verify the [inquiry production gates](#inquiry-production-gates), including hosted abuse protection, notification scheduling, email configuration, and retention approval.
- Decide video conversion and hosting, broader HEIC support, and delivery strategy.
- Confirm the Vercel production branch, preview behavior, and environment configuration before launch work.

See the [content model](CONTENT_MODEL.md) and [frontend handoff](FRONTEND_HANDOFF.md).
