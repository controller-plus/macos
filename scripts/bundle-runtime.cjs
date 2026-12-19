// Use esbuild's JavaScript API: npm may replace bin/esbuild with a native executable.
const esbuild = require('esbuild');
esbuild.buildSync({
  entryPoints: [process.argv[2]], outfile: process.argv[3], bundle: true,
  format: 'cjs', platform: 'node', target: 'node22',
  external: ['bufferutil', 'utf-8-validate'], logLevel: 'warning',
});
