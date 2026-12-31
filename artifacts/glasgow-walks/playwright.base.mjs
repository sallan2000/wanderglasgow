import { existsSync } from 'node:fs';

// Shared browser launch options for the workspace's Playwright configs.
// WALK_TEST_CHROMIUM overrides the resolved binary; Replit ships one at a fixed path.
export const chromiumLaunchOptions = {
  executablePath: process.env.WALK_TEST_CHROMIUM
    || (existsSync('/repl/tools/bin/chromium') ? '/repl/tools/bin/chromium' : undefined),
  args: ['--no-sandbox'],
};
