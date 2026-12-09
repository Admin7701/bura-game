import { useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';

type Message = { id: string; name: string; text: string; system?: boolean; time: string };
const suits = ['♠', '♥', '♦', '♣'];
const deck = ['A', '10', 'K', 'Q', 'J', '9', '8', '7'];
const makeHand = () => Array.from({ length: 6 }, (_, i) => ({ id: i, rank: deck[Math.floor(Math.random() * deck.length)], suit: suits[Math.floor(Math.random() * 4)] }));

export default function App() {
  const [name, setName] = useState(localStorage.getItem('bura-name') || 'Игрок');
  const [room, setRoom] = useState(new URLSearchParams(location.search).get('room') || 'BURA-1');
  const [joined, setJoined] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [players, setPlayers] = useState(1);
  const [hand, setHand] = useState(makeHand);
  const [selected, setSelected] = useState<number | null>(null);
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
  const playCard = () => {
    if (selected === null) return;
    setHand(prev => prev.filter(card => card.id !== selected));
    setSelected(null);
  };
  const invite = async () => {
    const link = window.location.origin + '?room=' + encodeURIComponent(room);
    try { await navigator.clipboard.writeText(link); alert('Ссылка на комнату скопирована!'); }
    catch { alert(link); }
  };

  return <main className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">B</span><div><b>BURA</b><small>КАРТОЧНАЯ ИГРА</small></div></div><div className="status"><i className={connection === 'Онлайн' ? 'dot online' : 'dot'} />{connection}</div></header>
    {!joined ? <section className="join-card"><div className="eyebrow">ДОБРО ПОЖАЛОВАТЬ</div><h1>Время играть<br/><em>в BURA.</em></h1><p>Создай комнату или присоединись к друзьям. Общайтесь в общем чате прямо во время игры.</p><label>ТВОЁ ИМЯ<input value={name} onChange={e => setName(e.target.value)} maxLength={20} placeholder="Например, Арман"/></label><label>КОД КОМНАТЫ<input value={room} onChange={e => setRoom(e.target.value.toUpperCase())} maxLength={24}/></label><button className="primary wide" onClick={joinRoom}>Войти в комнату <span>→</span></button><small className="hint">Одинаковый код комнаты — общий стол и общий чат.</small></section> :
    <><section className="game-head"><div><div className="eyebrow">ИГРОВАЯ КОМНАТА</div><h1>{room}</h1><p><span className="online-text">● {players} в комнате</span> · Друзья могут войти по ссылке</p></div><button className="outline" onClick={invite}>Пригласить ↗</button></section>
    <section className="table-area"><div className="opponent"><div className="avatar">B</div><div><b>Соперник</b><small>Ожидает игроков</small></div><span className="card-back">♠</span><span className="card-back">♥</span><span className="card-back">♦</span></div><div className="felt"><div className="table-logo">BURA</div><div className="table-sub">ИГРОВОЙ СТОЛ</div><div className="played"><div className="empty-card">?</div><div className="versus">VS</div><div className="empty-card">?</div></div><div className="score">ВАШ СЧЁТ <b>0 : 0</b></div></div><div className="hand-title">ВАШИ КАРТЫ <span>{hand.length} карт</span></div><div className="hand">{hand.map(card => <button key={card.id} onClick={() => setSelected(card.id)} className={'playing-card ' + ((card.suit === '♥' || card.suit === '♦') ? 'red' : '') + (selected === card.id ? ' chosen' : '')}><b>{card.rank}</b><span>{card.suit}</span><small>{card.rank}<br/>{card.suit}</small></button>)}</div><button className="primary play-button" onClick={playCard} disabled={selected === null}>СЫГРАТЬ КАРТУ</button><p className="demo-note">Демонстрационный стол · игровые правила и онлайн-партия будут расширены на следующем этапе</p></section>
    <section className={'chat-panel ' + (chatOpen ? 'expanded' : 'collapsed')}><button className="chat-heading" onClick={() => setChatOpen(v => !v)}><span><b>Общий чат</b><small>{players} участн. · сообщения видны всем в комнате</small></span><span className="chat-toggle">{chatOpen ? '−' : '+'}</span></button>{chatOpen && <><div className="messages">{messages.length === 0 && <div className="chat-empty">Пока тихо. Напишите первое сообщение 👋</div>}{messages.map(msg => <div className={'message ' + (msg.system ? 'system-message' : '')} key={msg.id}>{!msg.system && <b>{msg.name}</b>}<p>{msg.text}</p><time>{new Date(msg.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></div>)}<div ref={endRef}/></div><form className="chat-form" onSubmit={sendMessage}><input value={draft} onChange={e => setDraft(e.target.value)} maxLength={500} placeholder="Написать сообщение…"/><button type="submit" disabled={!draft.trim()} aria-label="Отправить">➤</button></form></>}</section></>}
    <footer> BURA GAME <span>·</span> PLAY TOGETHER</footer>
  </main>;
}