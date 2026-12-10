const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '10', 'K', 'Q', 'J', '9', '8', '7', '6'];
const STRENGTH = { '6': 0, '7': 1, '8': 2, '9': 3, J: 4, Q: 5, K: 6, '10': 7, A: 8 };
const POINTS = { A: 11, '10': 10, K: 4, Q: 3, J: 2, '9': 0, '8': 0, '7': 0, '6': 0 };

const shuffle = (items) => {
  const deck = [...items];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
};

export function createGame(players, stake = 20, mode = 'solo', teams = []) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 4) throw new Error('Ойынға 2–4 ойыншы қатыса алады.');
  if (!['solo', 'teams'].includes(mode)) throw new Error('Ойын режимін таңдаңыз.');
  if (mode === 'teams' && (players.length !== 4 || !Array.isArray(teams) || teams.length !== 2 || teams.some(team => !Array.isArray(team) || team.length !== 2))) throw new Error('Командалық ойынға 4 ойыншы және 2 команда керек.');
  const teamByPlayer = {};
  if (mode === 'teams') teams.forEach((team, index) => team.forEach(id => { if (teamByPlayer[id] !== undefined) throw new Error('Команда құрамы қате.'); teamByPlayer[id] = index; }));
  const deck = shuffle(SUITS.flatMap(suit => RANKS.map(rank => ({ id: suit + rank, suit, rank, points: POINTS[rank] }))));
  const hands = {};
  players.forEach(player => { hands[player.id] = deck.splice(0, 5); });
  const trumpCard = deck[0];
  return { status: 'playing', stake, mode, teams: mode === 'teams' ? teams.map((ids, index) => ({ id: index, playerIds: [...ids] })) : [], teamByPlayer, teamScores: [0, 0], winningTeam: null, accounted: false, players: players.map(player => ({ id: player.id, name: player.name, accountId: player.accountId, score: 0 })), hands, deck, trump: trumpCard.suit, trumpCard, turn: players[0].id, pending: [], lastResult: null, winner: null };
}

function cardPower(card, leadSuit, trump) {
  if (card.suit === trump) return 100 + STRENGTH[card.rank];
  if (card.suit === leadSuit) return 50 + STRENGTH[card.rank];
  return STRENGTH[card.rank];
}

function nextPlayer(game, playerId) {
  const index = game.players.findIndex(player => player.id === playerId);
  for (let step = 1; step <= game.players.length; step++) {
    const candidate = game.players[(index + step) % game.players.length];
    if (!game.pending.some(play => play.playerId === candidate.id)) return candidate.id;
  }
  return null;
}

function resolveRound(game) {
  const leadSuit = game.pending[0].cards[0].suit;
  let winningPlay = game.pending[0];
  let winningPower = Math.max(...winningPlay.cards.map(card => cardPower(card, leadSuit, game.trump)));
  for (const play of game.pending.slice(1)) {
    const power = Math.max(...play.cards.map(card => cardPower(card, leadSuit, game.trump)));
    if (power > winningPower) { winningPlay = play; winningPower = power; }
  }
  const winnerId = winningPlay.playerId;
  const points = game.pending.reduce((sum, play) => sum + play.cards.reduce((cardSum, card) => cardSum + card.points, 0), 0);
  const winner = game.players.find(player => player.id === winnerId);
  winner.score += points;
  if (game.mode === 'teams') game.teamScores[game.teamByPlayer[winnerId]] += points;
  const allCards = game.pending.flatMap(play => play.cards);
  for (const player of game.players) while (game.hands[player.id].length < 5 && game.deck.length) game.hands[player.id].push(game.deck.shift());
  game.lastResult = { winnerId, winnerName: winner.name, points, cards: allCards, plays: game.pending.map(play => ({ playerId: play.playerId, playerName: game.players.find(player => player.id === play.playerId)?.name || 'Ойыншы', cards: play.cards })) };
  game.pending = [];
  game.turn = winnerId;
  if (game.deck.length === 0 && game.players.every(player => game.hands[player.id].length === 0)) {
    game.status = 'finished';
    if (game.mode === 'teams') {
      game.winningTeam = game.teamScores[0] >= game.teamScores[1] ? 0 : 1;
      game.winner = game.players.find(player => game.teamByPlayer[player.id] === game.winningTeam).id;
    } else {
      game.winner = [...game.players].sort((a, b) => b.score - a.score)[0].id;
    }
  }
}

export function playCards(game, playerId, cardIds) {
  if (game.status !== 'playing') throw new Error('Игра уже завершена');
  if (game.turn !== playerId) throw new Error('Сейчас не ваш ход');
  if (!Array.isArray(cardIds) || cardIds.length < 1 || cardIds.length > 5) throw new Error('Выберите от 1 до 5 карт');
  if (new Set(cardIds).size !== cardIds.length) throw new Error('Повторяющиеся карты выбрать нельзя');
  const hand = game.hands[playerId] || [];
  const cards = cardIds.map(id => hand.find(card => card.id === id));
  if (cards.some(card => !card)) throw new Error('Выбрана неверная карта');
  if (game.pending.length === 0 && !cards.every(card => card.suit === cards[0].suit)) throw new Error('Первым ходом можно сбрасывать карты только одной масти');
  if (game.pending.length > 0 && game.pending[0].cards.length !== cards.length) throw new Error('Нужно выложить такое же количество карт');
  game.hands[playerId] = hand.filter(card => !cardIds.includes(card.id));
  game.pending.push({ playerId, cards });
  if (game.pending.length === game.players.length) { resolveRound(game); return; }
  game.turn = nextPlayer(game, playerId);
}

export function publicGameState(game, viewerId) {
  if (!game) return null;
  const currentTurn = game.players.find(player => player.id === game.turn);
  const opponents = game.players.filter(player => player.id !== viewerId);
  return {
    status: game.status, viewerId, stake: game.stake, mode: game.mode,
    teams: game.teams.map(team => ({ id: team.id, players: team.playerIds.map(id => game.players.find(player => player.id === id)?.name || 'Ойыншы'), score: game.teamScores[team.id] })),
    myTeam: game.mode === 'teams' ? game.teamByPlayer[viewerId] : null, winningTeam: game.winningTeam,
    players: game.players.map(({ id, name, score }) => ({ id, name, score, cardsCount: game.hands[id].length })),
    opponents: opponents.map(player => ({ id: player.id, name: player.name, score: player.score, cardsCount: game.hands[player.id].length })),
    hand: game.hands[viewerId] || [],
    opponentCards: opponents.reduce((sum, player) => sum + game.hands[player.id].length, 0),
    deckCount: game.deck.length, trump: game.trump, trumpCard: game.trumpCard,
    turn: game.turn, turnName: currentTurn?.name || '', myTurn: game.turn === viewerId,
    pendingCount: game.pending[0]?.cards.length || 0,
    pendingCards: game.pending.flatMap(play => play.cards),
    pendingPlayerName: game.pending.map(play => game.players.find(player => player.id === play.playerId)?.name || 'Ойыншы').join(', '),
    pendingPlays: game.pending.map(play => ({ playerId: play.playerId, playerName: game.players.find(player => player.id === play.playerId)?.name || 'Ойыншы', cards: play.cards })),
    lastResult: game.lastResult, winner: game.winner
  };
}