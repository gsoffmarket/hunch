// Room.tsx renders one room through its whole life. The chain is the only
// source of truth: the screen polls the room and its seals, works out which
// local seat acts next (game.nextActor), and shows that seat's screen behind a
// curtain when several players share the device. A refresh resumes from the
// chain; decrypted values live only in component state and are dropped when
// the tab is hidden or the acting seat changes.
import { useCallback, useEffect, useRef, useState } from 'react';

import { Link } from './App';
import {
  connectOwnWallet,
  connectedOwnPlayer,
  decryptPrivate,
  demoPlayers,
  expireRoom,
  fund,
  hasOwnWallet,
  joinRoom,
  openReveal,
  readResult,
  readRoom,
  readSeals,
  readTargetHandle,
  sealGuess,
  setClue,
  settleRound,
  startRound,
  type Player,
} from './chain';
import { POLL_MS } from './config';
import { copy } from './copy';
import { DECK } from './deck';
import { Dial, type Marker } from './Dial';
import {
  CLUE_BYTES_MAX,
  NO_SEAT,
  Phase,
  ROUNDS,
  UNSEALED,
  doneStage,
  ghostName,
  guesserSeats,
  nextActor,
  sealedCount,
  seatName,
  shortAddress,
  winners,
  type Room,
  type RoundResult,
  type Seal,
} from './game';
import { primaryPlayer } from './Home';
import { Curtain, ErrorNotice, Loading, SEAL_STEPS, SETTLE_STEPS, StatusLine, useAction, useSecondsLeft } from './ui';

type Snapshot = { room: Room | null; seals: Seal[]; result: RoundResult | null };

/** useRoom polls the chain for the room, its current seals and the last settled result. */
function useRoom(roomId: bigint) {
  const [snapshot, setSnapshot] = useState<Snapshot | undefined>();
  const [error, setError] = useState<unknown>(null);

  const refresh = useCallback(async () => {
    try {
      const room = await readRoom(roomId);
      if (!room) return setSnapshot({ room: null, seals: [], result: null });
      const hasResult = room.phase === Phase.Scored || room.phase === Phase.Finished;
      const [seals, result] = await Promise.all([readSeals(room), hasResult ? readResult(roomId, room.round) : null]);
      setSnapshot({ room, seals, result });
      setError(null);
    } catch (caught) {
      setError(caught);
    }
  }, [roomId]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  return { snapshot, error, refresh };
}

/** localPlayers maps each seat this browser can act for to its wallet. */
function localPlayers(room: Room): Map<number, Player> {
  const mine = [...demoPlayers(), ...(connectedOwnPlayer() ? [connectedOwnPlayer()!] : [])];
  const seats = new Map<number, Player>();
  room.players.forEach((address, seat) => {
    const player = mine.find((candidate) => candidate.address === address);
    if (player) seats.set(seat, player);
  });
  return seats;
}

const cardOf = (index: number) => DECK[index] ?? DECK[0];

/** useVisibilityEpoch increments whenever the tab is hidden, to drop decrypted state. */
function useVisibilityEpoch() {
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const onChange = () => document.hidden && setEpoch((value) => value + 1);
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return epoch;
}

export function RoomScreen({ roomId }: { roomId: bigint }) {
  const { snapshot, error, refresh } = useRoom(roomId);
  const [unveiledFor, setUnveiledFor] = useState<string | null>(null);
  const epoch = useVisibilityEpoch();
  useEffect(() => setUnveiledFor(null), [epoch]);

  if (!snapshot) {
    return error ? <ErrorNotice error={error} onRetry={refresh} /> : <Loading>{copy.states.loadingRoom}</Loading>;
  }
  const { room, seals, result } = snapshot;
  if (!room) {
    return (
      <div className="stack">
        <h2>{copy.states.noRoom}</h2>
        <Link to="/" className="button">
          Start a new game
        </Link>
      </div>
    );
  }

  const locals = localPlayers(room);
  const localSeats = [...locals.keys()];
  const isShared = localSeats.length > 1;
  const actor = nextActor(room, seals, localSeats);
  const curtainKey = actor === null ? null : `${room.round}:${room.phase}:${actor}`;
  const needsCurtain = actor !== null && curtainKey !== unveiledFor && (isShared || actor === room.psychicSeat);

  const anyPlayer = locals.values().next().value as Player | undefined;
  const header = (
    <div className="spread">
      <div className="stack" style={{ gap: 6 }}>
        <span className="label">
          Room {String(room.id)}
          {room.round > 0 && ` · round ${room.round} of ${ROUNDS}`}
        </span>
        {isShared && <span className="tag">Pass and play · {localSeats.length} demo wallets</span>}
      </div>
      {room.phase !== Phase.Lobby && <Deadline room={room} />}
    </div>
  );

  if (needsCurtain && actor !== null) {
    const isPsychic = actor === room.psychicSeat;
    return (
      <Curtain
        title={isPsychic ? copy.curtain.psychic : copy.curtain.guesser}
        body={isPsychic ? copy.curtain.psychicBody : copy.curtain.guesserBody}
        who={seatName(actor)}
        onReady={() => setUnveiledFor(curtainKey)}
      />
    );
  }

  return (
    <div className="stack" style={{ gap: 28 }}>
      {header}
      {error !== null && <ErrorNotice error={error} />}
      {room.phase === Phase.Lobby && <Lobby room={room} locals={locals} onChange={refresh} />}
      {room.phase === Phase.Clue &&
        (actor === room.psychicSeat && actor !== null ? (
          <Peek key={`${room.round}-${epoch}`} room={room} player={locals.get(actor)!} onDone={refresh} />
        ) : (
          <Waiting room={room} seals={seals} locals={locals} text={copy.peek.waiting} onChange={refresh} />
        ))}
      {room.phase === Phase.Guessing &&
        (actor !== null ? (
          <Guess key={`${room.round}-${actor}-${seals[actor]?.stage ?? 0}-${epoch}`} room={room} seat={actor} seal={seals[actor]} player={locals.get(actor)!} onDone={refresh} />
        ) : (
          <Waiting room={room} seals={seals} locals={locals} text={copy.board.waitingFor} onChange={refresh} />
        ))}
      {room.phase === Phase.Revealing && <Revealing room={room} player={anyPlayer} onDone={refresh} />}
      {(room.phase === Phase.Scored || room.phase === Phase.Finished) && result && (
        <>
          <Reveal room={room} result={result} localSeats={localSeats} />
          <Scoreboard room={room} player={anyPlayer} onChange={refresh} />
        </>
      )}
      {room.phase === Phase.Abandoned && (
        <div className="notice">
          <p>{copy.states.abandoned}</p>
          <Link to="/" className="button">
            Start a new game
          </Link>
        </div>
      )}
      {room.phase !== Phase.Abandoned && <Expire room={room} player={anyPlayer} onDone={refresh} />}
    </div>
  );
}

function Deadline({ room }: { room: Room }) {
  const seconds = useSecondsLeft(room.deadline);
  if (room.phase !== Phase.Clue && room.phase !== Phase.Guessing) return null;
  return <span className={`tag ${seconds === 0 ? '' : 'tag-accent'}`}>{copy.board.deadline(seconds)}</span>;
}

// Lobby

function Lobby({ room, locals, onChange }: { room: Room; locals: Map<number, Player>; onChange: () => void }) {
  const action = useAction();
  const [isCopied, setCopied] = useState(false);
  const isHost = [...locals.values()].some((player) => player.address === room.host);
  const isSeated = locals.size > 0;
  const isFull = room.players.length >= room.maxSeats;
  const canStart = room.players.length >= 2 || (room.players.length === 1 && room.ghostCount > 0);
  const link = `${location.origin}/room/${room.id}`;

  async function seat(useOwn: boolean) {
    await action.run(async (onStep) => {
      const player = useOwn ? await connectOwnWallet() : primaryPlayer();
      if (!useOwn) await fund([player]);
      await joinRoom(player, room.id, onStep);
    });
    onChange();
  }

  async function start() {
    const host = [...locals.values()].find((player) => player.address === room.host)!;
    await action.run((onStep) => startRound(host, room.id, onStep));
    onChange();
  }

  async function share() {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  return (
    <section className="stack">
      <h2>{copy.lobby.title} {String(room.id)}</h2>
      {room.maxSeats > 1 && (
        <div className="panel stack">
          <span className="label">{copy.lobby.invite}</span>
          <span className="mono" style={{ overflowWrap: 'anywhere' }}>
            {link}
          </span>
          <div>
            <button className="button" onClick={share}>
              {isCopied ? copy.lobby.copied : copy.lobby.copy}
            </button>
          </div>
        </div>
      )}
      <SeatList room={room} locals={locals} />
      <p className="dim">{copy.home.publicNote}</p>

      {!isSeated && !isFull && (
        <div className="stack">
          <p className="dim">{copy.lobby.demoNote}</p>
          <button className="button button-primary button-wide" onClick={() => seat(false)} disabled={action.isBusy}>
            {copy.lobby.seat}
          </button>
          {hasOwnWallet() && (
            <button className="link-button" onClick={() => seat(true)} disabled={action.isBusy}>
              {copy.lobby.seatOwn}
            </button>
          )}
        </div>
      )}
      {!isSeated && isFull && <p className="notice">{copy.lobby.full}</p>}
      {isSeated && !isHost && <Loading>{copy.lobby.waitingHost}</Loading>}
      {isHost && (
        <div className="stack">
          <button className="button button-primary button-wide" onClick={start} disabled={!canStart || action.isBusy}>
            {copy.lobby.start}
          </button>
          {!canStart && <p className="dim">{copy.lobby.needPlayers}</p>}
        </div>
      )}
      <StatusLine progress={action.progress} />
      {action.error !== null && <ErrorNotice error={action.error} />}
    </section>
  );
}

function SeatList({ room, locals }: { room: Room; locals: Map<number, Player> }) {
  const empty = Math.max(0, room.maxSeats - room.players.length);
  return (
    <ul className="list" aria-label="Seats">
      {room.players.map((address, seat) => (
        <li key={address}>
          <span>
            {seatName(seat)} <span className="mono dim">{shortAddress(address)}</span>
          </span>
          <span className="row" style={{ gap: 6 }}>
            {address === room.host && <span className="tag">host</span>}
            {locals.get(seat)?.kind === 'demo' && <span className="tag">demo wallet</span>}
            {locals.has(seat) && <span className="tag tag-accent">you</span>}
          </span>
        </li>
      ))}
      {Array.from({ length: empty }, (_, index) => (
        <li key={`empty-${index}`} className="dim">
          {copy.lobby.empty}
        </li>
      ))}
      {Array.from({ length: room.ghostCount }, (_, ghost) => (
        <li key={`ghost-${ghost}`}>
          <span>{ghostName(ghost)}</span>
          <span className="tag">onchain bot</span>
        </li>
      ))}
    </ul>
  );
}

// Psychic

function Peek({ room, player, onDone }: { room: Room; player: Player; onDone: () => void }) {
  const [target, setTarget] = useState<number | null>(null);
  const [card, setCard] = useState(room.cardA);
  const [clue, setClueText] = useState('');
  const peek = useAction();
  const lock = useAction();
  const [left, right] = cardOf(card);
  const clueBytes = new TextEncoder().encode(clue.trim()).length;

  async function reveal() {
    const value = await peek.run(async () => decryptPrivate(player, await readTargetHandle(room.id)));
    if (value !== undefined) setTarget(value);
  }

  async function submit() {
    await lock.run((onStep) => setClue(player, room.id, card, clue.trim(), onStep));
    onDone();
  }

  return (
    <section className="stack">
      <span className="tag tag-accent" style={{ alignSelf: 'flex-start' }}>
        {seatName(room.psychicSeat)} · Psychic
      </span>
      <h2>{copy.peek.title}</h2>
      <Dial left={left} right={right} target={target ?? undefined} sweep label={`Target band on ${left} to ${right}`} />
      {target === null ? (
        <div className="stack">
          <button className="button button-primary button-wide" onClick={reveal} disabled={peek.isBusy}>
            {copy.peek.peek}
          </button>
          {peek.isBusy && <Loading>{copy.peek.peeking}</Loading>}
          {peek.error !== null && <ErrorNotice error={peek.error} onRetry={reveal} />}
        </div>
      ) : (
        <div className="stack">
          <div className="field" role="group" aria-label={copy.peek.pickCard}>
            <span className="label">{copy.peek.pickCard}</span>
            <div className="choice">
              {[room.cardA, room.cardB].map((option) => (
                <button key={option} type="button" aria-pressed={option === card} onClick={() => setCard(option)} style={{ fontFamily: 'var(--font)', padding: '0 14px' }}>
                  {cardOf(option)[0]} ↔ {cardOf(option)[1]}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span className="label">{copy.peek.clueLabel}</span>
            <input
              className="input"
              value={clue}
              maxLength={CLUE_BYTES_MAX}
              placeholder={copy.peek.cluePlaceholder}
              onChange={(event) => setClueText(event.target.value)}
              autoComplete="off"
            />
            <span className={`mono ${clueBytes > CLUE_BYTES_MAX ? '' : 'dim'}`}>
              {clueBytes}/{CLUE_BYTES_MAX} · {copy.peek.clueHelp}
            </span>
          </label>
          <button
            className="button button-primary button-wide"
            onClick={submit}
            disabled={lock.isBusy || clueBytes === 0 || clueBytes > CLUE_BYTES_MAX}
          >
            {copy.peek.lock}
          </button>
          <StatusLine progress={lock.progress} steps={SEAL_STEPS} />
          {lock.error !== null && <ErrorNotice error={lock.error} onRetry={submit} />}
        </div>
      )}
    </section>
  );
}

// Guessers

function Guess({ room, seat, seal, player, onDone }: { room: Room; seat: number; seal: Seal; player: Player; onDone: () => void }) {
  const isSecond = seal.stage === 1 && room.hasSecondLook;
  const [needle, setNeedle] = useState(32);
  const [nudge, setNudge] = useState<number | null>(null);
  const ask = useAction();
  const lock = useAction();
  const [left, right] = cardOf(room.cardChosen);

  const hasMoved = useRef(false);
  useEffect(() => {
    if (!isSecond) return;
    // The first guess is not kept in memory between seals, so the guesser reads
    // it back once. A needle the guesser has already moved is never overwritten.
    let isCurrent = true;
    void decryptPrivate(player, seal.first).then(
      (first) => isCurrent && !hasMoved.current && setNeedle(first),
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [isSecond, player, seal.first]);

  function move(value: number) {
    hasMoved.current = true;
    setNeedle(value);
  }

  async function askNudge() {
    const value = await ask.run(() => decryptPrivate(player, seal.nudge));
    if (value !== undefined) setNudge(value);
  }

  async function submit() {
    const receipt = await lock.run((onStep) => sealGuess(player, room.id, needle, isSecond, onStep));
    if (receipt) onDone();
  }

  const arrow = nudge === 1 ? '←' : nudge === 2 ? '→' : '•';
  return (
    <section className="stack">
      <span className="tag tag-accent" style={{ alignSelf: 'flex-start' }}>
        {seatName(seat)} · {isSecond ? 'second look' : 'guess'}
      </span>
      {room.psychicSeat === NO_SEAT ? <p className="dim">{copy.guess.soloClueless}</p> : <p className="clue">“{room.clue}”</p>}
      <Dial left={left} right={right} value={needle} onChange={lock.isBusy ? undefined : move} label={copy.guess.title} />

      {isSecond && nudge === null && (
        <div className="stack">
          <button className="button button-wide" onClick={askNudge} disabled={ask.isBusy}>
            {copy.guess.askNudge}
          </button>
          {ask.isBusy && <Loading>{copy.guess.nudgeLoading}</Loading>}
          {ask.error !== null && <ErrorNotice error={ask.error} onRetry={askNudge} />}
        </div>
      )}
      {isSecond && nudge !== null && (
        <div className="panel stack">
          <div className="nudge">
            <span className="nudge-arrow" aria-hidden="true">
              {arrow}
            </span>
            <span>{copy.guess.nudge[nudge]}</span>
          </div>
          <p className="dim">{copy.guess.nudgeHelp}</p>
        </div>
      )}
      {isSecond && <p className="dim">{copy.guess.mustSealAgain}</p>}

      <button className="button button-primary button-wide" onClick={submit} disabled={lock.isBusy}>
        {isSecond ? copy.guess.sealAgain : copy.guess.seal}
      </button>
      <StatusLine progress={lock.progress} steps={SEAL_STEPS} />
      {lock.error !== null && <ErrorNotice error={lock.error} onRetry={submit} />}
    </section>
  );
}

function Waiting({ room, seals, locals, text, onChange }: { room: Room; seals: Seal[]; locals: Map<number, Player>; text: string; onChange: () => void }) {
  const { sealed, total } = sealedCount(room, seals);
  const seconds = useSecondsLeft(room.deadline);
  const action = useAction();
  const player = locals.values().next().value as Player | undefined;
  const [left, right] = cardOf(room.phase === Phase.Clue ? room.cardA : room.cardChosen);

  async function open() {
    await action.run((onStep) => openReveal(player!, room.id, onStep));
    onChange();
  }

  return (
    <section className="stack">
      {room.phase === Phase.Guessing && room.psychicSeat !== NO_SEAT && <p className="clue">“{room.clue}”</p>}
      {room.phase === Phase.Guessing && <Dial left={left} right={right} />}
      <Loading>{text}</Loading>
      {room.phase === Phase.Guessing && (
        <>
          <h3>{copy.board.sealed(sealed, total)}</h3>
          <Board room={room} seals={seals} locals={locals} />
          <p className="dim">{copy.board.pointsHidden}</p>
          {seconds === 0 && player && (
            <button className="button button-primary" onClick={open} disabled={action.isBusy}>
              {copy.board.openReveal}
            </button>
          )}
        </>
      )}
      <StatusLine progress={action.progress} />
      {action.error !== null && <ErrorNotice error={action.error} onRetry={open} />}
    </section>
  );
}

function Board({ room, seals, locals }: { room: Room; seals: Seal[]; locals: Map<number, Player> }) {
  return (
    <div className="seats">
      {room.players.map((address, seat) => {
        const isPsychic = seat === room.psychicSeat;
        const stage = seals[seat]?.stage ?? 0;
        const isDone = stage >= doneStage(room);
        return (
          <div key={address} className={`seat ${locals.has(seat) ? 'is-you' : ''}`}>
            <strong>{seatName(seat)}</strong>
            {isPsychic ? (
              <span className="seat-state">Psychic</span>
            ) : (
              <span className={`seat-state ${isDone ? 'is-sealed' : ''}`}>
                {isDone ? '■ sealed' : stage === 1 ? '□ second look' : '□ thinking'}
              </span>
            )}
            {locals.has(seat) && <span className="tag tag-accent" style={{ alignSelf: 'flex-start' }}>you</span>}
          </div>
        );
      })}
      {Array.from({ length: room.ghostCount }, (_, ghost) => (
        <div key={`ghost-${ghost}`} className="seat">
          <strong>{ghostName(ghost)}</strong>
          <span className="seat-state is-sealed">■ sealed · onchain bot</span>
        </div>
      ))}
    </div>
  );
}

// Reveal

/** SETTLE_STAGGER_MS spreads automatic settlement across devices so one usually wins cleanly. */
const SETTLE_STAGGER_MS = 4000;

function Revealing({ room, player, onDone }: { room: Room; player: Player | undefined; onDone: () => void }) {
  const action = useAction();

  const settle = useCallback(async () => {
    if (!player) return;
    const latest = await readRoom(room.id);
    if (latest?.phase !== Phase.Revealing) return onDone();
    await action.run((onStep) => settleRound(player, room.id, onStep));
    onDone();
    // `action` is left out on purpose: its functions are recreated every render,
    // and depending on them would restart the settle timer on every poll.
  }, [player, room.id, onDone]);

  useEffect(() => {
    const timer = setTimeout(() => void settle(), Math.random() * SETTLE_STAGGER_MS);
    return () => clearTimeout(timer);
  }, [settle]);

  const isLost = action.error !== null && /WrongPhase/.test(String((action.error as { detail?: string }).detail));
  return (
    <section className="stack">
      <h2>{copy.reveal.opening}</h2>
      <Loading>{copy.reveal.openingBody}</Loading>
      <StatusLine progress={action.progress} steps={SETTLE_STEPS} />
      {action.error !== null && !isLost && <ErrorNotice error={action.error} onRetry={settle} />}
    </section>
  );
}

function Reveal({ room, result, localSeats }: { room: Room; result: RoundResult; localSeats: number[] }) {
  const [left, right] = cardOf(result.card);
  const markers: Marker[] = [
    ...result.finalGuesses.flatMap((guess, seat) =>
      guess === UNSEALED ? [] : [{ value: guess, label: `P${seat + 1}`, tone: localSeats.includes(seat) ? ('you' as const) : ('player' as const) }],
    ),
    ...result.ghostGuesses.map((guess, ghost) => ({ value: guess, label: `G${String.fromCharCode(65 + ghost)}`, tone: 'ghost' as const })),
  ];
  const bestGhost = result.ghostPoints.length > 0 ? Math.max(...result.ghostPoints) : null;
  const beatGhost = bestGhost !== null && localSeats.some((seat) => seat !== result.psychicSeat && result.points[seat] > bestGhost);

  return (
    <section className="stack">
      <div className="spread">
        <h2>{copy.reveal.title(room.round)}</h2>
        <Link to={`/room/${room.id}/round/${room.round}`} className="button">
          {copy.reveal.receipt}
        </Link>
      </div>
      {result.clue && <p className="clue">“{result.clue}”</p>}
      <Dial left={left} right={right} target={result.target} sweep markers={markers} label={`Target at ${result.target} of 63`} />
      <p className="label">
        {copy.reveal.target}: {result.target}
      </p>
      <ul className="list">
        {result.finalGuesses.map((guess, seat) => (
          <li key={seat}>
            <span>
              {seatName(seat)} {seat === result.psychicSeat && <span className="tag">Psychic</span>}
            </span>
            <span className="mono">
              {seat === result.psychicSeat
                ? `+${result.psychicPoints} (average)`
                : guess === UNSEALED
                  ? 'did not seal · +0'
                  : `${result.firstGuesses[seat] !== guess ? `${result.firstGuesses[seat]} → ` : ''}${guess} · +${result.points[seat]}`}
            </span>
          </li>
        ))}
        {result.ghostGuesses.map((guess, ghost) => (
          <li key={`ghost-${ghost}`}>
            <span>
              {ghostName(ghost)} <span className="tag">onchain bot</span>
            </span>
            <span className="mono">
              {guess} · +{result.ghostPoints[ghost]}
            </span>
          </li>
        ))}
      </ul>
      {beatGhost && <p className="notice notice-ok">{copy.reveal.beatGhost}</p>}
    </section>
  );
}

function Scoreboard({ room, player, onChange }: { room: Room; player: Player | undefined; onChange: () => void }) {
  const action = useAction();
  const isFinished = room.phase === Phase.Finished;
  const lead = winners(room.totals);
  const nextPsychic = room.players.length > 1 ? room.round % room.players.length : NO_SEAT;
  const rows = room.players.map((_, seat) => ({ seat, total: room.totals[seat] })).sort((a, b) => b.total - a.total);

  async function next() {
    await action.run((onStep) => startRound(player!, room.id, onStep));
    onChange();
  }

  return (
    <section className="stack">
      <h3>{isFinished ? copy.scoreboard.final : copy.scoreboard.title}</h3>
      {isFinished && room.players.length > 1 && <h2>{copy.scoreboard.winner(lead.map(seatName).join(' and '))}</h2>}
      <div>
        {rows.map(({ seat, total }) => (
          <div key={seat} className={`score-row ${lead.includes(seat) ? 'is-lead' : ''}`}>
            <span>{seatName(seat)}</span>
            <span className="label">{guesserSeats(room).includes(seat) ? '' : 'Psychic'}</span>
            <span className="points">{total}</span>
          </div>
        ))}
        {room.ghostTotals.map((total, ghost) => (
          <div key={`ghost-${ghost}`} className="score-row">
            <span className="dim">{ghostName(ghost)}</span>
            <span className="label">bot</span>
            <span className="points dim">{total}</span>
          </div>
        ))}
      </div>
      {!isFinished && player && (
        <>
          {nextPsychic !== NO_SEAT && <p className="dim">{copy.scoreboard.nextPsychic(seatName(nextPsychic))}</p>}
          <button className="button button-primary button-wide" onClick={next} disabled={action.isBusy}>
            {copy.scoreboard.next(room.round + 1)}
          </button>
        </>
      )}
      {isFinished && (
        <Link to="/" className="button button-primary button-wide">
          {copy.scoreboard.again}
        </Link>
      )}
      <StatusLine progress={action.progress} />
      {action.error !== null && <ErrorNotice error={action.error} onRetry={next} />}
    </section>
  );
}

function Expire({ room, player, onDone }: { room: Room; player: Player | undefined; onDone: () => void }) {
  const seconds = useSecondsLeft(room.deadline);
  const action = useAction();
  const canExpire = room.phase === Phase.Lobby || room.phase === Phase.Clue || room.phase === Phase.Scored;
  if (!canExpire || seconds > 0 || !player) return null;

  async function expire() {
    await action.run((onStep) => expireRoom(player!, room.id, onStep));
    onDone();
  }

  return (
    <div className="notice">
      <p>{copy.states.stalled}</p>
      <div>
        <button className="button" onClick={expire} disabled={action.isBusy}>
          {copy.states.expire}
        </button>
      </div>
      <StatusLine progress={action.progress} />
      {action.error !== null && <ErrorNotice error={action.error} />}
    </div>
  );
}
