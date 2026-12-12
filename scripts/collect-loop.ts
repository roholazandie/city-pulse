// Calls /api/collect every 10 minutes. Point it at the dev server or a deployment:
//   COLLECT_URL=https://your-app.vercel.app CRON_SECRET=... npm run collect:loop
const url = `${process.env.COLLECT_URL ?? "http://localhost:3000"}/api/collect`;
const every = Number(process.env.COLLECT_EVERY_MIN ?? 10) * 60_000;

async function tick() {
  try {
    const headers: Record<string, string> = {};
    if (process.env.CRON_SECRET) headers.authorization = `Bearer ${process.env.CRON_SECRET}`;
    const res = await fetch(url, { headers });
    console.log(new Date().toLocaleTimeString(), res.status, await res.text());
  } catch (err) {
    console.error(new Date().toLocaleTimeString(), String(err));
  }
}

tick();
setInterval(tick, every);
