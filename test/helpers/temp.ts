// Temp-directory cleanup for tests.
//
// On Windows a child process that has just been killed can keep a handle on its
// temp directory (observed: the ACP kill-tree suite flaked once under
// full-suite concurrency with EPERM on `rmSync` after a 1 s retry budget).
//
// `rmSync({ maxRetries })` is not enough here: Node only applies that retry to
// a subset of errors, and an EPERM raised while unlinking a locked file inside
// the tree surfaces immediately (measured: ~250 ms despite maxRetries: 100).
// So the retry is driven explicitly below.
//
// Residue that is STILL locked after the budget is tolerated on Windows only:
// %TEMP% residue is harmless and the OS reclaims it, while failing the suite in
// teardown would hide whether the assertions actually passed. On other
// platforms the error is rethrown — there it always means a real leak.
import { rmSync } from 'node:fs'

const IS_WIN = process.platform === 'win32'
const ATTEMPTS = IS_WIN ? 20 : 1
const RETRYABLE = new Set(['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES'])

function sleepSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    // SharedArrayBuffer unavailable (hardened runtime) — busy-wait instead.
    const end = Date.now() + ms
    while (Date.now() < end) { /* spin */ }
  }
}

export function removeTempDir(dir: string): void {
  let lastErr: unknown
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      return
    } catch (e) {
      lastErr = e
      const code = (e as NodeJS.ErrnoException)?.code
      if (code === undefined || !RETRYABLE.has(code)) throw e
      sleepSync(50 * (attempt + 1))
    }
  }
  if (!IS_WIN) throw lastErr
}
