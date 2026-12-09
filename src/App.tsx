import { useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';

type Message = { id: string; name: string; text: string; system?: boolean; time: string };
type Card = { id: string; suit: string; rank: string; points: number };
type GameState = {
  status: 'playing' | 'finished' | 'paused';
  viewerId: string;
  players: { id: string; name: string; score: number }[];
  hand: Card[];
  opponentCards: number;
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

export default function App() {
  const [name, setName] = useState(localStorage.getItem('bura-name') || 'Игрок');
  const [room, setRoom] = useState(new URLSearchParams(location.search).get('room') || 'BURA-1');
  const [joined, setJoined] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [players, setPlayers] = useState(1);
  const [game, setGame] = useState<GameState | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [gameError, setGameError] = useState('');
  const [chatOpen, setChatOpen] = useState(true);
  const [connection, setConnection] = useState('Подключение…');
  const socketRef = useRef<Socket | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const socketUrl = useMemo(() => import.meta.env.VITE_SERVER_URL || window.location.origin, []);

  useEffect(() => {
    const socket = io(socketUrl, { transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    socket.on('connect', () => setConnection('Онлайн'));
    socket.on('disconnect', () => setConnection('Нет соединения'));
    socket.on('chat:history', (history: Message[]) => setMessages(history));
    socket.on('chat:message', (message: Message) => setMessages(prev => [...prev, message].slice(-100)));
    socket.on('room:players', ({ count }: { count: number }) => setPlayers(count));
    socket.on('game:state', (state: GameState) => { setGame(state); setSelected([]); setGameError(''); });
    socket.on('game:error', (message: string) => setGameError(message));
    socket.on('game:notice', (message: string) => setGameError(message));
    return () => { socket.disconnect(); socketRef.current = null; };
  }, [socketUrl]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, chatOpen]);

  const joinRoom = () => {
    const safeName = name.trim().slice(0, 20) || 'Игрок';
    const safeRoom = room.trim().toUpperCase().slice(0, 24) || 'BURA-1';
    setName(safeName); setRoom(safeRoom); localStorage.setItem('bura-name', safeName);
    socketRef.current?.emit('room:join', { room: safeRoom, name: safeName });
    setJoined(true);
    const url = new URL(window.location.href); url.searchParams.set('room', safeRoom); history.replaceState({}, '', url);
  };
  const sendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !joined) return;
    socketRef.current?.emit('chat:send', { text });
    setDraft('');
  };
  const toggleCard = (card: Card) => {
    setGameError('');
    if (selected.includes(card.id)) {
      setSelected(selected.filter(id => id !== card.id));
      return;
    }
    const selectedCards = game?.hand.filter(item => selected.includes(item.id)) || [];
    // The opening play must be one suit. A response may combine trump and other suits.
    if (!game?.pendingCount && selectedCards.length && selectedCards[0].suit !== card.suit) {
      setGameError('Бірінші жүрісте бір ғана масть таңдаңыз. Жауапта козырьмен араластыруға болады.');
      return;
    }
    const max = game?.pendingCount || Math.min(5, game?.opponentCards || 0);
    if (selected.length >= max) {
      setGameError('Выбрано максимальное количество карт для этого хода.');
      return;
    }
    setSelected([...selected, card.id]);
  };
  const playCards = () => {
    if (!game || !selected.length) return;
    socketRef.current?.emit('game:play', { cardIds: selected });
  };
  const invite = async () => {
    const link = window.location.origin + '?room=' + encodeURIComponent(room);
    try { await navigator.clipboard.writeText(link); alert('Ссылка на комнату скопирована!'); }
    catch { alert(link); }
  };

  const opponent = game?.players.find(player => player.id !== game.viewerId);

  return <main className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">B</span><div><b>BURA</b><small>КАРТОЧНАЯ ИГРА</small></div></div><div className="status"><i className={connection === 'Онлайн' ? 'dot online' : 'dot'} />{connection}</div></header>
    {!joined ? <section className="join-card"><div className="eyebrow">ДОБРО ПОЖАЛОВАТЬ</div><h1>Время играть<br/><em>в BURA.</em></h1><p>Создай комнату или присоединись к друзьям. Играйте вдвоём и общайтесь в общем чате.</p><label>ТВОЁ ИМЯ<input value={name} onChange={e => setName(e.target.value)} maxLength={20} placeholder="Например, Арман"/></label><label>КОД КОМНАТЫ<input value={room} onChange={e => setRoom(e.target.value.toUpperCase())} maxLength={24}/></label><button className="primary wide" onClick={joinRoom}>Войти в комнату <span>→</span></button><small className="hint">Одинаковый код комнаты — общий стол и общий чат.</small></section> :
    <><section className="game-head"><div><div className="eyebrow">ИГРОВАЯ КОМНАТА</div><h1>{room}</h1><p><span className="online-text">● {players} в комнате</span> · Игра для двух игроков</p></div><button className="outline" onClick={invite}>Пригласить ↗</button></section>
    <section className="table-area">
      {!game || game.status === 'paused' ? <div className="start-panel"><div className="table-logo">BURA</div><p>{players < 2 ? 'Ожидаем второго игрока…' : 'Оба игрока в комнате. Можно начинать!'}</p><button className="primary" disabled={players !== 2} onClick={() => { setGameError(''); socketRef.current?.emit('game:start'); }}>НАЧАТЬ ИГРУ</button></div> :
      <>
        <div className="game-meta"><span>КОЛОДА <b>{game.deckCount}</b></span><span>КОЗЫРЬ <b className="trump">{game.trumpCard.rank}{game.trump}</b></span></div>
        <div className="opponent"><div className="avatar">{(opponent?.name || 'И').slice(0,1).toUpperCase()}</div><div><b>{opponent?.name || 'Соперник'}</b><small>{game.opponentCards} карт · {opponent?.score || 0} очков</small></div><span className="opponent-count">▰ {game.opponentCards}</span></div>
        <div className="felt"><div className="table-logo">BURA</div><div className="table-sub">{game.myTurn ? 'ВАШ ХОД' : 'ХОД СОПЕРНИКА'}</div>
          <div className="played">{game.pendingCards.length ? game.pendingCards.map(card => <div className={'table-card ' + ('♥♦'.includes(card.suit) ? 'red' : '')} key={card.id}><b>{card.rank}</b>{card.suit}</div>) : <div className="empty-card">?</div>}</div>
          {game.pendingCount > 0 && <div className="table-sub">{game.pendingPlayerName} уже выложил(а) {game.pendingCount} карт.</div>}
          <div className="score">СЧЁТ <b>{game.players.map(p => p.score).join(' : ')}</b></div>
        </div>
        {game.lastResult && <div className="round-result">Последний ход: <b>{game.lastResult.winnerName}</b> забирает {game.lastResult.points} очков.</div>}
        {game.status === 'finished' && <div className="finish-banner">ИГРА ОКОНЧЕНА · {game.players.find(p => p.id === game.winner)?.name || 'Победитель'} победил(а)!</div>}
        <div className="hand-title">ВАШИ КАРТЫ <span>{game.hand.length} карт</span></div>
        <div className="hand">{game.hand.map(card => <button key={card.id} disabled={!game.myTurn || game.status !== 'playing'} onClick={() => toggleCard(card)} className={'playing-card ' + ('♥♦'.includes(card.suit) ? 'red' : '') + (selected.includes(card.id) ? ' chosen' : '')}><b>{card.rank}</b><span>{card.suit}</span><small>{card.rank}<br/>{card.suit}</small></button>)}</div>
        <button className="primary play-button" onClick={playCards} disabled={!game.myTurn || game.status !== 'playing' || selected.length === 0 || (game.pendingCount > 0 && selected.length !== game.pendingCount)}>{game.pendingCount ? 'ОТВЕТИТЬ КАРТАМИ' : 'СЫГРАТЬ КАРТЫ'}</button>
        <p className="demo-note">{game.pendingCount ? 'Жауапта дәл сондай санды картаны таңдаңыз. Козырь мен басқа мастьтарды араластыруға болады.' : 'Бірінші жүрісте бір мастьтағы карталарды таңдаңыз.'} После каждого раунда карты добираются до пяти.</p>
      </>}
      {gameError && <p className="game-error">{gameError}</p>}
    </section>
    <section className={'chat-panel ' + (chatOpen ? 'expanded' : 'collapsed')}><button className="chat-heading" onClick={() => setChatOpen(v => !v)}><span><b>Общий чат</b><small>{players} участн. · сообщения видны всем в комнате</small></span><span className="chat-toggle">{chatOpen ? '−' : '+'}</span></button>{chatOpen && <><div className="messages">{messages.length === 0 && <div className="chat-empty">Пока тихо. Напишите первое сообщение 👋</div>}{messages.map(msg => <div className={'message ' + (msg.system ? 'system-message' : '')} key={msg.id}>{!msg.system && <b>{msg.name}</b>}<p>{msg.text}</p><time>{new Date(msg.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></div>)}<div ref={endRef}/></div><form className="chat-form" onSubmit={sendMessage}><input value={draft} onChange={e => setDraft(e.target.value)} maxLength={500} placeholder="Написать сообщение…"/><button type="submit" disabled={!draft.trim()} aria-label="Отправить">➤</button></form></>}</section></>}
    <footer>BURA GAME <span>·</span> PLAY TOGETHER</footer>
  </main>;
}
