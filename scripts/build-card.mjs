/**
 * Build the served card bundle from the readable source.
 *
 * The integration serves one file from `www/`, so the source in `frontend/` is
 * minified into it. `--check` rebuilds in memory and compares: CI fails when
 * the committed bundle is stale, which is the only way a generated file stays
 * honest in review.
 */
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

const SOURCE = 'frontend/climate-flow-card.js';
const BUNDLE = 'custom_components/climate_flow_scheduler/www/climate-flow-card.js';

const result = await build({
  entryPoints: [SOURCE],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
  write: false,
});

const bundle = result.outputFiles[0].text;
const size = Buffer.byteLength(bundle);
// The entry imports the modules under frontend/lib: the ratio that matters is
// against everything the bundle was built from, not just the entry point.
const sourceSize = Object.values(result.metafile.inputs).reduce((total, input) => total + input.bytes, 0);
const check = process.argv.includes('--check');

if (check) {
  const current = await readFile(BUNDLE, 'utf8').catch(() => '');
  if (current !== bundle) {
    console.error(
      `${BUNDLE} is stale: run "npm run build" and commit the result.\n` +
        `  source: ${SOURCE} (${sourceSize} bytes)\n` +
        `  bundle: ${size} bytes, committed: ${current.length} bytes`,
    );
    process.exit(1);
  }
  console.log(`${BUNDLE} is up to date (${size} bytes, ${Math.round((size / sourceSize) * 100)}% of the source)`);
} else {
  await writeFile(BUNDLE, bundle);
  console.log(`${BUNDLE}: ${size} bytes (${Math.round((size / sourceSize) * 100)}% of the source)`);
}
