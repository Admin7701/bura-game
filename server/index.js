import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: process.env.CLIENT_ORIGIN?.split(',') || '*', methods: ['GET', 'POST'] }
});
app.get('/health', (_req, res) => res.json({ ok: true, app: 'bura_game_app' }));

const roomHistory = new Map();
const MAX_MESSAGES = 100;
const clean = (value, max) => String(value ?? '').replace(/[<>]/g, '').trim().slice(0, max);

io.on('connection', (socket) => {
  socket.on('room:join', ({ room, name } = {}) => {
    const roomId = clean(room || 'BURA-1', 24).toUpperCase();
    const playerName = clean(name || 'Игрок', 20) || 'Игрок';
    if (!roomId) return;
    for (const joined of socket.rooms) if (joined !== socket.id) socket.leave(joined);
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.playerName = playerName;
    if (!roomHistory.has(roomId)) roomHistory.set(roomId, []);
    socket.emit('chat:history', roomHistory.get(roomId));
    io.to(roomId).emit('room:players', { count: io.sockets.adapter.rooms.get(roomId)?.size || 0 });
    socket.to(roomId).emit('chat:message', {
      id: crypto.randomUUID(), name: 'BURA', text: playerName + ' присоединился(ась) к комнате', system: true,
      time: new Date().toISOString()
    });
  });

  socket.on('chat:send', ({ text } = {}) => {
    const roomId = socket.data.roomId;
    const messageText = clean(text, 500);
    if (!roomId || !messageText) return;
    const message = {
      id: crypto.randomUUID(), name: socket.data.playerName || 'Игрок',
      text: messageText, system: false, time: new Date().toISOString()
    };
    const history = roomHistory.get(roomId) || [];
    history.push(message);
    if (history.length > MAX_MESSAGES) history.splice(0, history.length - MAX_MESSAGES);
    roomHistory.set(roomId, history);
    io.to(roomId).emit('chat:message', message);
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (roomId) io.to(roomId).emit('room:players', { count: io.sockets.adapter.rooms.get(roomId)?.size || 0 });
  });
});

const port = Number(process.env.PORT || 3001);
httpServer.listen(port, '0.0.0.0', () => console.log('BURA server listening on ' + port));