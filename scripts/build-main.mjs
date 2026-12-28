import { build } from 'esbuild'
const common = { bundle: true, platform: 'node', target: 'node22', sourcemap: false, external: ['electron', 'better-sqlite3'] }
await build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.js', format: 'cjs' })
await build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/main/preload.js', format: 'cjs' })
console.log('main built')
