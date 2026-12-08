# Roadmap

| Phase | Work |
| --- | --- |
| 0 · Repository discovery | Complete. Inspected the static page, assets, Git setup, and local tooling. |
| 1 · Project foundation | Complete. Established repository conventions, project documentation, and collaboration boundaries. |
| 2 · Supabase foundation | Complete. Initialized the local stack and verified service health, loopback bindings, and isolation from the existing stack. Documented environment and hosted-project boundaries. |
| 3 · Content schema and security | Complete. Implemented the six core tables, bilingual publication rules, and database access policies. Verified clean migration replay, role-based tests, and anonymous REST reads locally. Storage object policies remain part of Phase 5. |
| 4 · Administration authentication | Complete. Added the standalone admin app, email/password sign-in, active membership checks, role-gated routes, and a read-only dashboard. Verified local browser and database tests. |
| 5 · Project and media management | Complete. Staff can manage the portfolio, media, categories, event series, publication and homepage selection. |
| 5.1 · Project management foundation | Complete. Added the protected Projects list and grid with portfolio counts, filters, sorting, and server pagination. |
| 5.2 · Project creation and editing | Complete. Added draft creation and a bilingual editor with explicit saves, unsaved-change warnings, and publication readiness. Verified local browser and database tests. |
| 5.2.1 · Administration UX refinements | Complete. Simplified event dates and page URLs, and fixed grid widths for small and large result sets. Verified responsive layouts in Chrome. |
| 5.3 · Secure media storage infrastructure | Complete. Added the private bucket, visibility-aware reads, immutable uploads, and retryable metadata registration. Verified against the local Storage API. |
| 5.4 · Media Library and bulk uploads | Complete. Added the staff library, resilient upload queue, editable descriptive metadata, and local photo preparation. Verified real iPhone DNG and HEIC files, browser layouts, and local Storage policies. Broader HEIC browser support and hosted signed URL limits remain open. |
| 5.5 · Project galleries and cover images | Complete. Added direct project uploads, reusable asset selection, atomic cover and gallery saves, and lazy cover thumbnails. Verified local access, visibility, concurrent edits, recovery, and responsive layouts. |
| 5.6 · Categories and event series | Complete. Added bilingual category and series management, protected deletion, edition lists, and safe project association. Verified responsive layouts, role permissions, concurrent edits, and public visibility locally. |
| 5.7 · Publishing and featured projects | Complete. Added publication controls and visibility indicators, staff-only bilingual project previews, independent featured order, and administrator-only project deletion. Verified local anonymous REST and Storage behavior. |
| 6 · Additional content and inquiry management | Complete locally. Supporting content, inquiries, and the administration workspace are verified. Hosted infrastructure and public launch remain pending. |
| 6.1 · Clients, partners and sponsors | Complete. Added reusable organizations, image logos, per-project roles and independent homepage ordering. Verified local publication, role controls, anonymous relationships and logo delivery. |
| 6.2 · Testimonials | Complete. Added bilingual drafts, consent-gated publication, independent homepage selection, ordering, and optional project and organization links. Verified role controls and the anonymous public feed. |
| 6.3 · Music and DJ set management | Complete. Added validated YouTube links, on-demand video previews, optional Media Library thumbnails, Music curation, and publication. Verified local access, anonymous queries, and Storage visibility. |
| 6.4 · Services and production capabilities | Complete. Added bilingual placement, publication, shared covers, and ordered portfolio associations. Verified staff roles, anonymous feeds, private Storage, and responsive administration locally. |
| 6.5 · Context-aware inquiries | Complete locally. Verified bilingual submissions, public-context snapshots, abuse controls, private inbox, outbox recovery and Mailpit delivery. Hosted security, scheduling, mail and privacy approval are production gates. |
| 6.6 · Administration completion and review | Complete locally. Added Team, invitations, Account, and an operational overview. Verified membership safeguards, content and inquiry workflows, and anonymous contracts. See [production readiness](PRODUCTION_READINESS.md) for launch gates. |
| H.1 · Infrastructure audit and deployment planning | Complete. Audited the local stack, migration history, and hosted dependencies. Documented the proposed architecture, costs, security gates, recovery, and approval requirements in the [hosted deployment plan](HOSTED_DEPLOYMENT_PLAN.md). |
| H.2 · Isolated hosted rehearsal | Pending approval. Rehearse migration replay, Auth, Storage, inquiry delivery and retries, and synthetic backup and recovery in a separate hosted project. |
| H.3 · Production security and service configuration | Pending H.2 acceptance and approval. Verify signed media expiry, server-side upload validation, public inquiry controls and operational configuration in staging. |
| H.4 · Permanent hosted Supabase deployment | Pending H.3 acceptance and approval. Apply the approved migration and function release, bootstrap production Auth, and verify the permanent environment and backups. |
| H.5 · Hosted administration deployment and acceptance | Pending H.4 acceptance and approval. Deploy the standalone admin to the approved HTTPS origin and verify Auth, routing, and isolation. |
| 7 · Bare-bones public content integration | Exercise the content contract with representative bilingual content and verify public visibility rules. |
| 8 · Frontend handoff and collaboration | Deliver verified examples and integration guidance to Matia. Resolve contract gaps with the public frontend. |
| 9 · Testing and production launch | Test bilingual content, access boundaries, media, inquiries, and responsive behavior. Migrate production when ready. |
