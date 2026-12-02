module.exports = {
  apps: [
    {
      name: 'ntpexion-khaothi',
      script: './dist-server/server.js',
      cwd: __dirname,
      // SQLite (better-sqlite3) và kênh thông báo SSE yêu cầu chạy đúng 1 instance duy nhất
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
      },
      time: true,
      merge_logs: true,
    },
  ],
};
