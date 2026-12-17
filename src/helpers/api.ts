import { log } from './utils.js';

export interface ApiRequestOptions {
  // Abort the request if no response is received within this many milliseconds. Without this, a
  // registry or file host that accepts the connection but never responds hangs sync()/install()/
  // clone() forever - there is no other timeout anywhere in the request path.
  timeoutMs?: number;
  // Number of additional attempts after the first, for retryable failures only (see isRetryable).
  retries?: number;
  // Base delay before the first retry; doubles on each subsequent attempt.
  retryDelayMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 300;

// Thrown for a non-2xx HTTP response, as opposed to a network-level failure (DNS, connection
// reset, our own timeout abort) which surfaces as whatever error fetch()/AbortController itself
// throws. Kept as a distinct type (`status` field) so isRetryable() below - and callers that want
// to - can tell "the server answered but refused/failed the request" apart from "we couldn't
// reach a server at all".
export class ApiHttpError extends Error {
  status: number;
  constructor(status: number, statusText: string, url: string) {
    super(`Request failed: ${status} ${statusText} (${url})`);
    this.status = status;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Retries only cover failures that are plausibly transient: network-level errors (including our
// own timeout abort) and 5xx server responses. A 4xx fails identically on every attempt - e.g.
// clone()'s "template not found" or a malformed registry url - so retrying it would only delay
// surfacing a real, permanent error to the caller.
function isRetryable(error: unknown): boolean {
  if (error instanceof ApiHttpError) return error.status >= 500;
  return true;
}

async function apiFetch(url: string, options: ApiRequestOptions = {}): Promise<Response> {
  return apiRequest(url, options, async res => res);
}

// Runs `read` on the response, keeping the abort timer alive until the whole body has been read
// (not just until headers arrive), so a host that sends headers and then stalls can't hang forever.
async function apiRequest<T>(url: string, options: ApiRequestOptions, read: (res: Response) => Promise<T>): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, retries = DEFAULT_RETRIES, retryDelayMs = DEFAULT_RETRY_DELAY_MS } = options;
  log('⤓', url);

  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new ApiHttpError(res.status, res.statusText, url);
      return await read(res);
    } catch (err) {
      const isAbort = Boolean(err) && typeof err === 'object' && (err as { name?: string }).name === 'AbortError';
      const error = isAbort ? new Error(`Request timed out after ${timeoutMs}ms (${url})`) : err;
      if (attempt >= retries || !isRetryable(error)) throw error;
      await delay(retryDelayMs * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function apiBuffer(url: string, options: ApiRequestOptions = {}): Promise<ArrayBuffer> {
  return apiRequest(url, options, res => res.arrayBuffer());
}

// Only the wait for headers is covered by the timeout here - wrap the returned body in
// guardStream() to enforce an idle timeout and size cap while it is read.
// Streams the response body instead of buffering it, so files larger than the 2GB Buffer/
// ArrayBuffer limit can be downloaded. Pair with fileCreateFromStream() to write them to disk.
export async function apiStream(url: string, options?: ApiRequestOptions): Promise<ReadableStream<Uint8Array>> {
  const res = await apiFetch(url, options);
  if (!res.body) throw new Error(`Response contained no body (${url})`);
  return res.body;
}

export async function apiJson(url: string, options: ApiRequestOptions = {}): Promise<any> {
  return apiRequest(url, options, res => res.json());
}

export async function apiText(url: string, options: ApiRequestOptions = {}): Promise<string> {
  return apiRequest(url, options, res => res.text());
}

export interface GuardStreamOptions {
  // Abort if no chunk arrives within this many milliseconds (reset on every chunk).
  idleMs?: number;
  // Abort once more than this many bytes have been received.
  maxBytes?: number;
  url?: string;
  // Called after each chunk with the total number of bytes received so far.
  onData?: (received: number) => void;
}

// Wraps a download body with an idle timeout and a byte cap. The apiFetch() timeout only covers
// the wait for response headers; without this, a host that stalls mid-body hangs forever and one
// that streams without end fills the disk before the hash check can run.
export function guardStream(
  body: ReadableStream<Uint8Array>,
  { idleMs = 30000, maxBytes = Infinity, url = '', onData }: GuardStreamOptions = {},
): ReadableStream<Uint8Array> {
  let received = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      start(controller) {
        timer = setTimeout(() => controller.error(new Error(`Download stalled (${url})`)), idleMs);
      },
      transform(chunk, controller) {
        clearTimeout(timer);
        received += chunk.byteLength;
        if (received > maxBytes) {
          controller.error(new Error(`Download exceeded ${maxBytes} bytes (${url})`));
          return;
        }
        controller.enqueue(chunk);
        onData?.(received);
        timer = setTimeout(() => controller.error(new Error(`Download stalled (${url})`)), idleMs);
      },
      flush() {
        clearTimeout(timer);
      },
    }),
  );
}
