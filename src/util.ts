// vmuse/util — shared small utilities (HTTP-error-checked fetches, errors, URLs).
// Without the res.ok check, a 404 returning an HTML body makes r.json() throw a
// generic SyntaxError that masquerades as "invalid JSON".

export async function fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.json() as Promise<T>;
}

export async function fetchText(url: string, init?: RequestInit): Promise<string> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// Strict https:// URL check: reject ASCII whitespace/control characters (which
// WHATWG `new URL()` silently strips) and embedded userinfo credentials.
export function isValidHttpsUrl(raw: string): boolean {
  if (typeof raw !== 'string' || !raw || /[\u0000-\u0020]/.test(raw)) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}
