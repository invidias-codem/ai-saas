// Parse the existing Code Builder SSE contract without rendering generated HTML.
export async function readBuild(response: Response) {
  if (!response.body) throw new Error('Missing build stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  const files = new Map<string, string>();
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error('Incomplete build');
      size += value.byteLength;
      if (size > 8 * 1024 * 1024) throw new Error('Build too large');
      pending += decoder.decode(value, { stream: true });
      const events = pending.split(/\r?\n\r?\n/);
      pending = events.pop()!;
      for (const event of events) {
        const match = event.match(/^event: ([\w-]+)\r?\ndata: (.+)$/);
        if (!match) continue;
        const data = JSON.parse(match[2]);
        if (match[1] === 'error') throw new Error('Build failed');
        if (match[1] === 'file-generated') {
          const { path, content } = data;
          if (typeof path !== 'string' || typeof content !== 'string' ||
              /[\\:\x00-\x1f]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) {
            throw new Error('Invalid file');
          }
          files.set(path, content);
        }
        if (match[1] === 'done' && files.size) return files;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
