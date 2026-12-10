// Bundles the Electron main process and preload script into dist-electron/ (CommonJS).
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

// "Sign in with GitHub" (electron/github.ts) needs the client ID of a GitHub OAuth App with
// Enable Device Flow ticked: from GITHUB_CLIENT_ID, else "githubOAuthClientId" in package.json.
// (A client ID is public; there is no client secret in the app.)
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const githubClientId = process.env.GITHUB_CLIENT_ID || pkg.githubOAuthClientId || '';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  minify: true,
  external: ['electron', 'electron-updater'],
  logLevel: 'info',
  define: { __GITHUB_CLIENT_ID__: JSON.stringify(githubClientId) },
};

await Promise.all([
  build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.cjs' }),
  build({ ...common, entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.cjs' }),
]);
