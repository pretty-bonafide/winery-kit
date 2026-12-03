// Functional core of the release pipeline: no I/O, every function is pure.
// The imperative shells live in scripts/*.mjs.
import { isAbsolute } from 'node:path';

export const NPM_SCOPE = '@bonafide';
export const STOREFRONT_KIT = `${NPM_SCOPE}/storefront-kit`;
export const WINERY_UI = `${NPM_SCOPE}/winery-ui`;
/** npm trusted publishing requires `repository.url` to name this repository exactly. */
export const REPOSITORY_URL = 'git+https://github.com/pretty-bonafide/winery-kit.git';
export const PACKAGE_DIRS = ['packages/storefront-kit', 'packages/winery-ui'];
export const SUMS_FILE = 'SHA256SUMS';

const IDENTIFIER = '(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*)';
const NUMERIC = '(?:0|[1-9]\\d*)';
const RELEASE_VERSION = new RegExp(
  `^${NUMERIC}\\.${NUMERIC}\\.${NUMERIC}(?:-${IDENTIFIER}(?:\\.${IDENTIFIER})*)?$`,
);

/**
 * Semver 2.0 without build metadata. `+build` is valid semver but is rejected
 * here: GitHub rewrites `+` in asset names, so the documented install URL
 * would not exist.
 */
export function isReleaseVersion(version) {
  return typeof version === 'string' && RELEASE_VERSION.test(version);
}

export function peerRangeFor(version) {
  return `^${version}`;
}

export function tagFor(version) {
  return `v${version}`;
}

export function isPrereleaseTag(tag) {
  return tag.includes('-');
}

/** `@scope/name` + `1.2.3` -> `scope-name-1.2.3.tgz`, as `pnpm pack` names it. */
export function tarballName(packageName, version) {
  return `${packageName.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceOnce(text, pattern, value) {
  return text.replace(pattern, (_match, before, after) => `${before}${value}${after}`);
}

function withVersion(manifest, version) {
  const next = structuredClone(manifest);
  next.version = version;
  if (next.peerDependencies?.[STOREFRONT_KIT] !== undefined) {
    next.peerDependencies[STOREFRONT_KIT] = peerRangeFor(version);
  }
  return next;
}

/**
 * Returns the manifest text with the version and the storefront-kit peer range
 * set. Edits the text rather than re-serializing so the file's formatting is
 * kept; the result is compared with the expected manifest so a patch that
 * touched the wrong field (the `file:` devDependency, say) throws.
 */
export function applyVersion(manifestText, version) {
  if (!isReleaseVersion(version)) {
    throw new Error(`Invalid version "${version}": expected X.Y.Z or X.Y.Z-prerelease`);
  }
  const expected = withVersion(JSON.parse(manifestText), version);
  const versioned = replaceOnce(manifestText, /("version"\s*:\s*")[^"]*(")/, version);
  const patched = replaceOnce(
    versioned,
    new RegExp(
      `("peerDependencies"\\s*:\\s*\\{[^}]*?"${escapeRegExp(STOREFRONT_KIT)}"\\s*:\\s*")[^"]*(")`,
    ),
    peerRangeFor(version),
  );
  if (JSON.stringify(JSON.parse(patched)) !== JSON.stringify(expected)) {
    throw new Error(`Could not patch manifest for ${expected.name}`);
  }
  return patched;
}

/**
 * The fields npm needs to publish a manifest from the release workflow: the
 * `@bonafide` scope, public access (scoped packages default to restricted),
 * and the repository URL trusted publishing matches against.
 */
export function validatePublishManifest(manifest) {
  const errors = [];
  if (!manifest.name?.startsWith(`${NPM_SCOPE}/`)) {
    errors.push(`${manifest.name} is not in the ${NPM_SCOPE} scope`);
  }
  if (manifest.repository?.url !== REPOSITORY_URL) {
    errors.push(
      `${manifest.name} repository.url is "${manifest.repository?.url}", expected "${REPOSITORY_URL}"`,
    );
  }
  if (manifest.publishConfig?.access !== 'public') {
    errors.push(`${manifest.name} publishConfig.access must be "public"`);
  }
  return errors;
}

/** Returns one message per problem; an empty array means the release is valid. */
export function validateRelease({ manifests, tag }) {
  const kit = manifests.find((manifest) => manifest.name === STOREFRONT_KIT);
  const ui = manifests.find((manifest) => manifest.name === WINERY_UI);
  if (!kit || !ui) return [`Expected manifests for ${STOREFRONT_KIT} and ${WINERY_UI}`];

  const errors = manifests.flatMap(validatePublishManifest);
  if (!isReleaseVersion(kit.version)) {
    errors.push(`${kit.name} has invalid version "${kit.version}"`);
  }
  if (kit.version !== ui.version) {
    errors.push(`Versions differ: ${kit.name} ${kit.version}, ${ui.name} ${ui.version}`);
  }
  const peerRange = ui.peerDependencies?.[STOREFRONT_KIT];
  if (peerRange !== peerRangeFor(kit.version)) {
    errors.push(
      `${ui.name} peer on ${kit.name} is "${peerRange}", expected "${peerRangeFor(kit.version)}"`,
    );
  }
  if (tag !== undefined && tag !== tagFor(kit.version)) {
    errors.push(`Tag "${tag}" does not match version: expected "${tagFor(kit.version)}"`);
  }
  return errors;
}

function exportTargets(exportsField) {
  if (typeof exportsField === 'string') return [exportsField];
  return Object.values(exportsField ?? {}).flatMap(exportTargets);
}

const REQUIRED_ROOT_FILES = ['package.json', 'LICENSE'];
const ALLOWED_ROOT_FILES = new Set([...REQUIRED_ROOT_FILES, 'README.md']);
const TEST_OR_STORY_FILE = /(^|\/)__\w+__\/|\.(test|spec|stories)\.[^/]+$/;

/**
 * Checks a tarball listing against its manifest. Anything outside dist and the
 * root files is rejected, which keeps src, stories and config out by allow-list.
 */
export function validateTarballEntries({ entries, manifest }) {
  const prefix = 'package/';
  const files = entries.filter((entry) => !entry.endsWith('/'));
  const errors = files
    .filter((file) => !file.startsWith(prefix))
    .map((file) => `${manifest.name}: unexpected entry ${file}`);
  const paths = files.filter((file) => file.startsWith(prefix)).map((f) => f.slice(prefix.length));
  const present = new Set(paths);

  for (const required of REQUIRED_ROOT_FILES) {
    if (!present.has(required)) errors.push(`${manifest.name}: missing ${required}`);
  }
  if (!paths.some((path) => path.startsWith('dist/'))) {
    errors.push(`${manifest.name}: missing dist`);
  }
  for (const path of paths) {
    if (!path.startsWith('dist/') && !ALLOWED_ROOT_FILES.has(path)) {
      errors.push(`${manifest.name}: unexpected file ${path}`);
    }
    if (TEST_OR_STORY_FILE.test(path)) {
      errors.push(`${manifest.name}: test or story file ${path}`);
    }
  }
  for (const target of exportTargets(manifest.exports)) {
    const path = target.replace(/^\.\//, '');
    if (!present.has(path)) errors.push(`${manifest.name}: export target ${path} is missing`);
  }
  return errors;
}

const RELATIVE_SPECIFIER = /\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]*)['"]/g;
const RESOLVABLE_EXTENSION = /\.(?:js|mjs|cjs|json)$/;

/**
 * Relative import specifiers Node's ESM loader cannot resolve. tsc copies
 * specifiers through unchanged and the bundler moduleResolution accepts
 * `./foo`, so nothing else catches one of these before a consumer does.
 */
export function findUnresolvableSpecifiers(source) {
  return [...source.matchAll(RELATIVE_SPECIFIER)]
    .map((match) => match[1])
    .filter((specifier) => !RESOLVABLE_EXTENSION.test(specifier));
}

/** `sha256sum -c` format, sorted by file name. */
export function formatSha256Sums(digests) {
  return [...digests]
    .sort((a, b) => a.file.localeCompare(b.file))
    .map(({ file, sha256 }) => `${sha256}  ${file}\n`)
    .join('');
}

export function releaseAssetNames(manifests) {
  return [...manifests.map(({ name, version }) => tarballName(name, version)), SUMS_FILE];
}

export function releaseCreateArgs({ tag, assetPaths }) {
  return [
    'release',
    'create',
    tag,
    ...assetPaths,
    '--title',
    tag,
    '--generate-notes',
    '--verify-tag',
    ...(isPrereleaseTag(tag) ? ['--prerelease'] : []),
  ];
}

const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'];

/**
 * The manifests in publish order: each package after the release packages it
 * depends on or peers on, so the registry never holds a winery-ui whose
 * storefront-kit peer is not there yet. Ties keep the input order.
 */
export function publishOrder(manifests) {
  const names = new Set(manifests.map(({ name }) => name));
  const needs = new Map(
    manifests.map((manifest) => [
      manifest.name,
      DEPENDENCY_FIELDS.flatMap((field) => Object.keys(manifest[field] ?? {})).filter(
        (name) => names.has(name) && name !== manifest.name,
      ),
    ]),
  );
  const ordered = [];
  const placed = new Set();
  while (ordered.length < manifests.length) {
    const next = manifests.find(
      ({ name }) => !placed.has(name) && needs.get(name).every((need) => placed.has(need)),
    );
    if (!next) {
      const rest = manifests.filter(({ name }) => !placed.has(name)).map(({ name }) => name);
      throw new Error(`Release packages depend on each other in a cycle: ${rest.join(', ')}`);
    }
    ordered.push(next);
    placed.add(next.name);
  }
  return ordered;
}

/** `npm view` of the exact version's tarball integrity. */
export function npmIntegrityViewArgs(name, version) {
  return ['view', `${name}@${version}`, 'dist.integrity', '--json'];
}

/** `npm view` of the package's `latest` dist-tag. */
export function npmLatestViewArgs(name) {
  return ['view', name, 'dist-tags.latest', '--json'];
}

/** The `dist.integrity` npm records for a tarball: sha512 of its bytes. */
export function integrityFor(sha512Base64) {
  return `sha512-${sha512Base64}`;
}

function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/**
 * Reads one `npm view … --json` result: `found` with the value, `missing`, or
 * `error`. npm reports a package or version it doesn't have as E404 (older npm
 * exits 0 with no output). Any other failure, such as a network, auth or
 * registry error, says nothing about the registry, so it is an error.
 */
export function parseNpmView({ status, stdout = '', stderr = '' }) {
  const output = stdout.trim();
  const parsed = parseJson(output);
  if (status === 0) {
    if (output === '') return { state: 'missing' };
    if (parsed.ok) return { state: 'found', value: parsed.value };
    return { state: 'error', message: `unexpected npm view output: ${output}` };
  }
  const error = parsed.ok ? parsed.value?.error : undefined;
  if (error?.code === 'E404') return { state: 'missing' };
  const detail = error ? `${error.code}: ${error.summary}` : stderr.trim() || output;
  return { state: 'error', message: `npm view failed (exit ${status}): ${detail}` };
}

const VERSION_PARTS = /^(\d+)\.(\d+)\.(\d+)(?:-([^+]+))?$/;

function comparePrereleaseIds(a, b) {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) return Math.sign(Number(a) - Number(b));
  if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Semver precedence of two release versions: -1, 0 or 1. */
export function compareVersions(a, b) {
  const [, ...left] = VERSION_PARTS.exec(a) ?? [];
  const [, ...right] = VERSION_PARTS.exec(b) ?? [];
  if (left.length === 0 || right.length === 0) {
    throw new Error(`Cannot compare versions "${a}" and "${b}"`);
  }
  for (let i = 0; i < 3; i += 1) {
    const diff = Math.sign(Number(left[i]) - Number(right[i]));
    if (diff !== 0) return diff;
  }
  const [leftPre, rightPre] = [left[3], right[3]];
  if (leftPre === undefined || rightPre === undefined) {
    if (leftPre === rightPre) return 0;
    return leftPre === undefined ? 1 : -1;
  }
  const leftIds = leftPre.split('.');
  const rightIds = rightPre.split('.');
  for (let i = 0; i < Math.min(leftIds.length, rightIds.length); i += 1) {
    const diff = comparePrereleaseIds(leftIds[i], rightIds[i]);
    if (diff !== 0) return diff;
  }
  return Math.sign(leftIds.length - rightIds.length);
}

/**
 * What to do with one tarball, from the registry's answers:
 * - `skip`: npm already holds this version with the same bytes, so a re-run
 *   after a partial failure, or a hand-published first release, passes.
 * - `publish`: npm doesn't have the version.
 * - `error`: npm holds different bytes for the version, a stable version is
 *   lower than `latest` (npm 11 won't tag it `latest` implicitly, and releases
 *   are cut on main in increasing order), or the registry gave no clear answer.
 *
 * A dry run skips a version npm holds with different bytes, with a `warning`:
 * CI dry-runs every branch, and one that changes code without bumping the
 * version always packs different bytes from the published release.
 *
 * `published` is the parsed `dist.integrity` view; `latest` the parsed
 * `dist-tags.latest` view, needed only when the version is missing.
 */
export function planNpmPublish({
  name,
  version,
  localIntegrity,
  published,
  latest,
  dryRun = false,
}) {
  const label = `${name}@${version}`;
  if (published.state === 'error')
    return { action: 'error', message: `${label}: ${published.message}` };
  if (published.state === 'found') {
    if (published.value === localIntegrity) return { action: 'skip' };
    const message = `${label} is on npm with different bytes: npm has ${JSON.stringify(published.value)}, the local tarball is ${localIntegrity}`;
    return dryRun ? { action: 'skip', warning: message } : { action: 'error', message };
  }
  if (isPrereleaseTag(tagFor(version))) return { action: 'publish' };
  if (latest === undefined) {
    return { action: 'error', message: `${label}: the latest dist-tag was not read` };
  }
  if (latest.state === 'error') return { action: 'error', message: `${label}: ${latest.message}` };
  if (latest.state === 'found') {
    if (typeof latest.value !== 'string' || !isReleaseVersion(latest.value)) {
      return {
        action: 'error',
        message: `${label}: unexpected latest dist-tag ${JSON.stringify(latest.value)}`,
      };
    }
    if (compareVersions(version, latest.value) < 0) {
      return {
        action: 'error',
        message: `${label} is lower than ${name}@${latest.value}, the latest on npm; tag releases on main in increasing order`,
      };
    }
  }
  return { action: 'publish' };
}

/** Dist-tag for a prerelease, so it never becomes `latest`. */
export const PRERELEASE_DIST_TAG = 'next';

/**
 * `npm publish` arguments for one packed tarball. The path must be absolute:
 * npm reads a bare relative path such as `release-artifacts/x.tgz` as a GitHub
 * `owner/repo` shorthand and tries to clone it.
 */
export function npmPublishArgs({ tarballPath, version, dryRun = false }) {
  if (!isAbsolute(tarballPath)) {
    throw new Error(`Tarball path must be absolute, got "${tarballPath}"`);
  }
  return [
    'publish',
    tarballPath,
    '--access',
    'public',
    ...(isPrereleaseTag(tagFor(version)) ? ['--tag', PRERELEASE_DIST_TAG] : []),
    ...(dryRun ? ['--dry-run'] : []),
  ];
}
