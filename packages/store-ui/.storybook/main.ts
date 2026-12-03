import type { StorybookConfig } from '@storybook/react-vite';

// Stories live outside `src/` so they are not compiled into `dist` by
// `tsc -p tsconfig.build.json` (which builds `src/`).
//
// They import @bonafide/store-kit by its package name, as src/ does, so the
// stories and the panel share one copy of the kit: one cart store, one session
// store. `dedupe` keeps one React for the same reason (the kit's dist resolves
// React from its own package folder).
const config: StorybookConfig = {
  stories: ['../stories/**/*.stories.@(ts|tsx)'],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
  addons: [],
  core: { disableTelemetry: true },
  viteFinal: (viteConfig) => ({
    ...viteConfig,
    resolve: {
      ...viteConfig.resolve,
      dedupe: [...(viteConfig.resolve?.dedupe ?? []), 'react', 'react-dom'],
    },
  }),
};

export default config;
