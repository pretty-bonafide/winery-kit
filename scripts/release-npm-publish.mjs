#!/usr/bin/env node
// Publishes the packed tarballs to npm, skipping versions npm already holds
// with the same bytes: release-npm-publish.mjs <vX.Y.Z> [output-dir] [--dry-run]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  integrityFor,
  npmIntegrityViewArgs,
  npmLatestViewArgs,
  npmPublishArgs,
  parseNpmView,
  planNpmPublish,
  publishOrder,
  tarballName,
  validateRelease,
} from './lib/release-core.mjs';
import { defaultOutputDir, exitWithErrors, readManifests } from './lib/workspace.mjs';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const [tag, outputDirArg] = args.filter((arg) => arg !== '--dry-run');
if (!tag) exitWithErrors(['Usage: release-npm-publish.mjs <vX.Y.Z> [output-dir] [--dry-run]']);

const outputDir = resolve(outputDirArg ?? defaultOutputDir);
const manifests = readManifests();

const errors = validateRelease({ manifests, tag });
if (errors.length > 0) exitWithErrors(errors);

const packages = publishOrder(manifests).map(({ name, version }) => ({
  name,
  version,
  tarballPath: join(outputDir, tarballName(name, version)),
}));
const missing = packages.filter(({ tarballPath }) => !existsSync(tarballPath));
if (missing.length > 0) {
  exitWithErrors(missing.map(({ tarballPath }) => `Missing tarball ${tarballPath}`));
}

function npmView(viewArgs) {
  const result = spawnSync('npm', viewArgs, { encoding: 'utf8' });
  if (result.error) return { state: 'error', message: `npm view: ${result.error.message}` };
  return parseNpmView(result);
}

function localIntegrity(path) {
  return integrityFor(createHash('sha512').update(readFileSync(path)).digest('base64'));
}

// Read the registry for every package before publishing any, so a refusal
// leaves npm as it was.
const plans = packages.map((pkg) => ({
  ...pkg,
  ...planNpmPublish({
    ...pkg,
    localIntegrity: localIntegrity(pkg.tarballPath),
    published: npmView(npmIntegrityViewArgs(pkg.name, pkg.version)),
    latest: npmView(npmLatestViewArgs(pkg.name)),
    dryRun,
  }),
}));
const refusals = plans.filter(({ action }) => action === 'error');
if (refusals.length > 0) exitWithErrors(refusals.map(({ message }) => message));

for (const { name, version, tarballPath, action, warning } of plans) {
  if (warning) console.warn(`warning: ${warning} (dry run, skipping)`);
  if (action === 'skip') {
    if (!warning)
      console.log(`${name}@${version} is already on npm with the same bytes, skipping.`);
    continue;
  }
  const publish = spawnSync('npm', npmPublishArgs({ tarballPath, version, dryRun }), {
    stdio: 'inherit',
  });
  if (publish.status !== 0) {
    exitWithErrors([`npm publish failed for ${name}@${version} (exit ${publish.status})`]);
  }
}
