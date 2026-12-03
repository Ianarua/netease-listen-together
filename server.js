const express = require('express');
const path = require('path');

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
  console.log(`NetEase Listen-Together Web Controller running at http://${HOST}:${PORT}`);
});
