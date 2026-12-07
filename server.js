const express = require('express');
const path = require('path');
const { spawn } = require('child_process');

const authRoutes = require('./src/routes/auth');
const musicRoutes = require('./src/routes/music');
const roomRoutes = require('./src/routes/room');
const chatRoutes = require('./src/routes/chat');

const app = express();
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 3456;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
  res.json({ ok: true, app: 'netease-listen-together', port: PORT, pid: process.pid });
});

app.use('/api/auth', authRoutes);
app.use('/api/room', roomRoutes);
app.use('/api', musicRoutes);
app.use('/api', chatRoutes);

app.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log('==================================================');
  console.log(`  服务已就绪: ${url}`);
  console.log('  关闭此窗口即可停止服务');
  console.log('==================================================');
  if (process.env.OPEN_BROWSER === '1') {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  }
});
