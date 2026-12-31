# Dependency override playbook

`pnpm audit --audit-level high` gates CI (`.github/workflows/ci.yml`, job `audit`).
When a new advisory appears, the gate fails on the next run even when nothing in
this repo changed — advisories are published independently of commits. Fix it
here rather than weakening the gate.

## Where overrides live

`pnpm-workspace.yaml` -> `overrides:` is the **only** effective overrides block.
`.npmrc` must not contain `pnpm.overrides` (pnpm ignores it); `pnpm-lock.yaml`
mirrors the effective overrides at `overrides:` near the top and is generated.

The workspace also sets `minimumReleaseAge: 1440` (1 day). Do not add a package
to `minimumReleaseAgeExclude` to make a patch install — that disables an
existing supply-chain control. Pick a patched version old enough to clear the
window instead.

## Procedure

1. Confirm the finding, not just the aggregate line:

       pnpm audit --audit-level high
       pnpm audit --audit-level moderate
       pnpm audit --json

   `advisories` is a dict keyed by advisory id (iterate `.items()`); `actions[]`
   may be `{"action":"review"}` with no `target` when the parent pins an exact
   version. Check the advisory's `created` timestamp against the commit and
   check-run timestamps before calling a failing gate a repo regression.

2. Enumerate every resolved major of the target package before choosing a selector:

       grep -n '^  <pkg>@' pnpm-lock.yaml

   If several majors coexist, scope the override (`"semver@^6": 6.3.2`) so an
   unaffected major is not dragged down to the patched one.

3. Check the patched release's publish date against the 1-day window:

       npm view <pkg> time --json

   Use the newest patched version that predates the cutoff.

4. Add one commented entry to `overrides:` in `pnpm-workspace.yaml`: the GHSA id,
   the patched range, and why that exact version was chosen.

5. Regenerate the lockfile, then **diff it against HEAD and revert every hunk
   not caused by the override**:

       pnpm install --lockfile-only
       git diff -- pnpm-lock.yaml

   `pnpm install --lockfile-only` re-resolves optional peers against current
   registry state, so it can add unrelated drift (e.g. an orval `typescript`
   peer moving 5.9.3 -> 6.0.3). A consequential change such as a bumped
   transitive dependency of the patched package is expected drift, not noise.

6. Verify locally before pushing:

       pnpm install --frozen-lockfile --lockfile-only
       pnpm audit --audit-level high
       pnpm audit --audit-level moderate

   All three must exit 0. Then open a PR; CI's `Security audit` check-run is the
   gate on the PR head commit.

## Worked examples in this repo

- `js-yaml: 4.3.3` (GHSA-2xrw-5p2q-h55j): `orval@8.45.0` pins js-yaml to
  exactly 4.3.2, so no in-range fix exists and an override is required. 4.3.3
  was published 25 days before the advisory, well outside the release-age window.
- `"semver@^6": 6.3.2` scoped to the 6.x line, leaving 7.8.6 alone.
- `minimatch: 11.0.30` rather than 11.0.31, which was still inside the 1-day
  window at the time.

## Ongoing toil

`.github/dependabot.yml` proposes weekly npm updates, but a security advisory
still needs a human to reason about the release-age window, scope the override
and revert lockfile drift. Keep this playbook next to those changes.
