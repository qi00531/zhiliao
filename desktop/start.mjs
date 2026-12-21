import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
function launch(entry) {
  const result = spawnSync(electron, [entry], { env, stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}

if (process.argv[2] === '--smoke') {
  env.ZH_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'zhiliao-test-'))
  try {
    for (const phase of ['write', 'read']) {
      env.ZH_TEST_PHASE = phase
      launch('desktop/smoke.cjs')
      if (process.exitCode) break
    }
  } finally {
    rmSync(env.ZH_TEST_PROFILE, { recursive: true, force: true })
  }
} else launch('.')
