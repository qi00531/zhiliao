import { build } from 'esbuild'
import { cp, rm, writeFile } from 'node:fs/promises'

await rm('release/runtime', { recursive: true, force: true })
const { metafile } = await build({
  metafile: true,
  entryPoints: ['desktop/backend.mjs'], outfile: 'release/runtime/backend.mjs',
  bundle: true, platform: 'node', packages: 'external', format: 'esm',
})
await cp('server/db/migrations', 'release/runtime/migrations', { recursive: true })

const packages = Object.values(metafile.outputs).flatMap(output =>
  output.imports.filter(entry => entry.external && !entry.path.startsWith('node:')).map(entry => entry.path))
await writeFile('release/runtime-packages.json', JSON.stringify([...new Set(packages)]))
