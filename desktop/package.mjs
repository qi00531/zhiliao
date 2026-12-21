import { execFileSync } from 'node:child_process'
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
  await cp('release/runtime', join(dir, 'release/runtime'), { recursive: true })
  const lock = require('../package-lock.json')
  const dependencies = Object.fromEntries(require('../release/runtime-packages.json').map(name =>
    [name, lock.packages['node_modules/' + name].version]))
  const manifest = { name: 'zhiliao', version, main, dependencies }
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest))
  await cp('package-lock.json', join(dir, 'package-lock.json'))
  execFileSync(process.execPath, [process.env.npm_execpath, 'install', '--ignore-scripts',
    '--prefer-offline', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' })
  await rm(join(dir, 'package-lock.json'))
  const paths = await packager({
    dir, name: 'Zhiliao', out: 'release', overwrite: true, prune: false,
    electronVersion: require('electron/package.json').version,
    electronZipDir: process.env.ELECTRON_ZIP_DIR,
    asar: false,
  })
  console.log(paths)
} finally {
  await rm(dir, { recursive: true, force: true })
}
