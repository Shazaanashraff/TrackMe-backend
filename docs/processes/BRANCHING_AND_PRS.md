# Branching and pull requests — backend

How a change gets from a branch to `main`. `main` deploys to Render on every merge
([`RELEASING.md`](RELEASING.md)), so everything below exists to keep `main` deployable.

## Branches

| Kind | Name | Example |
|---|---|---|
| Work on a GitHub issue | `issue/<N>-<slug>` | `issue/142-avatar-read` |
| Feature or fix without an issue | `feat/<slug>`, `fix/<slug>` | `feat/custom-route-pickup-drop` |
| Docs only | `docs/<slug>` | `docs/restructure` |
| Agent session | the branch the session was given (`claude/<…>`) | `claude/project-thread-x2nlcr` |

Branch from an up-to-date `main` (`git checkout main && git pull`). Never commit straight to
`main`.

## One PR per change

- One PR = one issue, fix or feature. Do not mix an unrelated refactor or docs sweep into a fix.
- A contract change (response shape, status code, socket payload) names the consuming app's
  doc it updated; prefer additive changes — old mobile builds stay in the field.
- Keep the PR small enough to review in one sitting; split a large change into stacked PRs.

## PR title and description

- Title: plain English, what changes for the user or caller
  (`Return the saved profile picture from the old avatar endpoints`), optionally
  `<type>(<scope>): <summary>`.
- Body:
  - `Closes #<N>` when there is an issue (merging then closes it);
  - **What changed** and **why**, in a few bullets;
  - **Contract impact** (`none`, or which endpoint / event and which app docs were updated);
  - **Tests**: the commands you ran, boxes actually checked (see below);
  - **Migration** needed before or after deploy, if any.

## Checks that must pass

| Check | Where | Required |
|---|---|---|
| `npm test` (smoke) | GitHub Actions `CI` (`.github/workflows/ci.yml`), on every push and PR to `main` | **yes** — never merge red |
| `npm run test:integration` (jest: unit + integration) | locally, needs `MONGODB_TEST_URI` ([`../testing/README.md`](../testing/README.md)) | **yes** — CI does not run it, so the author does |
| The `node --test` file for the area touched (`tests/shuttle-assignment.integration.test.js`, `tests/googleShortName.test.js`) | locally | when that area changed |
| `node scripts/check-docs.mjs` (pre-push hook) | locally | read every warning; fix or explain it in the PR |
| Docs updated per [`DOCS_RULES.md`](DOCS_RULES.md), `docs/CHANGES.md` entry | in the PR | **yes** |

## Who merges

The PR's author — the person or the agent session that opened it — merges once every required
check above is green and they have re-read their own diff. No second reviewer is required.
Merge with **squash** and delete the branch:

```bash
gh pr merge <N> --squash --delete-branch
```

A scheduled or routine agent that cannot get the checks green leaves the PR open and says what
failed ([`WORKING_AN_ISSUE.md`](WORKING_AN_ISSUE.md)). After merging, watch the Render health check
go green; a contract change may need the matching app PRs merged in the same window.
