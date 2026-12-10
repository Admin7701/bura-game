const SUITS = ['♠', '♥', '♦', '♣'];
// 36-card deck: 6, 7, 8, 9, J, Q, K, 10, A in each suit.
const RANKS = ['A', '10', 'K', 'Q', 'J', '9', '8', '7', '6'];
const STRENGTH = { '6': 0, '7': 1, '8': 2, '9': 3, J: 4, Q: 5, K: 6, '10': 7, A: 8 };
const POINTS = { A: 11, '10': 10, K: 4, Q: 3, J: 2, '9': 0, '8': 0, '7': 0, '6': 0 };
const HAND_SIZE = 6;

const shuffle = (items) => {
  const deck = [...items];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
};

export function createGame(players, stake = 20) {
  if (!Array.isArray(players) || players.length !== 2) {
    throw new Error('Ойынды бастау үшін дәл екі ойыншы керек.');
  }
  const deck = shuffle(SUITS.flatMap(suit => RANKS.map(rank => ({
    id: suit + rank, suit, rank, points: POINTS[rank]
  }))));
  const hands = {};
  players.forEach(player => { hands[player.id] = deck.splice(0, HAND_SIZE); });

  // The face-up trump is the bottom card and is drawn last, not first.
  const trumpCard = deck[deck.length - 1];
  return {
    status: 'playing',
    stake,
    accounted: false,
    players: players.map(player => ({ id: player.id, name: player.name, accountId: player.accountId, score: 0 })),
    hands, deck, trump: trumpCard.suit, trumpCard,
    turn: players[0].id, pending: null, lastResult: null, winner: null
  };
}

function cardPower(card, leadSuit, trump) {
  if (card.suit === trump) return 100 + STRENGTH[card.rank];
  if (card.suit === leadSuit) return 50 + STRENGTH[card.rank];
  return STRENGTH[card.rank];
}

function drawToHand(game, playerId) {
  const hand = game.hands[playerId];
  while (hand.length < HAND_SIZE && game.deck.length) {
    hand.push(game.deck.shift());
  }
}

function resolveRound(game, first, second) {
  const leadSuit = first.cards[0].suit;
  const firstBest = Math.max(...first.cards.map(card => cardPower(card, leadSuit, game.trump)));
  const secondBest = Math.max(...second.cards.map(card => cardPower(card, leadSuit, game.trump)));
  // Ties go to the player who led the round.
  const winnerId = secondBest > firstBest ? second.playerId : first.playerId;
  const points = [...first.cards, ...second.cards].reduce((sum, card) => sum + card.points, 0);
  game.players.find(player => player.id === winnerId).score += points;

  const loserId = winnerId === first.playerId ? second.playerId : first.playerId;
  // The winner draws first; the trump card is the final card in the draw pile.
  drawToHand(game, winnerId);
  drawToHand(game, loserId);

  game.lastResult = {
    winnerId,
    winnerName: game.players.find(player => player.id === winnerId).name,
    points,
    cards: [...first.cards, ...second.cards]
  };
  game.pending = null;
  game.turn = winnerId;

  // Once the draw pile is empty, the first player to empty their hand ends the game.
  if (game.deck.length === 0 && game.players.some(player => game.hands[player.id].length === 0)) {
    game.status = 'finished';
    game.winner = [...game.players].sort((a, b) => b.score - a.score)[0].id;
  }
}

export function playCards(game, playerId, cardIds) {
  if (game.status !== 'playing') throw new Error('Игра уже завершена');
  if (game.turn !== playerId) throw new Error('Сейчас не ваш ход');
  if (!Array.isArray(cardIds) || cardIds.length < 1 || cardIds.length > HAND_SIZE) {
    throw new Error('Выберите от 1 до 6 карт');
  }
  if (new Set(cardIds).size !== cardIds.length) throw new Error('Повторяющиеся карты выбрать нельзя');

  const hand = game.hands[playerId] || [];
  const cards = cardIds.map(id => hand.find(card => card.id === id));
  if (cards.some(card => !card)) throw new Error('Выбрана неверная карта');

  // The opening player leads one suit. The responder may mix suits and trumps.
  if (!game.pending && !cards.every(card => card.suit === cards[0].suit)) {
    throw new Error('Первым ходом можно сбрасывать карты только одной масти');
  }
  if (game.pending && game.pending.cards.length !== cards.length) {
    throw new Error('Нужно ответить таким же количеством карт');
  }
  if (!game.pending) {
    const opponent = game.players.find(player => player.id !== playerId);
    if (opponent && cards.length > (game.hands[opponent.id]?.length || 0)) {
      throw new Error('У соперника недостаточно карт для ответа');
    }
  }

  game.hands[playerId] = hand.filter(card => !cardIds.includes(card.id));
  if (!game.pending) {
    game.pending = { playerId, cards };
    game.turn = game.players.find(player => player.id !== playerId).id;
    return;
  }
  resolveRound(game, game.pending, { playerId, cards });
}

export function publicGameState(game, viewerId) {
  if (!game) return null;
  const opponent = game.players.find(player => player.id !== viewerId);
  return {
    status: game.status,
    viewerId,
    stake: game.stake,
    players: game.players.map(({ id, name, score }) => ({ id, name, score })),
    hand: game.hands[viewerId] || [],
    opponentCards: opponent ? game.hands[opponent.id].length : 0,
    deckCount: game.deck.length,
    trump: game.trump,
    trumpCard: game.trumpCard,
    turn: game.turn,
    myTurn: game.turn === viewerId,
    pendingCount: game.pending?.cards.length || 0,
    pendingCards: game.pending?.cards || [],
    pendingPlayerName: game.pending ? game.players.find(player => player.id === game.pending.playerId)?.name || 'Игрок' : '',
    lastResult: game.lastResult,
    winner: game.winner
  };
}
