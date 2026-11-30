/**
 * The whole of an error, as a log line can carry it (spec 193, research R-22 item 7).
 *
 * `JSON.stringify(error)` answers `{}`, and `error.message` alone drops what an operator needs:
 * Meilisearch's own `error` object of a failed task (`message`, `code`, `type`, `link`), the index
 * and the task, the HTTP response of a refused request (`MeilisearchApiError.cause` is the
 * response body), the network error under an unreachable host, and every member of an
 * `AggregateError`. This keeps each of them, recursively, and drops nothing but credentials: an
 * `authorization` value anywhere in the structure (a request's headers under a timed-out
 * request's `cause`) is replaced, so the API key never reaches a log.
 *
 * Matched by property, never by class: the module holds no value import of the client's error
 * types, and a second copy of a class would make `instanceof` answer wrong.
 */

const MAX_DEPTH = 5;

/** Fields an error of this module, the Meilisearch client or Node may carry, kept when present. */
const ERROR_FIELDS = [
  'what',
  'status',
  'taskUid',
  'indexUid',
  'meilisearchCode',
  'meilisearchError',
  'timeoutMs',
  'moduleId',
  'code',
  'errno',
  'syscall',
  'address',
  'port',
] as const;

export type ErrorDetail = Record<string, unknown>;

export function describeSearchError(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error)) return redact(error, depth);
  const out: ErrorDetail = { name: error.name, message: error.message, stack: error.stack };
  const fields = error as unknown as Record<string, unknown>;
  for (const field of ERROR_FIELDS) {
    if (fields[field] !== undefined) out[field] = redact(fields[field], depth + 1);
  }
  const response = fields['response'];
  if (response !== null && typeof response === 'object') {
    const r = response as { status?: unknown; statusText?: unknown; url?: unknown };
    out['response'] = { status: r.status, statusText: r.statusText, url: r.url };
  }
  if (error.cause !== undefined) {
    out['cause'] = depth < MAX_DEPTH ? describeSearchError(error.cause, depth + 1) : String(error.cause);
  }
  if (error instanceof AggregateError) {
    out['errors'] = error.errors.map((member: unknown) =>
      depth < MAX_DEPTH ? describeSearchError(member, depth + 1) : String(member),
    );
  }
  return out;
}

/**
 * The fields every failure line of the index sync carries at its top level, from the error (or,
 * for a batch of several failed tasks, its first member): where it happened and what Meilisearch
 * said, beside the full {@link describeSearchError} under `error`.
 */
export function searchErrorFields(error: unknown): {
  indexUid: unknown;
  taskUid: unknown;
  meilisearchError: unknown;
  cause: unknown;
  error: unknown;
} {
  const first =
    error instanceof AggregateError && error.errors.length > 0 ? (error.errors[0] as unknown) : error;
  const fields = (first !== null && typeof first === 'object' ? first : {}) as Record<string, unknown>;
  const cause = first instanceof Error ? first.cause : undefined;
  return {
    indexUid: fields['indexUid'] ?? null,
    taskUid: fields['taskUid'] ?? null,
    meilisearchError: fields['meilisearchError'] ?? null,
    cause: cause === undefined ? null : cause instanceof Error ? describeSearchError(cause) : redact(cause, 0),
    error: describeSearchError(error),
  };
}

function redact(value: unknown, depth: number): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_DEPTH) return '[nested too deep]';
  if (value instanceof Error) return describeSearchError(value, depth);
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) {
    // A `Headers`, a `Response`, a signal: not plain data, and a `Headers` carries the key.
    return `[${(value as { constructor?: { name?: string } }).constructor?.name ?? 'object'}]`;
  }
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = key.toLowerCase() === 'authorization' ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}
