import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

export const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing env var ${k}`);
  return v;
};

initializeApp({ credential: cert(JSON.parse(need('FIREBASE_SERVICE_ACCOUNT'))) });
export const db = getFirestore();

export type GeminiSearchResult = { text: string; sources: { title: string; url: string }[]; queries: string[] };

/** Gemini call with Google Search grounding. `schema` also asks for JSON output. `modelOverride` lets the caller retry on an older model. */
export async function geminiSearch(prompt: string, schema?: object, modelOverride?: string): Promise<GeminiSearchResult> {
  const model = modelOverride || process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
  const generationConfig: Record<string, unknown> = { temperature: 0.1 };
  if (schema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = schema;
  }
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': need('GEMINI_API_KEY') },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig,
      }),
    });
    if (r.ok) {
      const j: any = await r.json();
      const cand = j.candidates?.[0];
      const text = (cand?.content?.parts ?? []).map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('');
      if (!text.trim()) throw new Error('Gemini search returned no text');
      const meta = cand?.groundingMetadata ?? {};
      const queries: string[] = Array.isArray(meta.webSearchQueries)
        ? meta.webSearchQueries.filter((q: unknown): q is string => typeof q === 'string')
        : [];
      const seen = new Set<string>();
      const sources: { title: string; url: string }[] = [];
      for (const c of Array.isArray(meta.groundingChunks) ? meta.groundingChunks : []) {
        const url = c?.web?.uri;
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
        seen.add(url);
        const rawTitle = c?.web?.title;
        let host = 'source';
        try {
          host = new URL(url).hostname.replace(/^www\./, '');
        } catch {}
        sources.push({ title: typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : host, url });
      }
      return { text, sources: sources.slice(0, 8), queries };
    }
    const status = r.status;
    const body = (await r.text()).slice(0, 220);
    const fail = (msg: string) => Object.assign(status === 429 ? new Transient(msg) : new Error(msg), { status });
    // A free-tier refusal (429) does not get better with retries; the caller can try another model.
    if (status === 429) throw fail(`Gemini search 429 on ${model}: ${body}`);
    if (!TRANSIENT.has(status)) throw fail(`Gemini search ${status} on ${model}: ${body}`);
    if (attempt >= 2) throw fail(`Gemini search ${status} on ${model}: busy even after 3 tries, will retry next run`);
    await new Promise((ok) => setTimeout(ok, 3000 * 2 ** attempt));
  }
}

/** Gemini said "busy / rate limited" even after retries. Temporary, so callers treat it as a warning, not a failure. */
export class Transient extends Error {}
const TRANSIENT = new Set([429, 500, 502, 503, 504]);

/**
 * One fast Gemini call that must return JSON, for urgent checks. No retries and a short timeout, so a
 * slow AI never holds back a notification. The caller decides what an error means.
 */
export async function geminiQuick(prompt: string, schema: object, timeoutMs = 6000): Promise<any> {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
  const call = (fast: boolean) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': need('GEMINI_API_KEY') },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: schema,
          temperature: 0,
          maxOutputTokens: 1024,
          ...(fast ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  // Thinking off is fastest; if this model rejects that setting, try once without it.
  let r = await call(true);
  if (r.status === 400) r = await call(false);
  if (!r.ok) throw new Error(`Gemini quick ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j: any = await r.json();
  const cand = j.candidates?.[0];
  const text = (cand?.content?.parts ?? []).map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('');
  return JSON.parse(text);
}

/** One Gemini call that must return JSON. Model is overridable because free-tier model names change. */
export async function gemini(prompt: string): Promise<any> {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': need('GEMINI_API_KEY') },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
    });
    if (r.ok) {
      const j: any = await r.json();
      return JSON.parse(j.candidates[0].content.parts[0].text);
    }
    if (!TRANSIENT.has(r.status)) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 300)}`);
    if (attempt >= 3) throw new Transient(`Gemini ${r.status}: busy even after 4 tries, will retry next run`);
    await new Promise((ok) => setTimeout(ok, 3000 * 2 ** attempt)); // 3s, 6s, 12s
  }
}
