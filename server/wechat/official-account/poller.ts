export function createOfficialAccountPoller(options: {
  run(): Promise<unknown>
  intervalMs: number
  onError?: (error: unknown) => void
}) {
  if (options.intervalMs < 10_000 || options.intervalMs > 30_000) throw new Error('invalid_official_account_poll_interval')
  let active: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = true

  async function runOnce() {
    if (active) return active
    active = (async () => {
      try { await options.run() }
      catch (error) { options.onError?.(error) }
      finally { active = null }
    })()
    return active
  }

  function schedule() {
    if (stopped) return
    timer = setTimeout(async () => {
      await runOnce()
      schedule()
    }, options.intervalMs)
    timer.unref()
  }

  function start() {
    if (!stopped) return
    stopped = false
    void runOnce().finally(schedule)
  }

  function stop() {
    stopped = true
    if (timer) clearTimeout(timer)
    timer = null
  }

  return { runOnce, start, stop }
}
