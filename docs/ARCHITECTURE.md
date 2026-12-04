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

All six content tables use row-level security. Supabase's authenticated database role applies both to ordinary signed-in users and to staff. The caller's active row in `team_members` determines staff permissions. Auth metadata grants no staff access.

| Access | Public or signed-in non-member | Editor | Administrator |
| --- | --- | --- | --- |
| Read categories and publicly visible content | Yes | Yes | Yes |
| Read draft and archived content and private media metadata | No | Yes | Yes |
| Create and edit core content, publish and archive | No | Yes | Yes |
| Add, reorder, and remove project-media links | No | Yes | Yes |
| Permanently delete core content | No | No | Yes, subject to references |
| Read and manage memberships | No | No | Yes |

Inactive staff have ordinary signed-in permissions. The private schema is outside the Data API. Its membership helper resolves only the caller's active role and uses a fixed empty search path. Execution is granted to the authenticated role for policy evaluation, while the schema grants no client usage. Membership management and the first-admin bootstrap have separate privilege boundaries.

**First administrator, planned for Phase 4.** Once an authorized operator has provisioned the intended Auth account and independently verified its UUID, use a privileged database owner session on the explicitly confirmed environment. In a transaction, confirm the target account and insert an active membership with `insert into public.team_members (user_id, role, is_active) values ('<verified-auth-user-uuid>'::uuid, 'administrator', true);`. Verify the inserted row before committing and test access using the actual account afterward. Keep account identifiers and credentials out of Git. Hosted bootstrap requires separate authorization.

**Future Storage policies.** Phase 3 controls media metadata only. Use private buckets for drafts and protected assets, and verify object read access against a visible project association or authorized staff before issuing short-lived signed URLs. Authorize upload, replacement, and deletion separately, scope them to BOUPROD's approved buckets and paths, and validate files server-side. Test draft-only, shared, archived, and unlinked media along with objects already issued a signed URL, which may remain usable until expiry. Buckets and object policies belong to the media management phase.

## Responsibilities

Pavel owns backend architecture, Supabase, authentication and authorization, media management, administration, inquiries, content population, technical documentation, and deployment and integration support. Matia owns the public frontend framework, visual design, layouts, typography, responsive behavior, animations, and creative implementation, including Three.js or WebGL where appropriate.

## Open decisions

- Matia will choose the public frontend stack. The admin framework and its deployment arrangement are also open.
- Refine the public read contract with Matia, including locale selection, routing, and media delivery URLs.
- Design sign-in and the team provisioning interface. Add and test Storage policies during media management.
- Decide how to enforce inquiry validation and abuse controls, deliver email, and handle retention and notification failures.
- Decide video hosting, image and video optimization, and delivery strategy.
- Confirm the Vercel production branch, preview behavior, and environment configuration before launch work.

See the [content model](CONTENT_MODEL.md) and [frontend handoff](FRONTEND_HANDOFF.md).
