# Releasing winery-kit

Status: canonical
Owner: Pretty Good engineering
Applies to: winery-kit and every winery site that installs it from npm
Last verified: 2026-12-02
Update trigger: any change to the release scripts, `.github/workflows/release.yml`, or how sites install the kit

`@bonafide/store-kit` and `@bonafide/store-ui` are versioned in lockstep:
both always share one semver version, and `store-ui`'s peer on `store-kit`
is always `^<version>`. Tags are `vX.Y.Z`. Each release is published to public
npm, and as a GitHub Release with both tarballs and a `SHA256SUMS` file
attached. npm and the GitHub Release carry the same tarballs. Sites install from
npm and need no token.

Releases up to 0.10.0 exist only as GitHub Release tarballs, under the old names
`@pretty-good/storefront-kit` and `@pretty-good/winery-ui`; they were never on
npm, and the `@pretty-good` scope there belongs to someone else. A site on one of
them moves to npm by upgrading to 0.14.0 (`CHANGELOG.md`, 0.14.0).

0.11.0 published the packages as `@bonafide/storefront-kit` and
`@bonafide/winery-ui`, and 0.12.0 and 0.13.0 as `@bonafide/storefront-kit` and
`@bonafide/store-ui`. Those versions stay on npm, and the two old names are
deprecated. From 0.14.0 the packages are `@bonafide/store-kit` and
`@bonafide/store-ui`.

## Cut a release

1. On a branch from `main`, set the version. This updates both packages and the
   peer range, and rejects anything that isn't `X.Y.Z` or `X.Y.Z-prerelease`.
   Build metadata (`+build`) is rejected too: GitHub rewrites `+` in asset
   names, so the release asset URL would not exist.

   ```bash
   pnpm release:set-version 0.14.0
   ```

2. Open a PR and merge it. CI runs `pnpm release:check`, `pnpm release:pack` and
   `pnpm release:npm --dry-run` ("Check a release locally"), so a PR whose
   manifests or tarballs npm would reject fails before it merges.

3. Tag the merge commit on `main` and push the tag. Tag only `main`, and only
   in increasing version order:

   ```bash
   git switch main
   git pull --ff-only
   git tag v0.14.0
   git push origin v0.14.0
   ```

`.github/workflows/release.yml` then runs two jobs:

- `release` runs install, check, build, test, docs check,
  `pnpm release:check v0.14.0` and `pnpm release:pack`, uploads the tarballs as
  the `release-tarballs` workflow artifact, and creates the GitHub Release with
  generated notes. It fails if the tag doesn't equal `v<version>` or the release
  already exists.
- `publish-npm` runs after it and publishes the downloaded tarballs, the same
  bytes as the GitHub Release, with `scripts/release-npm-publish.mjs`:
  `store-kit` first, then `store-ui`. Before publishing anything it reads
  npm for both: a version npm already holds with the same bytes (its
  `dist.integrity`) is skipped, and a version npm holds with different bytes
  fails the job. A package npm doesn't have at all reads as missing, so the
  check passes and its publish is attempted. The first publish that fails ends
  the job; the packages after it are not attempted. It signs in with npm
  trusted publishing (OIDC), so the repository holds no npm token, and npm adds
  provenance. Trusted publishing accepts GitHub-hosted runners only, so this job
  runs on `ubuntu-latest`, not Blacksmith.

A tag with a hyphen, such as `v0.14.0-rc.1`, becomes a GitHub prerelease and is
published to npm under the `next` dist-tag, so it never becomes `latest`.

There are no backport releases. npm 11 won't publish a version lower than
`latest` without an explicit dist-tag, so a `v0.11.1` tag pushed after `0.12.0`
is out would create the GitHub Release and then fail `publish-npm`, which
refuses a stable version lower than npm's `latest` before publishing either
package. Ship the fix as the next version from `main` instead.

If `publish-npm` fails, the GitHub Release exists and npm may hold neither
package, or only `store-kit`. Fix the cause, then open the workflow run and
choose **Re-run failed jobs**. Re-running `publish-npm` is safe: it skips
versions npm already holds with the same bytes and publishes the rest. Don't
re-run the whole workflow: `release` fails because the GitHub Release already
exists.

The publish step logs at `verbose`, so npm's trusted-publishing steps are in
the job log. A failure that ends in "This command requires you to be logged in"
means npm didn't accept the workflow's identity: the package has no trusted
publisher, or it doesn't match repository `pretty-bonafide/winery-kit` and
workflow `release.yml` exactly. On a first release that is the expected
failure; see "First publish".

Published tags, assets and npm versions are immutable: sites and their lockfiles
pin them, and npm never accepts a version number twice, even after an
unpublish. To correct a bad release, ship a new version. Don't move a tag or
replace an asset.

While the kit is `0.x`, a breaking change bumps the minor version (`0.11.x` to
`0.12.0`). `^0.11.0` does not accept `0.12.0`, so the peer range enforces this.

### First publish

npm sets up a trusted publisher per package (repository
`pretty-bonafide/winery-kit`, workflow `release.yml`), and only on a package
that already exists: `npm trust` on an unpublished name fails with
`404 Not Found - POST …/trust`. So the first release of a package name that
isn't on npm yet is published by hand once, by an owner of the `bonafide` npm
org, and the package then gets its trusted publisher. 0.11.0 did this for both
packages, and 0.12.0 for `@bonafide/store-ui`. In 0.14.0 it applies to
`@bonafide/store-kit` only: `store-ui` already has a trusted publisher, so the
job publishes it once `store-kit` is on npm.

On such a release the `publish-npm` job reads npm for both packages, then
publishes `store-kit` 0.14.0 first, because `store-ui` peers on it, and fails on
it: npm's OIDC token exchange answers `404` ("package not found"), npm carries
on with no credentials, and the publish fails with `ENEEDAUTH` ("This command
requires you to be logged in"). The job ends at that failure, so `store-ui` is
never attempted. npm then holds neither package at 0.14.0.

1. Check that every package already on npm has its trusted publisher; the
   list should show `release.yml` in `pretty-bonafide/winery-kit`:

   ```bash
   npx -y npm@11.21.3 trust list @bonafide/store-ui
   ```

   If it doesn't, set it up first, as in step 4. Otherwise the re-run in step 6
   fails on `store-ui`.
2. Tag `v0.14.0`. The `release` job creates the GitHub Release, and the
   `publish-npm` job fails on `store-kit` as above.
3. Sign in, download the release tarballs, check them against `SHA256SUMS`, and
   publish `store-kit`. `npm login` and the publish ask for two-factor approval
   in the browser.

   ```bash
   npm login
   gh release download v0.14.0 --repo pretty-bonafide/winery-kit -p '*.tgz' -p SHA256SUMS
   shasum -a 256 -c SHA256SUMS
   npm publish ./bonafide-store-kit-0.14.0.tgz --access public
   ```

   Keep the `./`: npm reads a bare `dir/file.tgz` as a GitHub repository. A
   hand publish carries no provenance statement; versions the workflow
   publishes do. Do steps 4 to 6 straight after, so npm doesn't hold
   `store-kit` 0.14.0 without its `store-ui` for long.
   Publish only `store-kit`: the re-run in step 6 publishes `store-ui` through
   its trusted publisher. When no package can publish through the workflow, as
   on 0.11.0, publish both by hand, `store-kit` first, because `store-ui` peers
   on it.
4. Set up the trusted publisher on every package you published by hand. `npm
   trust` needs npm 11.21 or later, so this runs it through `npx`:

   ```bash
   npx -y npm@11.21.3 trust github @bonafide/store-kit --file release.yml --repo pretty-bonafide/winery-kit --allow-publish
   ```

5. Deprecate the old name, so installs of it point at the new one. Without a
   version it covers every version, including the `0.0.0-stage` placeholder
   npm creates when a new package is first published:

   ```bash
   npm deprecate @bonafide/storefront-kit "Renamed to @bonafide/store-kit from 0.14.0"
   ```

6. Re-run the failed `publish-npm` job. It skips `store-kit` 0.14.0 if npm holds
   the same bytes as the GitHub Release, then publishes `store-ui` 0.14.0
   through its trusted publisher. If npm holds anything else for `store-kit`
   0.14.0, it fails and stays red.

Later releases publish from the workflow alone.

Once a package has published through the workflow, set its publishing access
on npmjs.com to require two-factor authentication and disallow tokens, so
trusted publishing is the only way to publish it. For `store-ui` that is
0.14.0. A package first published by hand, such as `store-kit` in 0.14.0, gets
there on its next release; tighten it then.

## Check a release locally

```bash
pnpm release:check                  # lockstep versions, peer range, npm fields
pnpm release:check v0.14.0          # same, plus the tag
pnpm release:pack                   # writes release-artifacts/ (gitignored)
pnpm release:npm v0.14.0 --dry-run  # npm publish --dry-run of the tarballs
```

`release:check` also requires each package to be in the `@bonafide` scope, to
have `publishConfig.access` `public`, and to have `repository.url`
`git+https://github.com/pretty-bonafide/winery-kit.git`, which trusted
publishing matches against.

`release:pack` removes `dist`, rebuilds, copies the root `LICENSE` into each
package for the duration of the pack, then checks the result: every relative
import in `dist` must resolve under Node ESM, and each tarball must hold `dist`,
`package.json`, `LICENSE` and every `exports` target, with no source, tests or
stories.

`release:npm --dry-run` needs no npm login. For a version npm doesn't have, it
runs `npm publish --dry-run`, which checks the manifest, the public access and
that the version isn't published yet, and it refuses a stable version lower
than npm's `latest`. It can't check what only a real publish proves: that the
`bonafide` org owns the scope, that the trusted publisher matches, and that
provenance is accepted. A version npm already has is skipped, so on a branch
that hasn't bumped the version it checks nothing; if the local bytes differ from
npm's, as they do on any branch that changed code, it prints a warning rather
than failing.

Relative imports in `packages/*/src` must carry their extension (`./cart-store.js`,
`../cart/index.js`). `tsc` passes specifiers through unchanged and accepts
extensionless ones under `moduleResolution: bundler`, but a package installed in
`node_modules` can be loaded by Node directly, for example when Vite externalizes
it for SSR.

## Test a pull request build

CI uploads every run's tarballs and `SHA256SUMS` as the `release-tarballs` artifact and
keeps them for 14 days. Actions artifacts need a GitHub login, so a site can't install
one by URL or use it in production. Download it and point the site at the file:

```bash
gh run download <run-id> --repo pretty-bonafide/winery-kit --name release-tarballs --dir /tmp/winery-kit-pr
```

```json
"@bonafide/store-kit": "file:/tmp/winery-kit-pr/bonafide-store-kit-0.14.0.tgz"
```

The run ID is in the pull request's CI link. The tarball carries the version on that
branch, so the filename alone doesn't identify the pull request. Don't commit this
dependency: a site's lockfile should only reference published releases.

## Install in a site

Add both packages with the same version range:

```jsonc
// package.json
"dependencies": {
  "@bonafide/store-kit": "^0.18.0",
  "@bonafide/store-ui": "^0.18.0"
}
```

`react` 19 is a peer of both. `store-kit` is a peer of `store-ui`, so a
site that uses `store-ui` still lists `store-kit` itself: the site's entry
is the one copy both share, which keeps a single cart store.

No `.npmrc` entry or token is needed, and `pnpm-lock.yaml` records each
package's integrity hash.

pnpm's `minimumReleaseAge` defaults to 1440 minutes, so pnpm won't install a kit
version until a day after it is published. A site that wants a kit release the
same day adds to its `pnpm-workspace.yaml`:

```yaml
minimumReleaseAgeExclude:
  - '@bonafide/*'
```

## Upgrade a site

1. Read the release notes and `CHANGELOG.md`.
2. Change both version ranges to the new version.
3. Run `pnpm install` and commit `package.json` with `pnpm-lock.yaml`.

Never upgrade one package without the other: the peer range only accepts the
matching release line. For an Artifacts site, review and test the paired update locally
before releasing through Workers Builds. On sites still hosted on GitHub,
Dependabot can open both bumps as one PR by grouping
`@bonafide/*`:

```yaml
# .github/dependabot.yml
version: 2
updates:
  - package-ecosystem: npm
    directory: /
    schedule:
      interval: weekly
    groups:
      winery-kit:
        patterns: ['@bonafide/*']
```

## Develop against a local kit

A site that hasn't moved to `@bonafide/*` yet (it still names
`@pretty-good/storefront-kit` through a `file:../winery-kit/...` dependency, the
sibling kit the workspace's `dev-all.sh` builds) must build against that sibling
at `v0.10.0`, the last release with those names:

```bash
git -C ../winery-kit checkout v0.10.0
```

With the sibling on `main`, the site's `@pretty-good/storefront-kit` entry
points at `packages/storefront-kit`, which is `packages/store-kit` from 0.14.0,
and its `@pretty-good/winery-ui` entry at `packages/winery-ui`, which is
`packages/store-ui` from 0.12.0: the install fails with
`ERR_PNPM_LINKED_PKG_DIR_NOT_FOUND`. In a checkout that pulled the renames, git
leaves the ignored `dist` and `node_modules` of `packages/storefront-kit` and
`packages/winery-ui` behind, so the install finds a stale folder instead;
remove them with
`rm -rf ../winery-kit/packages/storefront-kit ../winery-kit/packages/winery-ui`.
Move the site to the npm packages (`CHANGELOG.md`, 0.14.0), then use the
overrides below.

For a site on `@bonafide/*`:

Point the site at a local checkout with overrides, which keeps the version
ranges in `package.json` untouched. In the site's `pnpm-workspace.yaml`:

```yaml
overrides:
  '@bonafide/store-kit': link:../winery-kit/packages/store-kit
  '@bonafide/store-ui': link:../winery-kit/packages/store-ui
```

Then build the kit and install the site:

```bash
(cd ../winery-kit && pnpm install && pnpm build)
pnpm install
```

Run `pnpm build:watch` in the kit while you work, because sites load `dist`.

`pnpm link ../winery-kit/packages/store-kit` writes the same override for
one package. In both cases, undo it by removing the `overrides` entries and
running `pnpm install`; don't rely on `pnpm unlink`, which doesn't remove the
override on every pnpm version. Don't commit the overrides or the lockfile
changes they cause.

A linked package resolves its own `node_modules`, so `react` can load twice. If
hooks fail with an invalid-hook-call error, add `react` and `react-dom` to the
site's Vite `resolve.dedupe`.
