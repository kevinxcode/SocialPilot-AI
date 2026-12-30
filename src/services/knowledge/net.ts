/** Loopback, private-network and other non-public host names. The URL parser has already normalised odd IP spellings. */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h.includes(':')) return h === '::' || h === '::1' || /^(f[cd]|fe[89ab])/.test(h) || h.startsWith('::ffff:');
  if (/^\d+(\.\d+){3}$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  return !h.includes('.') || /\.(localhost|local|internal|lan|home|test)$/.test(h);
}

/** Aborts after `ms` or together with the caller's signal. (AbortSignal.any does not accept signals of another realm.) */
export function limited(ms: number, signal?: AbortSignal): { signal: AbortSignal; timedOut: () => boolean } {
  const controller = new AbortController();
  const timeout = AbortSignal.timeout(ms);
  timeout.addEventListener('abort', () => controller.abort(), { once: true });
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', () => controller.abort(), { once: true });
  return { signal: controller.signal, timedOut: () => timeout.aborted };
}
