# Frontend handoff for Matia

This is the initial handoff and will be updated as implementation progresses. **Data contracts are pending implementation.**

## Responsibilities

Matia owns the public frontend framework, navigation and layouts, visual design and typography, responsive behavior, motion and transitions, and Three.js or WebGL where appropriate. Pavel owns the backend, Supabase, authentication and permissions, media workflows, administration, inquiries, content population, documentation, and deployment and integration support.

## Integration boundaries

- The public frontend consumes a documented contract for published English and French content. Agree on identifiers, language selection and fallback, query and response shapes, and media URLs before depending on them.
- Home uses curated flagship projects. Portfolio uses the broader archive and ordering. The custom Snowy Après experience draws on shared series and edition data.
- Public media may include covers, ordered galleries, credits, and video embeds. Music primarily embeds Boukine's YouTube sets. Agree on media delivery and presentation requirements together.
- The public form supplies page-specific inquiry defaults and lets the visitor select a different type. Backend validation, storage, and email delivery belong to the inquiry system. Submission and feedback contracts are pending.
- Keep privileged credentials, drafts, private media, and inquiry records outside public access.

See [project scope](PROJECT_SCOPE.md) for creative direction and [content model](CONTENT_MODEL.md) for the conceptual relationships. Update this handoff with schema-backed examples, integration instructions, and verified access behavior as those become available.
