import { useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';

type Message = { id: string; name: string; text: string; system?: boolean; time: string };
type Card = { id: string; suit: string; rank: string; points: number };
type User = { id: number | string; nickname: string; chips: string | number; created_at?: string };
type StatsRow = {
  nickname: string; games_played: string | number;
  win_20: string | number; loss_20: string | number;
  win_40: string | number; loss_40: string | number;
  win_70: string | number; loss_70: string | number;
  win_100: string | number; loss_100: string | number;
  win_200: string | number; loss_200: string | number;
};
type GameState = {
  status: 'playing' | 'finished' | 'paused';
  viewerId: string;
  stake: number;
  mode: 'solo' | 'teams';
  teams: { id: number; players: string[]; score: number }[];
  myTeam: number | null;
  winningTeam: number | null;
  players: { id: string; name: string; score: number }[];
  hand: Card[];
  opponentCards: number;
  opponents: { id: string; name: string; score: number; cardsCount: number }[];
  turnName: string;
  pendingPlays: { playerId: string; playerName: string; cards: Card[] }[];
  deckCount: number;
  trump: string;
  trumpCard: Card;
  turn: string;
  myTurn: boolean;
  pendingCount: number;
  pendingCards: Card[];
  pendingPlayerName: string;
  lastResult: { winnerId: string; winnerName: string; points: number; cards: Card[] } | null;
  winner: string | null;
};

const API_URL = import.meta.env.VITE_SERVER_URL || 'https://bura-game-backend-2026.onrender.com';
const TIERS = [20, 40, 70, 100, 200];

async function api(path: string, token?: string, body?: unknown) {
  const response = await fetch(API_URL + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Сервер қатесі');
  return data;
}
const numberText = (value: string | number) => Number(value || 0).toLocaleString('ru-RU');

export default function App() {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('register');
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState(localStorage.getItem('bura-token') || '');
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [room, setRoom] = useState(new URLSearchParams(location.search).get('room') || 'BURA-1');
  const [joined, setJoined] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [players, setPlayers] = useState(1);
  const [roomMembers, setRoomMembers] = useState<{ id: string; name: string }[]>([]);
  const [teamChoices, setTeamChoices] = useState<Record<string, string>>({});
  const [partnerChoice, setPartnerChoice] = useState('');
  const [gameMode, setGameMode] = useState<'solo' | 'teams'>('solo');
  const [game, setGame] = useState<GameState | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [gameError, setGameError] = useState('');
  const [chatOpen, setChatOpen] = useState(true);
  const [connection, setConnection] = useState('Подключение…');
  const [stake, setStake] = useState(20);
  const [stats, setStats] = useState<StatsRow[]>([]);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminPin, setAdminPin] = useState('');
  const [adminToken, setAdminToken] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminNickname, setAdminNickname] = useState('');
  const [adminDelta, setAdminDelta] = useState('100');
  const [adminReason, setAdminReason] = useState('Әкімші берген фишка');
  const [commission, setCommission] = useState(0);
  const [adminBusy, setAdminBusy] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const socketUrl = useMemo(() => API_URL, []);

  const refreshStats = async () => {
    try { const data = await api('/api/stats'); setStats(data.players || []); } catch { /* stats can retry later */ }
  };
  const refreshProfile = async (activeToken = token) => {
    if (!activeToken) return;
    try { const data = await api('/api/me', activeToken); setUser(data.user); } catch { /* token may have expired */ }
  };

  useEffect(() => {
    if (!token) { setUser(null); return; }
    localStorage.setItem('bura-token', token);
    refreshProfile(token);
    refreshStats();
  }, [token]);

  useEffect(() => { refreshStats(); }, []);

  useEffect(() => {
    if (!token) return;
    const socket = io(socketUrl, { transports: ['websocket', 'polling'], auth: { token } });
    socketRef.current = socket;
    socket.on('connect', () => setConnection('Онлайн'));
    socket.on('connect_error', () => setConnection('Кіруді тексеріңіз'));
    socket.on('disconnect', () => setConnection('Байланыс жоқ'));
    socket.on('chat:history', (history: Message[]) => setMessages(history));
    socket.on('chat:message', (message: Message) => setMessages(prev => [...prev, message].slice(-100)));
    socket.on('room:players', ({ count, players: members = [], teamChoices: choices = {} }: { count: number; players?: { id: string; name: string }[]; teamChoices?: Record<string, string> }) => { setPlayers(count); setRoomMembers(members); setTeamChoices(choices); });
    socket.on('game:state', (state: GameState) => {
      setGame(state); setSelected([]); setGameError('');
      if (state.status === 'finished') { refreshProfile(token); refreshStats(); }
    });
    socket.on('game:error', (message: string) => setGameError(message));
    socket.on('game:notice', (message: string) => setGameError(message));
    return () => { socket.disconnect(); socketRef.current = null; };
  }, [socketUrl, token]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, chatOpen]);

  const submitAuth = async (event: React.FormEvent) => {
    event.preventDefault(); setAuthError(''); setAuthBusy(true);
    try {
      const data = await api(authMode === 'register' ? '/api/register' : '/api/login', undefined, { nickname, password });
      setUser(data.user); setToken(data.token); localStorage.setItem('bura-token', data.token); setPassword('');
    } catch (error) { setAuthError(error instanceof Error ? error.message : 'Қате болды'); }
    finally { setAuthBusy(false); }
  };
  const logout = () => {
    socketRef.current?.disconnect();
    localStorage.removeItem('bura-token');
    setToken(''); setUser(null); setJoined(false); setGame(null); setMessages([]);
    setAdminToken(''); setAdminOpen(false);
  };
  const joinRoom = () => {
    const safeRoom = room.trim().toUpperCase().slice(0, 24) || 'BURA-1';
    setRoom(safeRoom);
    socketRef.current?.emit('room:join', { room: safeRoom });
    setJoined(true);
    const url = new URL(window.location.href); url.searchParams.set('room', safeRoom); history.replaceState({}, '', url);
  };
  const sendMessage = (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !joined) return;
    socketRef.current?.emit('chat:send', { text }); setDraft('');
  };
  const toggleCard = (card: Card) => {
    setGameError('');
    if (selected.includes(card.id)) { setSelected(selected.filter(id => id !== card.id)); return; }
    const selectedCards = game?.hand.filter(item => selected.includes(item.id)) || [];
    if (!game?.pendingCount && selectedCards.length && selectedCards[0].suit !== card.suit) {
      setGameError('Бірінші жүрісте бір ғана масть таңдаңыз. Жауапта козырьмен араластыруға болады.'); return;
    }
    const max = game?.pendingCount || Math.min(5, game?.opponentCards || 0);
    if (selected.length >= max) { setGameError('Картаның ең көп саны таңдалды.'); return; }
    setSelected([...selected, card.id]);
  };
  const playCards = () => {
    if (!game || !selected.length) return;
    socketRef.current?.emit('game:play', { cardIds: selected });
  };
  const invite = async () => {
    const link = window.location.origin + '?room=' + encodeURIComponent(room);
    try { await navigator.clipboard.writeText(link); alert('Шақыру сілтемесі көшірілді!'); }
    catch { alert(link); }
  };
  const adminLogin = async (event: React.FormEvent) => {
    event.preventDefault(); setAdminError(''); setAdminBusy(true);
    try {
      const data = await api('/api/admin/login', undefined, { pin: adminPin });
      setAdminToken(data.token); setAdminPin('');
      const summary = await api('/api/admin/summary', data.token);
      setCommission(Number(summary.commissionChips || 0));
    } catch (error) { setAdminError(error instanceof Error ? error.message : 'Қате PIN'); }
    finally { setAdminBusy(false); }
  };
  const adjustChips = async (event: React.FormEvent) => {
    event.preventDefault(); setAdminError(''); setAdminBusy(true);
    try {
      const data = await api('/api/admin/chips', adminToken, {
        nickname: adminNickname, delta: Number(adminDelta), reason: adminReason
      });
      if (user && String(data.user.id) === String(user.id)) setUser(data.user);
      await refreshStats();
      setAdminError('Фишка балансы жаңартылды.');
    } catch (error) { setAdminError(error instanceof Error ? error.message : 'Қате болды'); }
    finally { setAdminBusy(false); }
  };

  if (!token || !user) {
    return <main className="app-shell">
      <header className="topbar"><div className="brand"><span className="brand-mark">B</span><div><b>BURA</b><small>КАРТОЧНАЯ ИГРА</small></div></div></header>
      <section className="join-card auth-card">
        <div className="eyebrow">BURA GAME · АККАУНТ</div>
        <h1>{authMode === 'register' ? <>Тіркелу<br/><em>және ойнау.</em></> : <>Қайта<br/><em>қош келдіңіз.</em></>}</h1>
        <p>Бір лақап ат пен құпиясөз арқылы кіріңіз. Профиль мен ойын статистикасы сақталады.</p>
        <form onSubmit={submitAuth}>
          <label>ЛАҚАП АТ<input value={nickname} onChange={e => setNickname(e.target.value)} minLength={3} maxLength={20} autoComplete="username" placeholder="Мысалы, Arman_7" required /></label>
          <label>ҚҰПИЯСӨЗ<input type="password" value={password} onChange={e => setPassword(e.target.value)} minLength={8} maxLength={72} autoComplete={authMode === 'register' ? 'new-password' : 'current-password'} placeholder="Кемінде 8 таңба" required /></label>
          {authError && <p className="game-error">{authError}</p>}
          <button className="primary wide" disabled={authBusy}>{authBusy ? 'Күтіңіз…' : authMode === 'register' ? 'АККАУНТ АШУ →' : 'КІРУ →'}</button>
        </form>
        <button className="text-button" onClick={() => { setAuthMode(authMode === 'register' ? 'login' : 'register'); setAuthError(''); }}>
          {authMode === 'register' ? 'Аккаунтыңыз бар ма? Кіру' : 'Жаңа ойыншысыз ба? Тіркелу'}
        </button>
        <small className="hint">Құпиясөз шифрланған түрде сақталады. Оны ешкімге бермеңіз.</small>
      </section>
      <footer>BURA GAME <span>·</span> PLAY TOGETHER</footer>
    </main>;
  }

  const opponents = game?.opponents || [];
  const myRoomPlayerId = roomMembers.find(member => member.name === user.nickname)?.id || '';

  return <main className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">B</span><div><b>BURA</b><small>КАРТОЧНАЯ ИГРА</small></div></div><div className="status"><i className={connection === 'Онлайн' ? 'dot online' : 'dot'} />{connection}</div></header>
    <section className="profile-strip">
      <div><b>{user.nickname}</b><small>СІЗДІҢ ФИШКА БАЛАНСЫ</small></div>
      <strong>{numberText(user.chips)} <span>фишка</span></strong>
      <button className="text-button logout-button" onClick={logout}>Шығу</button>
    </section>
    <section className="stats-panel">
      <div className="panel-title"><div><b>Ойыншылар статистикасы</b><small>Барлық ойыншыға ашық · баланс көрсетілмейді</small></div><button className="outline" onClick={refreshStats}>Жаңарту</button></div>
      <div className="stats-scroll"><table className="stats-table">
        <thead><tr><th>Ойыншы</th><th>20</th><th>40</th><th>70</th><th>100</th><th>200</th></tr></thead>
        <tbody>{stats.length === 0 ? <tr><td colSpan={6}>Әзірге статистика жоқ</td></tr> : stats.map(row => <tr key={row.nickname}>
          <td><b>{row.nickname}</b><small>{numberText(row.games_played)} ойын</small></td>
          {TIERS.map(tier => <td key={tier}><span className="win-stat">+{numberText(row['win_' + tier as keyof StatsRow] as string | number)}</span><span className="loss-stat">−{numberText(row['loss_' + tier as keyof StatsRow] as string | number)}</span></td>)}
        </tr>)}</tbody>
      </table></div>
      <small className="stats-legend">Әр бағанда: жеңіс фишкасы / жеңіліс фишкасы. Бұл — ақшаға айырбасталмайтын ойын ұпайлары.</small>
    </section>
    <section className="admin-access">
      <button className="text-button" onClick={() => setAdminOpen(v => !v)}>{adminOpen ? 'Әкімші панелін жабу −' : 'Әкімші панелі +'}</button>
      {adminOpen && <div className="admin-box">
        {!adminToken ? <form onSubmit={adminLogin}>
          <label>ӘКІМШІ PIN<input type="password" value={adminPin} onChange={e => setAdminPin(e.target.value)} placeholder="Құпия PIN" required /></label>
          <button className="primary" disabled={adminBusy}>КІРУ</button>
        </form> : <>
          <div className="admin-summary">Әкімшілік комиссия қоры: <b>{numberText(commission)} фишка</b></div>
          <form onSubmit={adjustChips}>
            <label>ОЙЫНШЫ ЛАҚАП АТЫ<input value={adminNickname} onChange={e => setAdminNickname(e.target.value)} placeholder="Nickname" required /></label>
            <label>ҚОСУ / АЛУ ФИШКАСЫ (+ немесе −)<input type="number" value={adminDelta} onChange={e => setAdminDelta(e.target.value)} required /></label>
            <label>СЕБЕБІ<input value={adminReason} onChange={e => setAdminReason(e.target.value)} maxLength={120} /></label>
            <button className="primary" disabled={adminBusy}>БАЛАНСТЫ ӨЗГЕРТУ</button>
          </form>
        </>}
        {adminError && <p className={adminError.includes('жаңартылды') ? 'success-note' : 'game-error'}>{adminError}</p>}
      </div>}
    </section>
    {!joined ? <section className="join-card"><div className="eyebrow">ОЙЫНҒА ҚОСЫЛУ</div><h1>Время играть<br/><em>в BURA.</em></h1><p>Создай комнату или присоединись к друзьям. Играйте компанией до четырёх человек и общайтесь в общем чате.</p><label>КОД КОМНАТЫ<input value={room} onChange={e => setRoom(e.target.value.toUpperCase())} maxLength={24}/></label><button className="primary wide" onClick={joinRoom}>КОМНАТАҒА КІРУ <span>→</span></button><small className="hint">Бірдей бөлме коды — ортақ үстел мен чат.</small></section> :
    <><section className="game-head"><div><div className="eyebrow">ИГРОВАЯ КОМНАТА</div><h1>{room}</h1><p><span className="online-text">● {players} в комнате</span> · До 4 игроков</p></div><button className="outline" onClick={invite}>Пригласить ↗</button></section>
    <section className="table-area">
      {!game || game.status === 'paused' ? <div className="start-panel"><div className="table-logo">BURA</div><p>{players < 2 ? 'Ожидаем игроков…' : '2–4 ойыншы бөлмеде. Ойынды бастауға болады!'}</p><label className="stake-label">ОЙЫН РЕЖИМІ<select value={gameMode} onChange={e => setGameMode(e.target.value as 'solo' | 'teams')}><option value="solo">Жеке ойын (2–4 адам)</option><option value="teams">2×2 командалық ойын</option></select></label>
        {gameMode === 'teams' && <div className="team-lobby"><b>КОМАНДАЛАС ТАҢДАУ</b><small>4 ойыншы жиналған соң әркім өз серіктесін таңдайды. Командаластар бір-бірін өзара таңдауы керек.</small>
          {roomMembers.filter(member => member.id !== socketRef.current?.id).map(member => <label key={member.id} className="team-choice"><span>{member.name}</span><button type="button" className={teamChoices[myRoomPlayerId] === member.id ? 'primary' : 'outline'} onClick={() => { socketRef.current?.emit('team:choose', { partnerId: member.id }); }}>{teamChoices[member.id] === myRoomPlayerId ? 'СІЗДІ ТАҢДАДЫ' : (teamChoices[myRoomPlayerId] === member.id ? 'ТАҢДАЛДЫ ✓' : 'ТАҢДАУ')}</button></label>)}
          {roomMembers.length < 4 && <small>Қазір {roomMembers.length}/4 ойыншы. Тағы ойыншы күтіңіз.</small>}
        </div>}
        <label className="stake-label">БІР ҰПАЙ ҚҰНЫ<select value={stake} onChange={e => setStake(Number(e.target.value))}>{TIERS.map(value => <option key={value} value={value}>{value} фишка</option>)}</select></label><button className="primary" disabled={players < 2 || players > 4 || (gameMode === 'teams' && players !== 4)} onClick={() => { setGameError(''); socketRef.current?.emit('game:start', { stake, mode: gameMode }); }}>НАЧАТЬ ИГРУ</button></div> :
      <>
        <div className="game-meta"><span>{game.mode === 'teams' ? 'КОМАНДЫ 2×2' : 'ЖЕКЕ ОЙЫН'}</span><span>КОЛОДА <b>{game.deckCount}</b></span><span>КОЗЫРЬ <b className="trump">{game.trumpCard.rank}{game.trump}</b></span><span>ҰПАЙ <b>{game.stake} фишка</b></span></div>
        <div className="opponent-list">{opponents.map(opponent => <div className="opponent" key={opponent.id}><div className="avatar">{opponent.name.slice(0,1).toUpperCase()}</div><div><b>{opponent.name}</b><small>{opponent.cardsCount} карт · {opponent.score} очков</small></div><span className="opponent-count">▰ {opponent.cardsCount}</span></div>)}</div>
        {game.mode === 'teams' && <div className="team-summary">{game.teams.map(team => <div key={team.id} className={team.id === game.myTeam ? 'my-team' : ''}><b>Команда {team.id + 1}</b><span>{team.players.join(' + ')}</span><strong>{team.score} ұпай</strong></div>)}</div>}
        <div className="felt"><div className="table-logo">BURA</div><div className="table-sub">{game.myTurn ? 'ВАШ ХОД' : 'ХОД: ' + game.turnName}</div>
          <div className="played">{game.pendingCards.length ? game.pendingCards.map(card => <div className={'table-card ' + ('♥♦'.includes(card.suit) ? 'red' : '')} key={card.id}><b>{card.rank}</b>{card.suit}</div>) : <div className="empty-card">?</div>}</div>
          {game.pendingCount > 0 && <div className="table-sub">{game.pendingPlayerName} уже выложил(а) {game.pendingCount} карт.</div>}
          <div className="score">{game.mode === 'teams' ? <>КОМАНДА ЕСЕБІ <b>{game.teams.map(team => team.score).join(' : ')}</b></> : <>СЧЁТ <b>{game.players.map(p => p.score).join(' : ')}</b></>}</div>
        </div>
        {game.lastResult && <div className="round-result">Последний ход: <b>{game.lastResult.winnerName}</b> забирает {game.lastResult.points} очков.</div>}
        {game.status === 'finished' && <><div className="finish-banner">ИГРА ОКОНЧЕНА · {game.mode === 'teams' ? 'Команда ' + (Number(game.winningTeam) + 1) : (game.players.find(p => p.id === game.winner)?.name || 'Победитель')} победил(а)!</div><button className="primary play-button" onClick={() => { setGame(null); socketRef.current?.emit('game:start', { stake, mode: gameMode }); }}>НОВАЯ ИГРА</button></>}
        <div className="hand-title">ВАШИ КАРТЫ <span>{game.hand.length} карт</span></div>
        <div className="hand">{game.hand.map(card => <button key={card.id} disabled={!game.myTurn || game.status !== 'playing'} onClick={() => toggleCard(card)} className={'playing-card ' + ('♥♦'.includes(card.suit) ? 'red' : '') + (selected.includes(card.id) ? ' chosen' : '')}><b>{card.rank}</b><span>{card.suit}</span><small>{card.rank}<br/>{card.suit}</small></button>)}</div>
        <button className="primary play-button" onClick={playCards} disabled={!game.myTurn || game.status !== 'playing' || selected.length === 0 || (game.pendingCount > 0 && selected.length !== game.pendingCount)}>{game.pendingCount ? 'ОТВЕТИТЬ КАРТАМИ' : 'СЫГРАТЬ КАРТЫ'}</button>
        <p className="demo-note">{game.pendingCount ? 'Жауапта дәл сондай санды картаны таңдаңыз. Козырь мен басқа мастьтарды араластыруға болады.' : 'Бірінші жүрісте бір мастьтағы карталарды таңдаңыз.'} После каждого раунда все игроки добирают карты до пяти.</p>
      </>}
      {gameError && <p className="game-error">{gameError}</p>}
    </section>
    <section className={'chat-panel ' + (chatOpen ? 'expanded' : 'collapsed')}><button className="chat-heading" onClick={() => setChatOpen(v => !v)}><span><b>Общий чат</b><small>{players} участн. · сообщения видны всем в комнате</small></span><span className="chat-toggle">{chatOpen ? '−' : '+'}</span></button>{chatOpen && <><div className="messages">{messages.length === 0 && <div className="chat-empty">Пока тихо. Напишите первое сообщение 👋</div>}{messages.map(msg => <div className={'message ' + (msg.system ? 'system-message' : '')} key={msg.id}>{!msg.system && <b>{msg.name}</b>}<p>{msg.text}</p><time>{new Date(msg.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></div>)}<div ref={endRef}/></div><form className="chat-form" onSubmit={sendMessage}><input value={draft} onChange={e => setDraft(e.target.value)} maxLength={500} placeholder="Написать сообщение…"/><button type="submit" disabled={!draft.trim()} aria-label="Отправить">➤</button></form></>}</section></>}
    <footer>BURA GAME <span>·</span> PLAY TOGETHER</footer>
  </main>;
}
