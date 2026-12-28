// Cloudflare Worker that starts the GitHub workflows on time.
// GitHub's own schedule can run hours late, but workflow_dispatch starts within seconds.
// Cron trigger: every 5 minutes. News every 5 min, tracking every 15 min, summary daily at 5 PM Eastern.
// Secret needed: GITHUB_TOKEN (fine-grained token for this repo with "Actions: Read and write").
const NEWS = 'ingest.yml';
const TRACKING = 'tracking.yml';
const SUMMARY = 'summarize.yml';
const EASTERN_TZ = 'America/New_York';
const DEFAULT_REPO = 'KrazyCone/frontline';
const DEFAULT_REF = 'main';
const RETRY_DELAYS_MS = [2000, 5000];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Hour 0-23 in New York, so the summary stays at 5 PM through EST and EDT. */
function easternHour(date) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: EASTERN_TZ, hour: 'numeric', hourCycle: 'h23' }).formatToParts(date);
  return Number(parts.find((p) => p.type === 'hour')?.value);
}

/** Which workflows are due for a cron tick at `scheduledTime` (ms since epoch). */
export function dueWorkflows(scheduledTime = Date.now()) {
  const date = new Date(scheduledTime);
  const minute = date.getUTCMinutes();
  const out = [NEWS];
  if (minute % 15 === 0) out.push(TRACKING);
  if (minute === 0 && easternHour(date) === 17) out.push(SUMMARY);
  return out;
}

/** Start one workflow run. Retries network errors, 429 and 5xx; fail fast on other responses. */
export async function dispatch(env, workflow, fetchImpl = fetch) {
  if (!env.GITHUB_TOKEN) throw new Error('Missing GITHUB_TOKEN secret');
  const repo = env.GITHUB_REPO || DEFAULT_REPO;
  const ref = env.GITHUB_REF || DEFAULT_REF;
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`;
  let lastError;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt) await sleep(RETRY_DELAYS_MS[attempt - 1]);
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GITHUB_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'frontline-scheduler',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref }),
      });
    } catch (e) {
      lastError = e;
      continue;
    }
    if (res.ok) return; // GitHub answers 204 (or 200 with return_run_details)
    const detail = typeof res.text === 'function' ? (await res.text().catch(() => '')).slice(0, 200) : '';
    lastError = new Error(`GitHub ${workflow}: ${res.status}${detail ? ` ${detail}` : ''}`);
    if (res.status !== 429 && res.status < 500) break;
  }
  throw lastError;
}

export async function runScheduled(scheduledTime, env, fetchImpl = fetch) {
  const due = dueWorkflows(scheduledTime);
  const results = await Promise.allSettled(due.map((workflow) => dispatch(env, workflow, fetchImpl)));
  const errors = results.filter((r) => r.status === 'rejected').map((r) => r.reason?.message ?? String(r.reason));
  if (errors.length) throw new Error(errors.join('; '));
}

export default {
  async scheduled(controller, env) {
    await runScheduled(controller.scheduledTime, env);
  },
};
