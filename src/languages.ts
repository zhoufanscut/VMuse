import { fetchJson, fetchText } from './util.js';
import type { LanguageManifest } from './types.js';

const sampleCache = new Map<string, string>();

function isLanguageManifest(m: unknown): m is LanguageManifest {
  if (!m || typeof m !== 'object') return false;
  const rec = m as Record<string, unknown>;
  return typeof rec.id === 'string' && !!rec.id
    && typeof rec.label === 'string' && !!rec.label
    && typeof rec.shikiLang === 'string' && !!rec.shikiLang
    && typeof rec.sample === 'string' && !!rec.sample;
}

// Manifests are fetched in parallel. A missing/malformed one is dropped with a
// console.error — it must never take the whole app down.
export async function loadLanguageManifests(ids: readonly string[]): Promise<LanguageManifest[]> {
  const settled = await Promise.allSettled(
    ids.map(id => fetchJson(`./data/languages/${id}.json`)),
  );
  const results: LanguageManifest[] = [];
  settled.forEach((r, i) => {
    if (r.status === 'rejected') {
      console.error(r.reason);
    } else if (!isLanguageManifest(r.value)) {
      console.error(`vmuse: ignoring malformed manifest data/languages/${ids[i]}.json`);
    } else {
      results.push(r.value);
    }
  });
  return results;
}

// Manifest's sample field stores "data/samples/python.txt" (no ./ prefix).
// Prepend './' so the fetch works on GH Pages project sites.
// Cache by manifest.id — don't re-fetch on tab re-activation. A failed fetch
// throws (nothing is cached) so the preview can say what went wrong instead
// of silently rendering an empty block.
export async function loadSample(manifest: LanguageManifest): Promise<string> {
  const cached = sampleCache.get(manifest.id);
  if (cached !== undefined) {
    return cached;
  }
  const text = await fetchText('./' + manifest.sample);
  sampleCache.set(manifest.id, text);
  return text;
}
