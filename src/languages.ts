import { fetchText } from './util.js';
import type { LanguageManifest } from './types.js';

const sampleCache = new Map<string, string>();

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
