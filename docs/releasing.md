# Releasing winery-kit

Status: canonical
Owner: Pretty Good engineering
Applies to: winery-kit and every winery site that installs it from npm
Last verified: 2026-12-02
Update trigger: any change to the release scripts, `.github/workflows/release.yml`, or how sites install the kit

`@bonafide/storefront-kit` and `@bonafide/winery-ui` are versioned in lockstep:
both always share one semver version, and `winery-ui`'s peer on `storefront-kit`
is always `^<version>`. Tags are `vX.Y.Z`. Each release is published to public
npm, and as a GitHub Release with both tarballs and a `SHA256SUMS` file
attached. npm and the GitHub Release carry the same tarballs. Sites install from
npm and need no token.

Releases up to 0.10.0 exist only as GitHub Release tarballs, under the old names
`@pretty-good/storefront-kit` and `@pretty-good/winery-ui`; they were never on
npm, and the `@pretty-good` scope there belongs to someone else. A site on one of
them moves to npm by upgrading to 0.11.0 or later (`CHANGELOG.md`, 0.11.0).

## Cut a release

1. On a branch from `main`, set the version. This updates both packages and the
   peer range, and rejects anything that isn't `X.Y.Z` or `X.Y.Z-prerelease`.
   Build metadata (`+build`) is rejected too: GitHub rewrites `+` in asset
   names, so the release asset URL would not exist.

   ```bash
   pnpm release:set-version 0.12.0
   ```

2. Open a PR and merge it. CI runs `pnpm release:check`, `pnpm release:pack` and
   `pnpm release:npm --dry-run` ("Check a release locally"), so a PR whose
   manifests or tarballs npm would reject fails before it merges.

3. Tag the merge commit on `main` and push the tag. Tag only `main`, and only
   in increasing version order:

   ```bash
   git switch main
   git pull --ff-only
   git tag v0.12.0
   git push origin v0.12.0
   ```

`.github/workflows/release.yml` then runs two jobs:

- `release` runs install, check, build, test, docs check,
  `pnpm release:check v0.12.0` and `pnpm release:pack`, uploads the tarballs as
  the `release-tarballs` workflow artifact, and creates the GitHub Release with
  generated notes. It fails if the tag doesn't equal `v<version>` or the release
  already exists.
- `publish-npm` runs after it and publishes the downloaded tarballs, the same
  bytes as the GitHub Release, with `scripts/release-npm-publish.mjs`:
  `storefront-kit` first, then `winery-ui`. Before publishing anything it reads
  npm for both: a version npm already holds with the same bytes (its
  `dist.integrity`) is skipped, and a version npm holds with different bytes
  fails the job. It signs in with npm trusted publishing (OIDC), so the repository holds no
  npm token, and npm adds provenance. Trusted publishing accepts GitHub-hosted
  runners only, so this job runs on `ubuntu-latest`, not Blacksmith.

A tag with a hyphen, such as `v0.12.0-rc.1`, becomes a GitHub prerelease and is
published to npm under the `next` dist-tag, so it never becomes `latest`.

There are no backport releases. npm 11 won't publish a version lower than
`latest` without an explicit dist-tag, so a `v0.11.1` tag pushed after `0.12.0`
is out would create the GitHub Release and then fail `publish-npm`, which
refuses a stable version lower than npm's `latest` before publishing either
package. Ship the fix as the next version from `main` instead.

If `publish-npm` fails, the GitHub Release exists and npm may hold neither
package, or only `storefront-kit`. Fix the cause, then open the workflow run and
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
`404 Not Found - POST …/trust`. So an owner of the `bonafide` npm org publishes
0.11.0 by hand once:

1. Tag `v0.11.0`. The `release` job creates the GitHub Release, and the
   `publish-npm` job fails because there is no trusted publisher yet.
2. Sign in, download the release tarballs, check them against `SHA256SUMS`, and
   publish `storefront-kit` first. `npm login` and each publish ask for
   two-factor approval in the browser.

   ```bash
   npm login
   gh release download v0.11.0 --repo pretty-bonafide/winery-kit -p '*.tgz' -p SHA256SUMS
   shasum -a 256 -c SHA256SUMS
   npm publish ./bonafide-storefront-kit-0.11.0.tgz --access public
   npm publish ./bonafide-winery-ui-0.11.0.tgz --access public
   ```

   Keep the `./`: npm reads a bare `dir/file.tgz` as a GitHub repository.
3. Set up the trusted publisher on both packages. `npm trust` needs npm 11.21
   or later, so this runs it through `npx`:

   ```bash
   npx -y npm@11.21.3 trust github @bonafide/storefront-kit --file release.yml --repo pretty-bonafide/winery-kit --allow-publish
   npx -y npm@11.21.3 trust github @bonafide/winery-ui --file release.yml --repo pretty-bonafide/winery-kit --allow-publish
   ```

   `npx -y npm@11.21.3 trust list @bonafide/storefront-kit` shows a package's
   trusted publishers.
4. Re-run the failed `publish-npm` job. It skips both versions only if npm holds
   the same bytes as the GitHub Release; if anything else was published, it
   fails and stays red.

Later releases publish from the workflow alone.

Once a release has published through the workflow, set each package's
publishing access on npmjs.com to require two-factor authentication and
disallow tokens, so trusted publishing is the only way to publish.

## Check a release locally

```bash
pnpm release:check                  # lockstep versions, peer range, npm fields
pnpm release:check v0.12.0          # same, plus the tag
pnpm release:pack                   # writes release-artifacts/ (gitignored)
pnpm release:npm v0.12.0 --dry-run  # npm publish --dry-run of the tarballs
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
"@bonafide/storefront-kit": "file:/tmp/winery-kit-pr/bonafide-storefront-kit-0.12.0.tgz"
```

The run ID is in the pull request's CI link. The tarball carries the version on that
branch, so the filename alone doesn't identify the pull request. Don't commit this
dependency: a site's lockfile should only reference published releases.

## Install in a site

Add both packages with the same version range:

```jsonc
// package.json
"dependencies": {
  "@bonafide/storefront-kit": "^0.11.0",
  "@bonafide/winery-ui": "^0.11.0"
}
```

`react` 19 is a peer of both. `storefront-kit` is a peer of `winery-ui`, so a
site that uses `winery-ui` still lists `storefront-kit` itself: the site's entry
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
matching release line. Dependabot can open both bumps as one PR by grouping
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
points at a package now named `@bonafide/storefront-kit`, and `winery-ui`'s
imports of `@bonafide/storefront-kit` don't resolve: the install fails with a
404 for the peer, and once 0.11.0 is on npm pnpm silently installs a second
`storefront-kit` from npm, with its own cart store. Move the site to the npm
packages (`CHANGELOG.md`, 0.11.0), then use the overrides below.

For a site on `@bonafide/*`:

Point the site at a local checkout with overrides, which keeps the version
ranges in `package.json` untouched. In the site's `pnpm-workspace.yaml`:

```yaml
overrides:
  '@bonafide/storefront-kit': link:../winery-kit/packages/storefront-kit
  '@bonafide/winery-ui': link:../winery-kit/packages/winery-ui
```

Then build the kit and install the site:

```bash
(cd ../winery-kit && pnpm install && pnpm build)
pnpm install
```

Run `pnpm build:watch` in the kit while you work, because sites load `dist`.

`pnpm link ../winery-kit/packages/storefront-kit` writes the same override for
one package. In both cases, undo it by removing the `overrides` entries and
running `pnpm install`; don't rely on `pnpm unlink`, which doesn't remove the
override on every pnpm version. Don't commit the overrides or the lockfile
changes they cause.

A linked package resolves its own `node_modules`, so `react` can load twice. If
hooks fail with an invalid-hook-call error, add `react` and `react-dom` to the
site's Vite `resolve.dedupe`.
