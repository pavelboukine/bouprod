# BOUPROD engineering instructions

- Inspect the checkout, relevant code, and applicable project docs before editing. Check the branch and account for existing worktree changes.
- Make incremental changes within the requested scope. Preserve existing behavior and branding unless the task calls for a change.
- Use BOUPROD for the independent audiovisual production and creative event company. Use Boukine for the DJ, artist, and founder of BOUPROD.
- Pavel owns backend, administration, content operations, and deployment support. Matia owns the public frontend stack and creative implementation. Coordinate changes to their shared content contract.
- Keep backend logic independent of the public frontend. Use TypeScript where applicable and favor simple implementations.
- Keep privileged credentials server-side and local environment files out of Git. Validate untrusted inputs. Enforce access through database and Storage policies. Restrict public access to published, public content.
- Treat inquiries and internal notes as private business data. Keep real client details out of logs, analytics, fixtures, screenshots, and Git. Test notifications with synthetic `.test` addresses and local capture.
- Record architectural decisions and label proposals in the relevant docs. Verify changes through normal entry points where available, run `git diff --check`, and report assumptions, blockers, and testing limits.

## Administration UX

- Preserve the established admin design. Keep routine workflows straightforward and ask only for relevant input.
- Use sensible defaults for common operations. Keep technical details out of the main workflow and reveal uncommon options when needed.
- Verify responsive layouts with one, several, and many records. Automated checks complement manual usability reviews.
- Apply these principles across all workspace modules, Team, and Account. Test invitations and password changes with synthetic accounts, and keep Auth tokens out of screenshots, logs, and Git.
- Automatically prepare supported photos before upload. Preserve the source, normalize orientation and colour, strip sensitive metadata, and store only web variants. Verify codecs with representative real files and check large-file memory use and responsiveness.

## Git workflow

- Codex handles routine Git operations on `development`. Preserve other developers' changes and resolve branch divergence without overwriting their work.
- Finish the Phase 1 review and commit before starting Phase 2. From Phase 2 onward, review each completed phase, run applicable checks, and stage only files relevant to that phase. Inspect the staged diff for secrets, environment credentials, and unrelated changes before creating a descriptive Conventional Commit.
- Push verified phase commits to `origin/development` from Phase 2 onward. Never force-push or push directly to `main`. Obtain approval before merging into `main` or applying hosted database migrations.
- Report commit hashes, push status, verification results, blockers, and remaining manual actions.

See [project scope](docs/PROJECT_SCOPE.md), [architecture](docs/ARCHITECTURE.md), [content model](docs/CONTENT_MODEL.md), [roadmap](docs/ROADMAP.md), and [frontend handoff](docs/FRONTEND_HANDOFF.md).
