// A site that sells no tickets must ship no event code. The entry points ship
// whole, so none of them may reach `events/` through its imports.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const KIT = resolve(import.meta.dirname, '..');
const UI = resolve(KIT, '../../store-ui/src');

/** Every file `entry` loads, following imports that survive the build. */
function filesLoadedBy(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const source = readFileSync(entry, 'utf8');
  const imports = source.matchAll(/^(?:import|export)\s(?!type\s)[^;]*?from\s+'([^']+)'/gm);
  for (const [, specifier] of imports) {
    if (specifier.startsWith('@bonafide/store-kit/')) {
      const name = specifier.slice('@bonafide/store-kit/'.length);
      const index = join(KIT, name, 'index.ts');
      filesLoadedBy(existsSync(index) ? index : join(KIT, `${name}.ts`), seen);
    } else if (specifier.startsWith('.')) {
      const path = join(dirname(entry), specifier.replace(/\.js$/, ''));
      const file = [`${path}.ts`, `${path}.tsx`].find(existsSync);
      if (!file) throw new Error(`${entry} imports ${specifier}, which is not there`);
      filesLoadedBy(file, seen);
    }
  }
  return seen;
}

const eventFilesIn = (entry: string) =>
  [...filesLoadedBy(entry)].filter((file) => /\/events\//.test(file));

describe('entry points without event code', () => {
  for (const entry of ['cart', 'react', 'pdp', 'analytics', 'storefront-api'])
    it(`@bonafide/store-kit/${entry}`, () => {
      expect(eventFilesIn(join(KIT, entry, 'index.ts'))).toEqual([]);
    });

  it('@bonafide/store-ui', () => {
    expect(eventFilesIn(join(UI, 'index.ts'))).toEqual([]);
  });

  it('finds the event code where it is meant to be', () => {
    const files = eventFilesIn(join(UI, 'events/index.ts'));
    expect(files).toContain(join(UI, 'events/event-tickets-view.tsx'));
    expect(files).toContain(join(KIT, 'events/event-view.ts'));
  });
});
