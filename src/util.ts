// vmuse/util — shared fetch helpers that fail loudly on HTTP errors.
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
