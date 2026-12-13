# Contributing

## Development workflow

1. Fork the repository and create a feature branch from `main`.
2. Follow the [README quickstart](README.md#quickstart): `npm ci`,
   `node scripts/create-env.mjs`, then the checks.
3. Read [docs/DEVELOPER_HANDOFF.md](docs/DEVELOPER_HANDOFF.md) for the server
   selection model, where credentials live, the session-scoped state, the
   postinstall patches and the CI jobs.
4. Install the companion backend with its
   [operator install guide](https://github.com/gurucold/supabase-warehouse-template/blob/main/docs/OPERATOR_INSTALL.md),
   then select its canonical HTTPS origin in the app. `npm run doctor` checks
   the backend read-only.
5. Run `npm run typecheck && npm run typecheck:tests && npm run lint && npm test && npm run test:setup`
   before opening a pull request. Stop Metro with Ctrl+C.

## Texts and languages

- Every on-screen text is in English and Gujarati. You may add English only; the maintainer adds the Gujarati before a release, and until then the app shows the English text.
- Do not machine-translate Gujarati. Leave it to the maintainer, who writes it from `[docs/GUJARATI_GLOSSARY.md](docs/GUJARATI_GLOSSARY.md)`. If you do add Gujarati, it is accepted and checked against the glossary before the release.
- Printed and PDF documents are English only.

## Code style

- TypeScript strict mode.
- UI follows [docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md), the app's only UI style guide; its review
  checklist (§18) applies to every UI change.
- New and changed code follows [docs/CODE_GUIDE.md](docs/CODE_GUIDE.md); its review checklist is at
  the end of the guide.
- ESLint and Prettier (`npm run lint:fix`, `npm run format`).
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/):
  `type(scope): description` with types `feat`, `fix`, `docs`, `style`,
  `refactor`, `test`, `chore`.

## Sign-off (Developer Certificate of Origin)

Every commit in a pull request must include a `Signed-off-by` line certifying
that you have the right to submit the work under the project's licence, as
defined by the [Developer Certificate of Origin (DCO) 1.1](https://developercertificate.org/).

- Add the sign-off automatically when committing with `git commit -s` (the
  `Signed-off-by: Name <email>` line must match the commit's author name and
  email).
- If you forgot to sign off existing commits on your branch, add the
  `Signed-off-by` line to all of them with `git rebase --signoff` (for
  example, `git rebase --signoff origin/main`), then force-push your branch.

## Pull request process

1. `npm run typecheck`, `npm run typecheck:tests` and `npm run lint` pass locally; CI runs them
   again, and fails if the lint warning count goes above the limit in `ci.yml`.
2. Update the README or docs if you change configuration or add features.
3. Every commit is signed off (DCO 1.1); CI's `dco` check fails on unsigned commits.
4. Request review from a maintainer. Commits are squashed on merge.
