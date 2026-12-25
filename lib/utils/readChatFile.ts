export const MAX_INLINE_DOCUMENT_BYTES = 4 * 1024 * 1024;

function checkActive(signal: AbortSignal) {
  // Some WebKit versions support AbortController but not throwIfAborted().
  if (signal.aborted) throw new DOMException("Read cancelled", "AbortError");
}

function readDataUrl(file: File, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const cancel = () => reader.abort();
    const cleanup = () => signal.removeEventListener("abort", cancel);
    reader.onload = () => {
      cleanup();
      const url = typeof reader.result === "string" ? reader.result : "";
      const comma = url.indexOf(",");
      const data = url.slice(comma + 1);
      const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
      if (comma < 0 || !url.slice(0, comma).endsWith(";base64") ||
          data.length % 4 !== 0 || data.length / 4 * 3 - padding !== file.size ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
        reject(new Error("Incomplete file read"));
        return;
      }
      resolve(data);
    };
    reader.onerror = () => {
      cleanup();
      reject(reader.error);
    };
    reader.onabort = () => {
      cleanup();
      reject(new DOMException("Read cancelled", "AbortError"));
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      reader.readAsDataURL(file);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

/** Retry an unavailable or incomplete data URL once, entirely on the device. */
export async function readInlineChatFile(file: File, signal: AbortSignal): Promise<string> {
  checkActive(signal);
  if (!file.size || file.size > MAX_INLINE_DOCUMENT_BYTES) throw new Error("Invalid inline size");

  try {
    return await readDataUrl(file, signal);
  } catch (error) {
    checkActive(signal);
    if (error instanceof DOMException && ["AbortError", "SecurityError", "NotAllowedError"].includes(error.name)) {
      throw error;
    }
    if (typeof file.arrayBuffer !== "function") throw error;
    const buffer = await file.arrayBuffer();
    checkActive(signal);
    if (buffer.byteLength !== file.size) throw new Error("Incomplete file read");

    // Each full chunk must be a multiple of three bytes so only the last
    // base64 fragment has padding. Bound the number of arguments on mobile.
    const bytes = new Uint8Array(buffer);
    const chunkSize = 3 * 4096;
    const parts: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const chunk = bytes.subarray(offset, offset + chunkSize);
      parts.push(btoa(String.fromCharCode(...chunk)));
    }
    return parts.join("");
  }
}
