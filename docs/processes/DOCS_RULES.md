# Docs rules — which doc to update for which change

**Every change updates its docs in the same PR.** This page says which ones. Tests have their own
triggers in [`../testing/README.md`](../testing/README.md#when-a-change-needs-a-test-update).

## The five rules

1. **Module doc** — update the [`../modules/`](../modules/) doc of every module the change touches
   (API surface, key files, data model, rules, tests). A new module gets a new doc copied from
   [`templates/MODULE_TEMPLATE.md`](templates/MODULE_TEMPLATE.md), added to the module map in
   `scripts/check-docs.mjs`, `CLAUDE.md` "Where to look" and [`../README.md`](../README.md).
2. **Session log** — append an entry to [`../CHANGES.md`](../CHANGES.md) (newest on top) before
   every push.
3. **Testing guide** — a new or changed test gets its row in
   [`../testing/TESTING_GUIDE.md`](../testing/TESTING_GUIDE.md).
4. **Process docs** — when the way work gets done changes (setup, env vars, branching, release,
   deploy, issue handling), update the matching file in this folder.
5. **The map** — adding, moving or removing a doc updates [`../README.md`](../README.md) (every
   `.md` under `docs/` is listed there) and every link to it.

## Which doc for which change

| Change | Update |
|---|---|
| Endpoint added / removed, path, method, status code or response shape | its module doc §2; the consuming app's module doc (full GitHub link, see below); `CHANGES.md` "Contract impact" |
| Socket event or payload | [`../modules/REALTIME.md`](../modules/REALTIME.md) and the owning module doc; the apps' docs |
| Auth, role or ownership rule | the module doc's "Authorization & security rules"; [`../modules/AUTH.md`](../modules/AUTH.md) for guards |
| Model field, index or invariant | the module doc's "Data model"; the `scripts/seed-sandbox.js` fixture ([`../modules/SANDBOX.md`](../modules/SANDBOX.md)) |
| New or renamed environment variable | [`SETUP.md`](SETUP.md); [`RELEASING.md`](RELEASING.md) if it is a secret set on Render; the module doc |
| Migration script | the module doc's "Not visible in the API surface"; [`RELEASING.md`](RELEASING.md) gates; `CHANGES.md` "Migration" |
| Branching, PR, CI or merge practice | [`BRANCHING_AND_PRS.md`](BRANCHING_AND_PRS.md), [`WORKING_AN_ISSUE.md`](WORKING_AN_ISSUE.md) |
| A finished one-off plan or progress log | move it to [`../history/`](../history/) with a one-line `Historical:` note at the top |
| Release | roll `CHANGES.md` into the root `CHANGELOG.md` ([`RELEASING.md`](RELEASING.md)) |

## Schema and CRUD changes must work in sandbox

A new model, field, or endpoint ships with its `scripts/seed-sandbox.js` fixture updated in the
same change. Any migration must be runnable against the sandbox database (`MONGODB_URI`
containing `sandbox`). See [`../modules/SANDBOX.md`](../modules/SANDBOX.md).

## Writing rules

- Module docs describe the code on `main` as it is now. Keep the template's section order.
- Links inside this repo are relative. Links to another Track Me repo are full GitHub URLs on
  `main`, preferably to a module doc, e.g.
  `https://github.com/Shazaanashraff/TrackMe-UserApp/blob/main/docs/modules/LIVE_MAP.md`.
- Old entries in `CHANGES.md` and `CHANGELOG.md` are a record: fix a link in them only when its
  target moved, never rewrite their text.

## Enforcement

`scripts/check-docs.mjs` runs from `.githooks/pre-push` (enable once per clone with
`git config core.hooksPath .githooks`). It warns when `src/` changed without a `CHANGES.md`
entry, when a module's code changed without its module doc, and when tests changed without
`testing/TESTING_GUIDE.md`. Warning only; `--strict` blocks; `SKIP_DOCS_CHECK=1` skips one push.
