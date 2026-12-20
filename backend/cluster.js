// cluster.js — use every CPU core on a single server.
//
//   npm run start:cluster            (WEB_CONCURRENCY=4 npm run start:cluster to choose the number of workers)
//
// Node runs one thread per process, so a 4-core server running plain `node server.js` uses 1 core. This starts one copy of
// the site per core, shares port 4000 between them, replaces any worker that crashes, and shuts down gracefully on SIGTERM.
// Run the database migration ONCE before starting (npm run migrate): the workers do not migrate.
const cluster = require('cluster');
const os = require('os');

if (cluster.isPrimary) {
  const n = Math.max(1, Number(process.env.WEB_CONCURRENCY) || Math.min(os.availableParallelism ? os.availableParallelism() : os.cpus().length, 8));
  console.log(`[cluster] starting ${n} worker(s)`);
  let stopping = false; const recent = [];
  const spawn = () => cluster.fork();
  for (let i = 0; i < n; i++) spawn();
  cluster.on('exit', (w, code, sig) => {
    if (stopping) return;
    console.error(`[cluster] worker ${w.process.pid} exited (${sig || code}); starting a new one`);
    // If workers keep dying straight away something is badly wrong: stop instead of looping forever.
    const now = Date.now(); recent.push(now); while (recent.length && now - recent[0] > 60000) recent.shift();
    if (recent.length > n * 5) { console.error('[cluster] too many crashes in a minute, giving up'); process.exit(1); }
    setTimeout(spawn, 1000);
  });
  const stop = (sig) => { if (stopping) return; stopping = true; console.log(`[cluster] ${sig}: stopping workers`); Object.values(cluster.workers).forEach((w) => w.process.kill('SIGTERM')); setTimeout(() => process.exit(0), 12000).unref(); };
  ['SIGTERM', 'SIGINT'].forEach((s) => process.on(s, () => stop(s)));
  cluster.on('exit', () => { if (stopping && !Object.keys(cluster.workers).length) process.exit(0); });
} else {
  require('./server');
}
