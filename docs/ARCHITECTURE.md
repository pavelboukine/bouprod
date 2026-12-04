# Architecture

## Confirmed decisions

- Supabase is the selected backend platform for content data, authentication, database authorization, and Storage for suitable website assets.
- The backend will provide a documented content contract independent of Matia's public frontend framework. Use TypeScript where applicable.
- A lightweight custom administration system will manage content, media, access, and inquiry review.
- Enforce access through database and Storage policies. Public users can read only published content and public media. Drafts, private media, and inquiry records require authorized access. Keep privileged credentials server-side and validate untrusted input, including inquiry submissions.
- Store inquiries securely and notify BOUPROD by email. Visitors can change page-specific defaults.
- Collect and upload media incrementally. Keep large event media collections outside Git. Expected inputs include professional and iPhone photos, short clips, recap videos, logos, and YouTube DJ sets.

## Responsibilities

Pavel owns backend architecture, Supabase, authentication and authorization, media management, administration, inquiries, content population, technical documentation, and deployment and integration support. Matia owns the public frontend framework, visual design, layouts, typography, responsive behavior, animations, and creative implementation, including Three.js or WebGL where appropriate.

## Open decisions

- Matia will choose the public frontend stack. The admin framework and its deployment arrangement are also open.
- Define the public API or query interface, response shapes, localization and fallback behavior, routing identifiers, and media URL conventions.
- Define the schema, sign-in and team provisioning flows, role permissions, and database and Storage policies. Administrator and editor are proposed roles.
- Decide how to enforce inquiry validation and abuse controls, deliver email, and handle retention and notification failures.
- Decide video hosting, image and video optimization, and delivery strategy.
- Confirm the Vercel production branch, preview behavior, and environment configuration before launch work.

See the [conceptual content model](CONTENT_MODEL.md) and [frontend handoff](FRONTEND_HANDOFF.md).
