import { packager } from '@electron/packager'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { version, main } = require('../package.json')
const dir = await mkdtemp(join(tmpdir(), 'zhiliao-'))
try {
  await mkdir(join(dir, 'desktop'))
  await cp(main, join(dir, main))
  await cp('dist', join(dir, 'dist'), { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'zhiliao', version, main }))
  const paths = await packager({
    dir, name: 'Zhiliao', out: 'release', overwrite: true, prune: false,
    electronVersion: require('electron/package.json').version,
    electronZipDir: process.env.ELECTRON_ZIP_DIR,
    asar: true,
  })
  console.log(paths)
} finally {
  await rm(dir, { recursive: true, force: true })
}
