// Cloudflare Worker: the clock of the daily Telegram jobs. GitHub's own schedule was hours late (07:00 videos came at
// 16:00), Cloudflare cron triggers run on time. Every hour at :00 (UTC) it checks the time in Zurich and starts the
// GitHub workflows through the API (workflow_dispatch):
//   06:00  video-render.yml  (morning=true: recap of yesterday, POV and race room of today, endless on Mondays; ~20 min)
//   07:00  video-deliver.yml (sends those videos) and daily-players.yml (real players of yesterday)
// Secret GITHUB_TOKEN: fine-grained token for the repository with "Actions: Read and write". Setup: scheduler/README.md.

const REPO = 'sibro73/outski';
const JOBS = {
  6: [['video-render.yml', { type: 'all', morning: 'true' }]],
  7: [['video-deliver.yml', {}], ['daily-players.yml', {}]],
};

export function zurichHour(date) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hourCycle: 'h23' }).format(date));
}

async function dispatch(env, workflow, inputs) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'outski-scheduler',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main', inputs }),
  });
  if (r.status !== 204) throw new Error(`${workflow}: GitHub ${r.status} ${await r.text()}`);
  console.log(`started ${workflow}`);
}

export default {
  async scheduled(event, env, ctx) {
    const jobs = JOBS[zurichHour(new Date(event.scheduledTime))] || [];
    const results = await Promise.allSettled(jobs.map(([w, i]) => dispatch(env, w, i)));
    const failed = results.filter(r => r.status === 'rejected').map(r => r.reason.message);
    if (failed.length) throw new Error(failed.join('; ')); // shows up as an error in the Worker's logs
  },
};
