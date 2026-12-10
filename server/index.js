import express from 'express';
import { createServer } from 'node:http';
import crypto from 'node:crypto';
import { Server } from 'socket.io';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createGame, playCards, publicGameState } from './game.js';

const { Pool } = pg;
const app = express();
const httpServer = createServer(app);
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_PIN = process.env.ADMIN_PIN;
const TIERS = [20, 40, 70, 100, 200];
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : undefined
});

// Allow the separately hosted web client to call the API from a browser.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const configuredOrigins = (process.env.CLIENT_ORIGIN || '').split(',').map(value => value.trim()).filter(Boolean);
  if (!configuredOrigins.length || !origin || configuredOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', configuredOrigins.length ? (origin || configuredOrigins[0]) : '*');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '32kb' }));
app.get('/health', (_req, res) => res.json({ ok: true, app: 'bura_game_app' }));

async function initDb() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  if (!JWT_SECRET || JWT_SECRET.length < 24) throw new Error('JWT_SECRET must be at least 24 characters');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS players (
      id BIGSERIAL PRIMARY KEY,
      nickname TEXT NOT NULL,
      nickname_key TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS player_balances (
      player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      chips BIGINT NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS player_stats (
      player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      games_played BIGINT NOT NULL DEFAULT 0,
      win_20 BIGINT NOT NULL DEFAULT 0, loss_20 BIGINT NOT NULL DEFAULT 0,
      win_40 BIGINT NOT NULL DEFAULT 0, loss_40 BIGINT NOT NULL DEFAULT 0,
      win_70 BIGINT NOT NULL DEFAULT 0, loss_70 BIGINT NOT NULL DEFAULT 0,
      win_100 BIGINT NOT NULL DEFAULT 0, loss_100 BIGINT NOT NULL DEFAULT 0,
      win_200 BIGINT NOT NULL DEFAULT 0, loss_200 BIGINT NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS chip_ledger (
      id BIGSERIAL PRIMARY KEY,
      player_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
      amount BIGINT NOT NULL,
      kind TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS admin_wallet (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      chips BIGINT NOT NULL DEFAULT 0
    );
    INSERT INTO admin_wallet (id, chips) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;
  `);
}

function makeToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}
function auth(requiredRole) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      if (requiredRole && decoded.role !== requiredRole) return res.status(403).json({ error: 'Рұқсат жоқ' });
      req.auth = decoded;
      next();
    } catch {
      res.status(401).json({ error: 'Қайта кіріңіз' });
    }
  };
}
function clean(value, max) {
  return String(value ?? '').replace(/[<>]/g, '').trim().slice(0, max);
}
function validNickname(value) {
  return /^[\p{L}\p{N}_]{3,20}$/u.test(value);
}
async function profileFor(playerId) {
  const result = await pool.query(
    `SELECT p.id, p.nickname, b.chips, p.created_at
     FROM players p JOIN player_balances b ON b.player_id = p.id WHERE p.id = $1`,
    [playerId]
  );
  return result.rows[0] || null;
}
async function recordLedger(client, playerId, amount, kind, description) {
  await client.query(
    'INSERT INTO chip_ledger (player_id, amount, kind, description) VALUES ($1, $2, $3, $4)',
    [playerId, amount, kind, description]
  );
}

app.post('/api/register', async (req, res) => {
  try {
    const nickname = clean(req.body?.nickname, 20);
    const password = String(req.body?.password ?? '');
    if (!validNickname(nickname)) return res.status(400).json({ error: 'Лақап ат 3–20 таңба болуы керек (әріп, сан немесе _).' });
    if (password.length < 8 || password.length > 72) return res.status(400).json({ error: 'Құпиясөз кемінде 8 таңба болуы керек.' });
    const passwordHash = await bcrypt.hash(password, 12);
    const client = await pool.connect();
    let player;
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        'INSERT INTO players (nickname, nickname_key, password_hash) VALUES ($1, $2, $3) RETURNING id, nickname',
        [nickname, nickname.toLocaleLowerCase(), passwordHash]
      );
      player = inserted.rows[0];
      await client.query('INSERT INTO player_balances (player_id, chips) VALUES ($1, 0)', [player.id]);
      await client.query('INSERT INTO player_stats (player_id) VALUES ($1)', [player.id]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') return res.status(409).json({ error: 'Бұл лақап ат бос емес. Басқасын таңдаңыз.' });
      throw error;
    } finally {
      client.release();
    }
    res.json({ token: makeToken({ playerId: player.id, nickname: player.nickname, role: 'player' }), user: await profileFor(player.id) });
  } catch (error) {
    console.error('register error', error);
    res.status(500).json({ error: 'Тіркелу кезінде қате болды.' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const nickname = clean(req.body?.nickname, 20);
    const password = String(req.body?.password ?? '');
    const result = await pool.query('SELECT id, nickname, password_hash FROM players WHERE nickname_key = $1', [nickname.toLocaleLowerCase()]);
    const player = result.rows[0];
    if (!player || !(await bcrypt.compare(password, player.password_hash))) {
      return res.status(401).json({ error: 'Лақап ат немесе құпиясөз қате.' });
    }
    res.json({ token: makeToken({ playerId: player.id, nickname: player.nickname, role: 'player' }), user: await profileFor(player.id) });
  } catch (error) {
    console.error('login error', error);
    res.status(500).json({ error: 'Кіру кезінде қате болды.' });
  }
});

app.get('/api/me', auth('player'), async (req, res) => {
  try {
    const user = await profileFor(req.auth.playerId);
    if (!user) return res.status(404).json({ error: 'Аккаунт табылмады' });
    res.json({ user });
  } catch {
    res.status(500).json({ error: 'Профильді жүктеу мүмкін болмады' });
  }
});

app.get('/api/stats', async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT p.nickname, s.games_played,
        s.win_20, s.loss_20, s.win_40, s.loss_40,
        s.win_70, s.loss_70, s.win_100, s.loss_100,
        s.win_200, s.loss_200
      FROM players p JOIN player_stats s ON s.player_id = p.id
      ORDER BY s.games_played DESC, p.nickname ASC
    `);
    res.json({ players: result.rows });
  } catch (error) {
    console.error('stats error', error);
    res.status(500).json({ error: 'Статистиканы жүктеу мүмкін болмады' });
  }
});

app.post('/api/admin/login', (req, res) => {
  const pin = String(req.body?.pin ?? '');
  if (!ADMIN_PIN) return res.status(503).json({ error: 'ADMIN_PIN серверде орнатылмаған.' });
  const a = Buffer.from(pin);
  const b = Buffer.from(ADMIN_PIN);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'PIN қате.' });
  res.json({ token: makeToken({ role: 'admin' }) });
});

app.post('/api/admin/chips', auth('admin'), async (req, res) => {
  const nickname = clean(req.body?.nickname, 20);
  const delta = Number(req.body?.delta);
  const reason = clean(req.body?.reason || 'Әкімші түзетуі', 120);
  if (!Number.isSafeInteger(delta) || delta === 0 || Math.abs(delta) > 1000000000) {
    return res.status(400).json({ error: 'Фишка саны бүтін және нөлден өзгеше болуы керек.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT id FROM players WHERE nickname_key = $1 FOR UPDATE', [nickname.toLocaleLowerCase()]);
    if (!found.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Ойыншы табылмады.' });
    }
    const playerId = found.rows[0].id;
    await client.query('UPDATE player_balances SET chips = chips + $1 WHERE player_id = $2', [delta, playerId]);
    await recordLedger(client, playerId, delta, 'admin_adjustment', reason);
    await client.query('COMMIT');
    res.json({ user: await profileFor(playerId) });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('admin adjustment error', error);
    res.status(500).json({ error: 'Фишканы өзгерту мүмкін болмады.' });
  } finally {
    client.release();
  }
});

app.get('/api/admin/summary', auth('admin'), async (_req, res) => {
  try {
    const result = await pool.query('SELECT chips FROM admin_wallet WHERE id = 1');
    res.json({ commissionChips: result.rows[0]?.chips || 0 });
  } catch {
    res.status(500).json({ error: 'Әкімші мәліметін жүктеу мүмкін болмады.' });
  }
});

const roomHistory = new Map();
const roomGames = new Map();
const roomTeamChoices = new Map();
const MAX_MESSAGES = 100;
const allowedOrigins = process.env.CLIENT_ORIGIN?.split(',').map(value => value.trim()).filter(Boolean) || [];
const io = new Server(httpServer, {
  cors: { origin: allowedOrigins.length ? allowedOrigins : '*', methods: ['GET', 'POST'] }
});

io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    const decoded = jwt.verify(String(token || ''), JWT_SECRET);
    if (decoded.role !== 'player') throw new Error('Player account required');
    socket.data.user = decoded;
    next();
  } catch {
    next(new Error('Аккаунтқа қайта кіріңіз.'));
  }
});

function roomPlayers(roomId) {
  const ids = [...(io.sockets.adapter.rooms.get(roomId) || [])];
  return ids.map(id => {
    const socket = io.sockets.sockets.get(id);
    return socket ? { id, name: socket.data.user.nickname, accountId: socket.data.user.playerId } : null;
  }).filter(Boolean);
}
function sendRoomPlayers(roomId) {
  const players = roomPlayers(roomId);
  io.to(roomId).emit('room:players', {
    count: players.length,
    players: players.map(({ id, name }) => ({ id, name })),
    teamChoices: Object.fromEntries(roomTeamChoices.get(roomId) || [])
  });
}
function sendGameState(roomId) {
  const game = roomGames.get(roomId);
  if (!game) return;
  for (const player of game.players) {
    const socket = io.sockets.sockets.get(player.id);
    if (socket) socket.emit('game:state', publicGameState(game, player.id));
  }
}
async function settleGame(game) {
  if (game.accounted || !game.winner || !game.stake) return;
  if (game.players.some(player => !player.accountId)) return;
  if (!TIERS.includes(game.stake)) throw new Error('Invalid chip tier');
  const winColumn = 'win_' + game.stake;
  const lossColumn = 'loss_' + game.stake;
  let winners;
  let losers;
  let totalGross;
  if (game.mode === 'teams') {
    winners = game.players.filter(player => game.teamByPlayer[player.id] === game.winningTeam);
    losers = game.players.filter(player => game.teamByPlayer[player.id] !== game.winningTeam);
    totalGross = Math.max(0, game.teamScores[game.winningTeam] - game.teamScores[1 - game.winningTeam]) * game.stake;
  } else {
    const winner = game.players.find(player => player.id === game.winner);
    winners = [winner];
    losers = game.players.filter(player => player.id !== game.winner);
    totalGross = losers.reduce((sum, player) => sum + Math.max(0, winner.score - player.score) * game.stake, 0);
  }
  const commission = Math.floor(totalGross * 0.07);
  const winnerNet = totalGross - commission;
  const client = await pool.connect();
  const share = (amount, count, index) => Math.floor(amount / count) + (index < amount % count ? 1 : 0);
  try {
    await client.query('BEGIN');
    for (let i = 0; i < winners.length; i++) {
      const player = winners[i];
      const amount = share(winnerNet, winners.length, i);
      await client.query('UPDATE player_balances SET chips = chips + $1 WHERE player_id = $2', [amount, player.accountId]);
      await client.query(`UPDATE player_stats SET games_played = games_played + 1, ${winColumn} = ${winColumn} + $1 WHERE player_id = $2`, [amount, player.accountId]);
      await recordLedger(client, player.accountId, amount, 'game_win', `BURA: ${game.stake} фишка, жеңімпаз командасының үлесі`);
    }
    for (let i = 0; i < losers.length; i++) {
      const player = losers[i];
      const amount = share(totalGross, losers.length, i);
      if (amount > 0) {
        await client.query('UPDATE player_balances SET chips = chips - $1 WHERE player_id = $2', [amount, player.accountId]);
        await client.query(`UPDATE player_stats SET games_played = games_played + 1, ${lossColumn} = ${lossColumn} + $1 WHERE player_id = $2`, [amount, player.accountId]);
        await recordLedger(client, player.accountId, -amount, 'game_loss', `BURA: ${game.stake} фишка, жеңілген ойын`);
      } else {
        await client.query('UPDATE player_stats SET games_played = games_played + 1 WHERE player_id = $1', [player.accountId]);
      }
    }
    await client.query('UPDATE admin_wallet SET chips = chips + $1 WHERE id = 1', [commission]);
    await client.query('COMMIT');
    game.accounted = true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

io.on('connection', (socket) => {
  socket.on('room:join', ({ room } = {}) => {
    const roomId = clean(room || 'BURA-1', 24).toUpperCase();
    if (!roomId) return;
    for (const joined of socket.rooms) if (joined !== socket.id) {
      const oldChoices = roomTeamChoices.get(joined);
      if (oldChoices) { oldChoices.delete(socket.id); if (!oldChoices.size) roomTeamChoices.delete(joined); }
      socket.leave(joined);
      sendRoomPlayers(joined);
    }
    const existingGame = roomGames.get(roomId);
    if (existingGame?.status === 'playing' && !existingGame.players.some(player => player.id === socket.id)) {
      socket.emit('game:error', 'Ойын басталып кетті. Келесі ойынға қосылыңыз.');
      return;
    }
    const currentCount = io.sockets.adapter.rooms.get(roomId)?.size || 0;
    if (currentCount >= 4) {
      socket.emit('game:error', 'Бөлмеде ең көбі 4 ойыншы бола алады.');
      return;
    }
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.playerName = socket.data.user.nickname;
    if (!roomHistory.has(roomId)) roomHistory.set(roomId, []);
    socket.emit('chat:history', roomHistory.get(roomId));
    sendRoomPlayers(roomId);
    socket.to(roomId).emit('chat:message', {
      id: crypto.randomUUID(), name: 'BURA', text: socket.data.playerName + ' бөлмеге қосылды',
      system: true, time: new Date().toISOString()
    });
    sendGameState(roomId);
  });

  socket.on('team:choose', ({ partnerId } = {}) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const players = roomPlayers(roomId);
    if (players.length !== 4) { socket.emit('game:error', 'Командалас таңдау үшін бөлмеде 4 ойыншы болуы керек.'); return; }
    if (!players.some(player => player.id === socket.id) || !players.some(player => player.id === partnerId) || partnerId === socket.id) {
      socket.emit('game:error', 'Өзіңізді емес, бөлмедегі басқа ойыншыны таңдаңыз.'); return;
    }
    if (!roomTeamChoices.has(roomId)) roomTeamChoices.set(roomId, new Map());
    roomTeamChoices.get(roomId).set(socket.id, partnerId);
    sendRoomPlayers(roomId);
  });

  socket.on('game:start', ({ stake, mode = 'solo' } = {}) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const players = roomPlayers(roomId);
    if (roomGames.get(roomId)?.status === 'playing') { socket.emit('game:error', 'Ойын жүріп жатыр. Аяқталған соң жаңа ойынды бастаңыз.'); return; }
    if (players.length < 2 || players.length > 4) {
      socket.emit('game:error', 'Ойынды бастау үшін 2–4 ойыншы керек.');
      return;
    }
    if (!['solo', 'teams'].includes(mode)) { socket.emit('game:error', 'Ойын режимін таңдаңыз.'); return; }
    let teams = [];
    if (mode === 'teams') {
      if (players.length !== 4) { socket.emit('game:error', '2×2 командалық ойынға дәл 4 ойыншы керек.'); return; }
      const choices = roomTeamChoices.get(roomId) || new Map();
      const unmatched = new Set(players.map(player => player.id));
      while (unmatched.size) {
        const playerId = unmatched.values().next().value;
        const partnerId = choices.get(playerId);
        if (!partnerId || choices.get(partnerId) !== playerId || !unmatched.has(partnerId) || partnerId === playerId) {
          socket.emit('game:error', 'Әр ойыншы серіктесін таңдауы керек. Командаластар бір-бірін өзара таңдасын.'); return;
        }
        teams.push([playerId, partnerId]);
        unmatched.delete(playerId); unmatched.delete(partnerId);
      }
    }
    const selectedStake = Number(stake || 20);
    if (!TIERS.includes(selectedStake)) {
      socket.emit('game:error', 'Фишка деңгейін таңдаңыз.');
      return;
    }
    let game;
    try { game = createGame(players, selectedStake, mode, teams); } catch (error) { socket.emit('game:error', error.message); return; }
    roomGames.set(roomId, game);
    roomTeamChoices.delete(roomId);
    sendRoomPlayers(roomId);
    sendGameState(roomId);
    io.to(roomId).emit('chat:message', {
      id: crypto.randomUUID(), name: 'BURA', text: `Ойын басталды: ${mode === 'teams' ? '2×2 командалық режим' : 'жеке режим'}. Бір ұпай құны: ${selectedStake} фишка.`,
      system: true, time: new Date().toISOString()
    });
  });

  socket.on('game:play', async ({ cardIds } = {}) => {
    const roomId = socket.data.roomId;
    const game = roomGames.get(roomId);
    if (!game) { socket.emit('game:error', 'Алдымен ойынды бастаңыз.'); return; }
    try {
      playCards(game, socket.id, cardIds);
      if (game.status === 'finished') await settleGame(game);
      sendGameState(roomId);
      if (game.status === 'finished') {
        io.to(roomId).emit('chat:message', {
          id: crypto.randomUUID(), name: 'BURA',
          text: 'Ойын аяқталды. Фишка нәтижесі есептелді (7% әкімшілік комиссия).',
          system: true, time: new Date().toISOString()
        });
      }
    } catch (error) {
      socket.emit('game:error', error.message || 'Картаны ойнау мүмкін болмады.');
    }
  });

  socket.on('chat:send', ({ text } = {}) => {
    const roomId = socket.data.roomId;
    const messageText = clean(text, 500);
    if (!roomId || !messageText) return;
    const message = {
      id: crypto.randomUUID(), name: socket.data.user.nickname,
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
      const choices = roomTeamChoices.get(roomId);
      if (choices) { choices.delete(socket.id); if (!choices.size) roomTeamChoices.delete(roomId); }
      sendRoomPlayers(roomId);
      const game = roomGames.get(roomId);
      if (game && game.status === 'playing') {
        game.status = 'paused';
        io.to(roomId).emit('game:notice', 'Ойыншы ажыратылды. Ойын уақытша тоқтады.');
      }
    }
  });
});

const port = Number(process.env.PORT || 3001);
initDb().then(() => {
  httpServer.listen(port, '0.0.0.0', () => console.log('BURA server listening on ' + port));
}).catch(error => {
  console.error('BURA startup failed:', error);
  process.exit(1);
});
