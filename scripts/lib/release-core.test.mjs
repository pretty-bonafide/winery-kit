import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyVersion,
  compareVersions,
  findUnresolvableSpecifiers,
  formatSha256Sums,
  integrityFor,
  isPrereleaseTag,
  isReleaseVersion,
  npmIntegrityViewArgs,
  npmLatestViewArgs,
  npmPublishArgs,
  parseNpmView,
  planNpmPublish,
  publishOrder,
  REPOSITORY_URL,
  releaseAssetNames,
  releaseCreateArgs,
  STORE_KIT,
  STORE_UI,
  tarballName,
  validatePublishManifest,
  validateRelease,
  validateTarballEntries,
} from './release-core.mjs';

const publishable = (dir) => ({
  repository: { type: 'git', url: REPOSITORY_URL, directory: `packages/${dir}` },
  publishConfig: { access: 'public' },
});
const kit = (version = '0.2.0') => ({
  name: STORE_KIT,
  version,
  ...publishable('store-kit'),
});
const ui = (version = '0.2.0', peer = `^${version}`) => ({
  name: STORE_UI,
  version,
  ...publishable('store-ui'),
  peerDependencies: { [STORE_KIT]: peer, react: '^19.0.0' },
});

describe('isReleaseVersion', () => {
  for (const version of ['0.2.0', '1.0.0', '10.20.30', '1.0.0-rc.1', '1.0.0-alpha-1', '1.0.0-0']) {
    it(`accepts ${version}`, () => assert.equal(isReleaseVersion(version), true));
  }
  for (const version of [
    '',
    '1',
    '1.2',
    'v1.2.3',
    '01.2.3',
    '1.2.3.4',
    '1.2.3-',
    '1.2.3-01',
    '1.2.3-a..b',
    '1.2.3+build',
    ' 1.2.3',
    '1.2.x',
    undefined,
  ]) {
    it(`rejects ${JSON.stringify(version)}`, () => assert.equal(isReleaseVersion(version), false));
  }
});

describe('applyVersion', () => {
  const uiText = `{
  "name": "@bonafide/store-ui",
  "version": "0.1.0",
  "files": ["dist"],
  "peerDependencies": {
    "@bonafide/store-kit": "^0.1.0",
    "react": "^19.0.0"
  },
  "devDependencies": {
    "@bonafide/store-kit": "file:../store-kit",
    "react": "^19.2.7"
  }
}
`;

  it('sets the version and peer range and leaves the file: devDependency', () => {
    const manifest = JSON.parse(applyVersion(uiText, '0.2.0'));
    assert.equal(manifest.version, '0.2.0');
    assert.equal(manifest.peerDependencies[STORE_KIT], '^0.2.0');
    assert.equal(manifest.devDependencies[STORE_KIT], 'file:../store-kit');
  });

  it('keeps the existing formatting', () => {
    const expected = uiText.replace('"0.1.0"', '"0.2.0"').replace('"^0.1.0"', '"^0.2.0"');
    assert.equal(applyVersion(uiText, '0.2.0'), expected);
  });

  it('handles a manifest with no peer on the kit', () => {
    const text = '{\n  "name": "@bonafide/store-kit",\n  "version": "0.1.0"\n}\n';
    assert.equal(JSON.parse(applyVersion(text, '1.0.0-rc.1')).version, '1.0.0-rc.1');
  });

  it('rejects an invalid version', () => {
    assert.throws(() => applyVersion(uiText, 'v0.2.0'), /Invalid version/);
  });

  it('throws when the patch cannot reach the peer range', () => {
    const text = '{"name":"x","peerDependencies":{"a":{},"@bonafide/store-kit":"^0.1.0"}}';
    assert.throws(() => applyVersion(`${text.slice(0, -1)},"version":"0.1.0"}`, '0.2.0'), /patch/);
  });
});

describe('validateRelease', () => {
  it('passes matching manifests', () => {
    assert.deepEqual(validateRelease({ manifests: [kit(), ui()] }), []);
  });

  it('passes a matching tag, including prereleases', () => {
    assert.deepEqual(validateRelease({ manifests: [kit(), ui()], tag: 'v0.2.0' }), []);
    const manifests = [kit('1.0.0-rc.1'), ui('1.0.0-rc.1')];
    assert.deepEqual(validateRelease({ manifests, tag: 'v1.0.0-rc.1' }), []);
  });

  it('reports differing versions', () => {
    const errors = validateRelease({ manifests: [kit('0.2.0'), ui('0.3.0', '^0.2.0')] });
    assert.deepEqual(errors, [`Versions differ: ${STORE_KIT} 0.2.0, ${STORE_UI} 0.3.0`]);
  });

  it('reports a peer range that is not exactly ^version', () => {
    for (const peer of ['^0.1.0', '>=0.2.0', '0.2.0']) {
      const [error] = validateRelease({ manifests: [kit(), ui('0.2.0', peer)] });
      assert.match(error, /peer on/);
    }
    const [error] = validateRelease({ manifests: [kit(), { ...ui(), peerDependencies: {} }] });
    assert.match(error, /peer on/);
  });

  it('reports a tag mismatch, an unprefixed tag and an empty tag', () => {
    for (const tag of ['v0.2.1', '0.2.0', '']) {
      const [error] = validateRelease({ manifests: [kit(), ui()], tag });
      assert.match(error, /does not match version/);
    }
  });

  it('reports an invalid version', () => {
    const errors = validateRelease({ manifests: [kit('0.2'), ui('0.2')] });
    assert.match(errors[0], /invalid version/);
  });

  it('reports a missing package', () => {
    assert.equal(validateRelease({ manifests: [kit()] }).length, 1);
  });

  it('rejects the pre-0.12.0 name @bonafide/winery-ui', () => {
    const errors = validateRelease({
      manifests: [kit(), { ...ui(), name: '@bonafide/winery-ui' }],
    });
    assert.deepEqual(errors, [`Expected manifests for ${STORE_KIT} and ${STORE_UI}`]);
  });

  it('rejects the pre-0.14.0 name @bonafide/storefront-kit', () => {
    const errors = validateRelease({
      manifests: [{ ...kit(), name: '@bonafide/storefront-kit' }, ui()],
    });
    assert.deepEqual(errors, [`Expected manifests for ${STORE_KIT} and ${STORE_UI}`]);
  });

  it('reports a manifest npm would not publish from this repository', () => {
    const { publishConfig: _dropped, ...noAccess } = ui();
    const [error] = validateRelease({ manifests: [kit(), noAccess] });
    assert.match(error, /publishConfig.access/);
  });
});

describe('validatePublishManifest', () => {
  it('passes a scoped, public manifest with the repository URL', () => {
    assert.deepEqual(validatePublishManifest(kit()), []);
  });

  it('rejects a name outside the @bonafide scope', () => {
    for (const name of ['@pretty-good/storefront-kit', 'store-kit', '@bonafide-x/kit']) {
      const [error] = validatePublishManifest({ ...kit(), name });
      assert.match(error, /not in the @bonafide scope/);
    }
  });

  it('rejects a missing or different repository URL', () => {
    for (const repository of [
      undefined,
      'pretty-bonafide/winery-kit',
      { type: 'git', url: 'https://github.com/pretty-bonafide/winery-kit' },
      { type: 'git', url: 'git+https://github.com/pretty-bonafide/winery-kit' },
      { type: 'git', url: 'git+https://github.com/Pretty-Good-Inc/winery-kit.git' },
    ]) {
      const [error] = validatePublishManifest({ ...kit(), repository });
      assert.match(error, /repository.url/);
    }
  });

  it('rejects publishConfig without public access', () => {
    for (const publishConfig of [undefined, {}, { access: 'restricted' }]) {
      const [error] = validatePublishManifest({ ...kit(), publishConfig });
      assert.match(error, /publishConfig.access must be "public"/);
    }
  });

  it('reports every problem at once', () => {
    assert.equal(validatePublishManifest({ name: 'x', version: '0.2.0' }).length, 3);
  });
});

describe('validateTarballEntries', () => {
  const manifest = {
    name: STORE_KIT,
    exports: {
      './cart': { types: './dist/cart/index.d.ts', default: './dist/cart/index.js' },
    },
  };
  const good = [
    'package/package.json',
    'package/LICENSE',
    'package/dist/cart/index.js',
    'package/dist/cart/index.d.ts',
  ];

  it('accepts a complete tarball', () => {
    assert.deepEqual(validateTarballEntries({ entries: good, manifest }), []);
  });

  it('reports each missing required file', () => {
    for (const [file, message] of [
      ['package/LICENSE', /missing LICENSE/],
      ['package/package.json', /missing package.json/],
      ['package/dist/cart/index.js', /export target dist\/cart\/index.js/],
    ]) {
      const entries = good.filter((entry) => entry !== file);
      assert.match(validateTarballEntries({ entries, manifest }).join('\n'), message);
    }
  });

  it('reports a tarball with no dist', () => {
    const entries = ['package/package.json', 'package/LICENSE'];
    assert.match(validateTarballEntries({ entries, manifest }).join('\n'), /missing dist/);
  });

  for (const file of [
    'package/src/cart/index.ts',
    'package/stories/Cart.stories.tsx',
    'package/tsconfig.json',
    'package/dist/cart/index.test.js',
    'package/dist/Cart.stories.js',
    'package/dist/__tests__/helper.js',
  ]) {
    it(`rejects ${file}`, () => {
      const errors = validateTarballEntries({ entries: [...good, file], manifest });
      assert.match(errors.join('\n'), new RegExp(file.replace('package/', '')));
    });
  }

  it('rejects entries outside the package directory', () => {
    const errors = validateTarballEntries({ entries: [...good, 'other/file'], manifest });
    assert.match(errors[0], /unexpected entry/);
  });
});

describe('findUnresolvableSpecifiers', () => {
  it('finds extensionless relative imports, exports and dynamic imports', () => {
    const source = `import a from './a';\nexport * from "../b";\nconst c = import('./c');\nimport './d';`;
    assert.deepEqual(findUnresolvableSpecifiers(source), ['./a', '../b', './c', './d']);
  });

  it('ignores resolvable and bare specifiers', () => {
    const source = `import a from './a.js';\nimport b from 'react';\nexport * from '../c/index.js';`;
    assert.deepEqual(findUnresolvableSpecifiers(source), []);
  });
});

describe('asset naming', () => {
  it('matches the pnpm pack tarball name', () => {
    assert.equal(tarballName(STORE_KIT, '0.2.0'), 'bonafide-store-kit-0.2.0.tgz');
  });

  it('lists tarballs and the checksum file', () => {
    assert.deepEqual(releaseAssetNames([kit(), ui()]), [
      'bonafide-store-kit-0.2.0.tgz',
      'bonafide-store-ui-0.2.0.tgz',
      'SHA256SUMS',
    ]);
  });

  it('formats checksums for sha256sum -c, sorted by file', () => {
    const digests = [
      { file: 'b.tgz', sha256: '22' },
      { file: 'a.tgz', sha256: '11' },
    ];
    assert.equal(formatSha256Sums(digests), '11  a.tgz\n22  b.tgz\n');
  });
});

describe('releaseCreateArgs', () => {
  it('builds a stable release', () => {
    assert.deepEqual(releaseCreateArgs({ tag: 'v0.2.0', assetPaths: ['/a.tgz', '/SHA256SUMS'] }), [
      'release',
      'create',
      'v0.2.0',
      '/a.tgz',
      '/SHA256SUMS',
      '--title',
      'v0.2.0',
      '--generate-notes',
      '--verify-tag',
    ]);
  });

  it('marks a hyphenated tag as a prerelease', () => {
    assert.equal(isPrereleaseTag('v1.0.0-rc.1'), true);
    assert.equal(isPrereleaseTag('v1.0.0'), false);
    const args = releaseCreateArgs({ tag: 'v1.0.0-rc.1', assetPaths: [] });
    assert.equal(args.at(-1), '--prerelease');
  });
});

describe('publishOrder', () => {
  it('puts store-kit before the store-ui that peers on it, in either input order', () => {
    for (const manifests of [
      [kit(), ui()],
      [ui(), kit()],
    ]) {
      assert.deepEqual(
        publishOrder(manifests).map(({ name }) => name),
        [STORE_KIT, STORE_UI],
      );
    }
  });

  it('follows dependencies as well as peers, and ignores packages outside the release', () => {
    const a = { name: '@bonafide/a', dependencies: { '@bonafide/b': '^1.0.0', react: '^19.0.0' } };
    const b = { name: '@bonafide/b', peerDependencies: { zod: '^4.0.0' } };
    assert.deepEqual(
      publishOrder([a, b]).map(({ name }) => name),
      ['@bonafide/b', '@bonafide/a'],
    );
  });

  it('ignores devDependencies', () => {
    const a = { name: '@bonafide/a', devDependencies: { '@bonafide/b': 'file:../b' } };
    const b = { name: '@bonafide/b' };
    assert.deepEqual(
      publishOrder([a, b]).map(({ name }) => name),
      ['@bonafide/a', '@bonafide/b'],
    );
  });

  it('throws on a cycle', () => {
    const a = { name: '@bonafide/a', peerDependencies: { '@bonafide/b': '^1.0.0' } };
    const b = { name: '@bonafide/b', dependencies: { '@bonafide/a': '^1.0.0' } };
    assert.throws(() => publishOrder([a, b]), /cycle/);
  });
});

describe('npm view', () => {
  it("asks for one exact version's integrity, and for the latest dist-tag, as JSON", () => {
    assert.deepEqual(npmIntegrityViewArgs(STORE_KIT, '0.14.0'), [
      'view',
      '@bonafide/store-kit@0.14.0',
      'dist.integrity',
      '--json',
    ]);
    assert.deepEqual(npmLatestViewArgs(STORE_KIT), [
      'view',
      '@bonafide/store-kit',
      'dist-tags.latest',
      '--json',
    ]);
  });

  it('formats an integrity the way npm records it', () => {
    assert.equal(integrityFor('abc+/=='), 'sha512-abc+/==');
  });
});

describe('parseNpmView', () => {
  it('reads a JSON value as found', () => {
    assert.deepEqual(parseNpmView({ status: 0, stdout: '"sha512-x=="\n' }), {
      state: 'found',
      value: 'sha512-x==',
    });
  });

  it('reads E404 as missing, for an unknown package or an unknown version', () => {
    for (const summary of ['Not Found - GET https://registry.npmjs.org/x', 'No match found']) {
      const stdout = JSON.stringify({ error: { code: 'E404', summary, detail: '' } });
      const stderr = 'npm error code E404\n';
      assert.deepEqual(parseNpmView({ status: 1, stdout, stderr }), { state: 'missing' });
    }
  });

  it('reads an empty answer with exit 0 as missing', () => {
    assert.deepEqual(parseNpmView({ status: 0, stdout: '' }), { state: 'missing' });
  });

  it('treats any other failure as an error, never as missing', () => {
    const cases = [
      {
        status: 1,
        stdout: JSON.stringify({ error: { code: 'ECONNREFUSED', summary: 'connect refused' } }),
        message: /ECONNREFUSED: connect refused/,
      },
      {
        status: 1,
        stdout: JSON.stringify({ error: { code: 'E500', summary: 'Internal Server Error' } }),
        message: /E500/,
      },
      { status: 1, stdout: '', stderr: 'npm error code E401\n', message: /E401/ },
      { status: null, stdout: '', stderr: '', message: /npm view failed/ },
      { status: 0, stdout: 'not json', message: /unexpected npm view output/ },
    ];
    for (const { message, ...result } of cases) {
      const parsed = parseNpmView(result);
      assert.equal(parsed.state, 'error');
      assert.match(parsed.message, message);
    }
  });
});

describe('compareVersions', () => {
  for (const [a, b, expected] of [
    ['0.11.0', '0.11.0', 0],
    ['0.11.1', '0.12.0', -1],
    ['0.12.0', '0.11.9', 1],
    ['0.10.0', '0.9.1', 1],
    ['1.0.0', '1.0.0-rc.1', 1],
    ['1.0.0-rc.1', '1.0.0', -1],
    ['1.0.0-rc.2', '1.0.0-rc.10', -1],
    ['1.0.0-alpha', '1.0.0-alpha.1', -1],
    ['1.0.0-alpha.1', '1.0.0-alpha.beta', -1],
    ['1.0.0-beta', '1.0.0-alpha', 1],
  ]) {
    it(`compares ${a} with ${b}`, () => assert.equal(compareVersions(a, b), expected));
  }

  it('throws on something that is not a version', () => {
    assert.throws(() => compareVersions('latest', '1.0.0'), /Cannot compare/);
  });
});

describe('planNpmPublish', () => {
  const name = STORE_KIT;
  const local = 'sha512-local==';
  const found = (value) => ({ state: 'found', value });
  const missing = { state: 'missing' };
  const plan = (version, published, latest = missing) =>
    planNpmPublish({ name, version, localIntegrity: local, published, latest });

  it('skips a version npm holds with the same bytes', () => {
    assert.deepEqual(plan('0.11.0', found(local), found('0.11.0')), { action: 'skip' });
  });

  it('refuses a version npm holds with different bytes, naming both', () => {
    const result = plan('0.11.0', found('sha512-other=='), found('0.11.0'));
    assert.equal(result.action, 'error');
    assert.match(result.message, /different bytes/);
    assert.match(result.message, /sha512-other==/);
    assert.match(result.message, /sha512-local==/);
  });

  it('in a dry run, skips a version npm holds with different bytes, with a warning', () => {
    const result = planNpmPublish({
      name,
      version: '0.11.0',
      localIntegrity: local,
      published: found('sha512-other=='),
      latest: found('0.11.0'),
      dryRun: true,
    });
    assert.equal(result.action, 'skip');
    assert.match(result.warning, /different bytes/);
  });

  it('publishes a version npm does not have', () => {
    assert.deepEqual(plan('0.11.0', missing, missing), { action: 'publish' });
    assert.deepEqual(plan('0.12.0', missing, found('0.11.0')), { action: 'publish' });
  });

  it('refuses a stable version lower than latest', () => {
    const result = plan('0.11.1', missing, found('0.12.0'));
    assert.equal(result.action, 'error');
    assert.match(result.message, /lower than @bonafide\/store-kit@0.12.0/);
  });

  it('publishes a prerelease below latest, since it goes to the next dist-tag', () => {
    assert.deepEqual(plan('0.12.1-rc.1', missing, found('0.13.0')), { action: 'publish' });
  });

  it('stops on a registry error in either view', () => {
    const error = { state: 'error', message: 'npm view failed (exit 1): E401: nope' };
    for (const result of [plan('0.11.0', error), plan('0.11.0', missing, error)]) {
      assert.equal(result.action, 'error');
      assert.match(result.message, /E401/);
    }
  });

  it('stops on an unexpected latest dist-tag', () => {
    assert.equal(plan('0.11.0', missing, found(['0.11.0'])).action, 'error');
  });
});

describe('npmPublishArgs', () => {
  it('publishes a tarball with public access', () => {
    assert.deepEqual(npmPublishArgs({ tarballPath: '/out/a.tgz', version: '0.11.0' }), [
      'publish',
      '/out/a.tgz',
      '--access',
      'public',
    ]);
  });

  it('tags a prerelease next, so it never becomes latest', () => {
    const args = npmPublishArgs({ tarballPath: '/out/a.tgz', version: '1.0.0-rc.1' });
    assert.deepEqual(args.slice(-2), ['--tag', 'next']);
  });

  it('rejects a relative path, which npm would read as a GitHub repository', () => {
    for (const tarballPath of ['release-artifacts/a.tgz', './a.tgz', 'a.tgz']) {
      assert.throws(() => npmPublishArgs({ tarballPath, version: '0.11.0' }), /absolute/);
    }
  });

  it('adds --dry-run', () => {
    const args = npmPublishArgs({ tarballPath: '/out/a.tgz', version: '0.11.0', dryRun: true });
    assert.equal(args.at(-1), '--dry-run');
  });
});
