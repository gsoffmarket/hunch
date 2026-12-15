// copy.ts holds every sentence a player reads, so wording can change without
// touching screen logic. Short labels that are data (seat names) live in game.ts.
import type { PlayErrorCode, Step } from './chain';

export const copy = {
  brand: 'Hunch',
  tagline: 'One of you knows where the needle is.',
  pitch: 'Give a clue. Everyone else guesses, sealed. Then each guesser gets one private nudge and a second try.',
  disclaimer: 'This project is not audited, endorsed or operated by Zama. Use at your own risk.',
  footerAbout:
    'A party game on Sepolia. The target is drawn by the contract and encrypted with FHE, so nobody chose it and only the Psychic can read it.',

  home: {
    friends: 'Play with friends',
    friendsHint: 'One room, everyone on their own phone. Up to 8 seats.',
    passAndPlay: 'Pass and play on this screen',
    passAndPlayHint: 'Two to four people share one device. A curtain hides each turn.',
    ghosts: 'Play the ghosts',
    ghostsHint: 'Solo. Two onchain bots guess at random. Beat them.',
    howToWin: 'How to win',
    rules: [
      'The Psychic sees where the target sits on the dial. Nobody else can.',
      'The Psychic gives a short clue between the two words on the card.',
      'Everyone else drags their needle and seals a guess.',
      'Each guesser can ask for one private nudge — left, right or exact — and seal again.',
      'Closest needles score 4, 3 or 2. The Psychic scores the guessers’ average. Five rounds.',
    ],
    publicNote: 'Finished rounds are permanently public on Sepolia: the target, every guess and every score.',
  },

  setup: {
    title: 'New room',
    seats: 'Seats',
    players: 'Players on this screen',
    ghosts: 'Ghost bots',
    ghostsNote: 'Ghosts are onchain bots. Their guesses are random and they never score for the Psychic.',
    secondLook: 'Second look',
    secondLookNote: 'One private nudge and a second sealed guess.',
    create: 'Create room',
    preparing: 'Setting up demo wallets with Sepolia test ETH',
    creating: 'Creating the room on Sepolia',
    joining: 'Seating players',
  },

  lobby: {
    title: 'Room',
    invite: 'Invite link',
    copy: 'Copy link',
    copied: 'Copied',
    seat: 'Take a seat',
    seatOwn: 'Use my own wallet instead',
    seated: 'You are seated',
    waitingHost: 'Waiting for the host to start.',
    start: 'Start round 1',
    needPlayers: 'Needs at least two players, or one player and a ghost.',
    empty: 'Empty seat',
    full: 'This room is full.',
    demoNote: 'Your seat uses a demo wallet made in this browser and funded with free Sepolia test ETH.',
  },

  curtain: {
    psychic: 'Psychic only',
    psychicBody: 'Everyone else look away. Tap when only the Psychic can see the screen.',
    guesser: 'Psychic, look away',
    guesserBody: 'Pass the device. Tap when only this guesser can see the screen.',
    ready: 'I’m ready',
  },

  peek: {
    title: 'You are the Psychic',
    peek: 'Peek at the target',
    peeking: 'Decrypting the target for your wallet only',
    pickCard: 'Pick a card',
    clueLabel: 'Your clue',
    cluePlaceholder: 'airport coffee',
    clueHelp: 'A word or short phrase, up to 40 bytes. Don’t say a number.',
    lock: 'Lock the clue',
    waiting: 'The Psychic is reading the target and writing a clue.',
  },

  guess: {
    title: 'Where is the target?',
    seal: 'Seal my guess',
    sealAgain: 'Seal my second guess',
    askNudge: 'Ask for a nudge',
    nudgeLoading: 'Decrypting your nudge for you only',
    nudge: {
      1: 'Go left',
      2: 'Go right',
      3: 'Exact — you can stay put',
    } as Record<number, string>,
    nudgeHelp: 'Only you can see this. Move once if you like, then seal again.',
    mustSealAgain: 'Everyone seals twice, even on exact, so nobody can tell what your nudge said.',
    soloClueless: 'Solo round. No clue — use your nudge well.',
  },

  board: {
    sealed: (sealed: number, total: number) => `${sealed} of ${total} sealed`,
    waitingFor: 'Waiting for the others to seal.',
    pointsHidden: 'Points stay hidden until every guess is in.',
    openReveal: 'Time’s up — open the reveal',
    deadline: (seconds: number) => (seconds > 0 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left` : 'Time is up'),
  },

  reveal: {
    opening: 'Opening the seals',
    openingBody:
      'Zama’s network is decrypting the target and every guess, and signing a proof. The contract checks that proof before it stores anything.',
    title: (round: number) => `Round ${round}`,
    target: 'Target',
    beatGhost: 'You beat the ghost',
    receipt: 'Round receipt',
  },

  scoreboard: {
    title: 'Scores',
    nextPsychic: (name: string) => `Next Psychic: ${name}`,
    next: (round: number) => `Start round ${round}`,
    final: 'Final scores',
    winner: (names: string) => `${names} wins`,
    again: 'Play again',
  },

  receipt: {
    title: (room: string, round: number) => `Room ${room}, round ${round}`,
    check: 'Check this round',
    notSettled: 'This round has not been settled yet.',
    drawTx: 'Target drawn',
    sealTx: 'Guess sealed',
    revealTx: 'Seals opened',
    settleTx: 'Proof checked and scored',
    contract: 'Contract source',
    handles: 'Ordered handles',
    rule: 'Rule: within 2 notches scores 4, within 5 scores 3, within 8 scores 2. The Psychic scores the guessers’ average, rounded half up.',
    proves:
      'The proof shows that Zama’s key holders decrypted exactly these handles to exactly these values, under Zama’s threshold trust model.',
    doesNotProve:
      'It does not prove the quality of the randomness, and nothing proves that anyone kept quiet out loud.',
    share: 'Share on X',
  },

  status: {
    encrypting: 'Encrypting on your device',
    decrypting: 'Fetching the public decryption and proof',
    signing: 'Signing the transaction',
    sent: 'Sent to Sepolia',
    confirmed: 'Confirmed on Sepolia',
  } satisfies Record<Step, string>,

  errors: {
    declined: 'You declined the request in your wallet. Nothing was sent.',
    'wrong-network': 'Your wallet is on another network. Switch it to Sepolia and try again.',
    'no-wallet': 'No browser wallet found. Use a demo wallet instead.',
    'not-allowed': 'This wallet is not allowed to read that value.',
    drip: 'The test ETH drip could not fund this demo wallet.',
    reverted: 'The transaction was mined but reverted.',
    rule: 'The contract refused this move.',
    network: 'Sepolia or the Zama relayer did not answer.',
  } satisfies Record<PlayErrorCode, string>,
  retry: 'Try again',

  states: {
    loadingRoom: 'Reading the room from Sepolia',
    noRoom: 'There is no room with this number.',
    abandoned: 'This room expired before anything was revealed. Its secrets stay sealed.',
    expire: 'Expire this room',
    stalled: 'Nobody has moved in ten minutes.',
  },

  how: {
    title: 'What stays hidden, and from whom',
    trust:
      'Hunch trusts Zama’s FHE coprocessors and threshold key holders. No claim of anti-collusion or Sybil resistance: wallets, timing, room membership, the phase and anything said out loud are visible or outside the proof.',
  },

  stats: {
    title: 'Public stats',
    note: 'Counted straight from the contract and its events on Sepolia.',
  },
};
