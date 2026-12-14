/**
 * Browser module requests shared by the DSH 0.3 web runtime.
 *
 * Verified against DSH 0.3.0-rc.2. The baseline is made of the shell's static
 * module table (`@deepseek-ai/cordis`, `zod`, `@deepseek-ai/dsh-client-store`),
 * the module ids provided by the `ui-react` row, and the immediately loaded
 * `ui-slots` / `ui-primitives` / `ui-dockkit` rows whose `/client` entries are
 * the historical shared value exception. A drift makes the client-module
 * loader throw "require(...) missed the module table" at runtime: the build
 * externalizes exactly this set for browser bundles (`scripts/build.mjs`), and
 * the package checker rejects browser imports outside it
 * (`scripts/check-packages.mjs`).
 */
export const CLIENT_EXTERNALS = [
  '@deepseek-ai/cordis',
  'zod',
  '@deepseek-ai/dsh-client-store',
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-ui-slots/client',
  '@deepseek-ai/dsh-client-ui-primitives/client',
  '@deepseek-ai/dsh-client-ui-dockkit/client',
]
