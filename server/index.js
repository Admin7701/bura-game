import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { createGame, playCards, publicGameState } from './game.js';

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: process.env.CLIENT_ORIGIN?.split(',') || '*', methods: ['GET', 'POST'] }
});
app.get('/health', (_req, res) => res.json({ ok: true, app: 'bura_game_app' }));

const roomHistory = new Map();
const roomGames = new Map();
const MAX_MESSAGES = 100;
const clean = (value, max) => String(value ?? '').replace(/[<>]/g, '').trim().slice(0, max);

function roomPlayers(roomId) {
  const ids = [...(io.sockets.adapter.rooms.get(roomId) || [])];
  return ids.map(id => {
    const socket = io.sockets.sockets.get(id);
    return socket ? { id, name: socket.data.playerName || 'Игрок' } : null;
  }).filter(Boolean);
}
function sendGameState(roomId) {
  const game = roomGames.get(roomId);
  if (!game) return;
  for (const player of game.players) {
    const socket = io.sockets.sockets.get(player.id);
    if (socket) socket.emit('game:state', publicGameState(game, player.id));
  }
}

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
    sendGameState(roomId);
  });

  socket.on('game:start', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const players = roomPlayers(roomId);
    if (players.length !== 2) {
      socket.emit('game:error', 'Для начала игры нужны ровно два игрока.');
      return;
    }
    roomGames.set(roomId, createGame(players));
    sendGameState(roomId);
    io.to(roomId).emit('chat:message', {
      id: crypto.randomUUID(), name: 'BURA', text: 'Игра началась! Козырь открыт автоматически.',
      system: true, time: new Date().toISOString()
    });
  });

  socket.on('game:play', ({ cardIds } = {}) => {
    const roomId = socket.data.roomId;
    const game = roomGames.get(roomId);
    if (!game) { socket.emit('game:error', 'Сначала начните игру.'); return; }
    try {
      playCards(game, socket.id, cardIds);
      sendGameState(roomId);
    } catch (error) {
      socket.emit('game:error', error.message || 'Не удалось сыграть карты');
    }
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
    if (roomId) {
      io.to(roomId).emit('room:players', { count: io.sockets.adapter.rooms.get(roomId)?.size || 0 });
      const game = roomGames.get(roomId);
      if (game && game.status === 'playing') {
        game.status = 'paused';
        io.to(roomId).emit('game:notice', 'Один из игроков отключился. Игра приостановлена.');
      }
    }
  });
});

const port = Number(process.env.PORT || 3001);
httpServer.listen(port, '0.0.0.0', () => console.log('BURA server listening on ' + port));
