// PM2 process file: `pm2 start ecosystem.config.js` keeps the site running, restarts it if it crashes, and uses all CPU cores.
// Zero-downtime updates:  pm2 reload willstech
module.exports = {
  apps: [{
    name: 'willstech',
    cwd: './backend',
    script: 'server.js',
    instances: process.env.WEB_CONCURRENCY || 'max',
    exec_mode: 'cluster',
    max_memory_restart: '700M',
    kill_timeout: 10000,          // matches the graceful shutdown in server.js
    wait_ready: false,
    env: { NODE_ENV: 'production' },
  }],
};
