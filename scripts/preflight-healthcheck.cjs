'use strict';

// The credential is read only inside the probe process. Never put it in argv.
const secret = process.env.PREFLIGHT_SECRET;
if (!secret) {
  process.exitCode = 1;
} else {
  fetch('http://127.0.0.1:3000/api/preflight', {
    headers: { Authorization: 'Bearer ' + secret },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  }).then(async (response) => {
    process.exitCode = response.status === 200 ? 0 : 1;
    await response.body?.cancel();
  }).catch(() => {
    process.exitCode = 1;
  });
}
