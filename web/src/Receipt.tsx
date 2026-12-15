// Receipt is the public record of one settled round: everything a stranger
// needs to check it, read straight from Sepolia with no wallet.
import { useEffect, useState } from 'react';

import { Link } from './App';
import { readLogs, readResult, readRoom, type HunchLog } from './chain';
import { HUNCH_ADDRESS, SOURCE_URL, addressUrl, txUrl } from './config';
import { copy } from './copy';
import { DECK } from './deck';
import { Dial, type Marker } from './Dial';
import { NO_SEAT, UNSEALED, ghostName, score, seatName, type Room, type RoundResult } from './game';
import { ErrorNotice, Loading } from './ui';

type Transcript = { room: Room; result: RoundResult; logs: HunchLog[] };

function nudgeFor(first: number, target: number) {
  if (first === UNSEALED) return '—';
  if (first < target) return 'right';
  if (first > target) return 'left';
  return 'exact';
}

/** ofRound keeps the logs of one room's round; RoomCreated and PlayerJoined carry no round. */
function ofRound(logs: HunchLog[], roomId: bigint, round: number) {
  return logs.filter((log) => {
    const args = log.args as { roomId?: bigint; round?: number };
    return args.roomId === roomId && args.round === round;
  });
}

function TxLink({ label, hash }: { label: string; hash?: string }) {
  if (!hash) return null;
  return (
    <li>
      <span>{label}</span>
      <a className="hash" href={txUrl(hash)} target="_blank" rel="noreferrer">
        {hash.slice(0, 10)}…{hash.slice(-6)} ↗
      </a>
    </li>
  );
}

export function Receipt({ roomId, round }: { roomId: bigint; round: number }) {
  const [transcript, setTranscript] = useState<Transcript | null | undefined>();
  const [error, setError] = useState<unknown>(null);

  async function load() {
    setError(null);
    try {
      const [room, result, logs] = await Promise.all([readRoom(roomId), readResult(roomId, round), readLogs()]);
      setTranscript(room && result.finalGuesses.length > 0 ? { room, result, logs: ofRound(logs, roomId, round) } : null);
    } catch (caught) {
      setError(caught);
    }
  }

  useEffect(() => {
    void load();
    // load is recreated each render; the props it reads are the real dependencies.
  }, [roomId, round]);

  if (error !== null) return <ErrorNotice error={error} onRetry={load} />;
  if (transcript === undefined) return <Loading>{copy.states.loadingRoom}</Loading>;
  if (transcript === null) {
    return (
      <div className="stack">
        <h2>{copy.receipt.title(String(roomId), round)}</h2>
        <p className="notice">{copy.receipt.notSettled}</p>
        <Link to={`/room/${roomId}`} className="button">
          Open the room
        </Link>
      </div>
    );
  }

  const { room, result, logs } = transcript;
  const [left, right] = DECK[result.card] ?? DECK[0];
  const find = (name: HunchLog['eventName']) => logs.filter((log) => log.eventName === name);
  const started = find('RoundStarted')[0];
  const reveal = find('RevealRequested')[0];
  const settled = find('RoundSettled')[0];
  const seals = find('GuessSealed');
  const handles = (reveal?.args as { handles?: readonly string[] } | undefined)?.handles ?? [];
  const markers: Marker[] = [
    ...result.finalGuesses.flatMap((guess, seat) => (guess === UNSEALED ? [] : [{ value: guess, label: `P${seat + 1}`, tone: 'player' as const }])),
    ...result.ghostGuesses.map((guess, ghost) => ({ value: guess, label: `G${String.fromCharCode(65 + ghost)}`, tone: 'ghost' as const })),
  ];
  const shareText = encodeURIComponent(`Round ${round} of Hunch: target ${result.target} of 63, clue “${result.clue}”. Check it yourself:`);
  const shareUrl = encodeURIComponent(location.href);

  return (
    <div className="stack" style={{ gap: 28 }}>
      <div className="stack" style={{ gap: 8 }}>
        <span className="label">Round receipt · Sepolia</span>
        <h2>{copy.receipt.title(String(roomId), round)}</h2>
      </div>
      {result.clue && <p className="clue">“{result.clue}”</p>}
      <Dial left={left} right={right} target={result.target} markers={markers} />
      <p className="label">Target {result.target} of 63</p>

      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Seat</th>
              <th>First</th>
              {room.hasSecondLook && <th>Nudge</th>}
              <th>Final</th>
              <th>Points</th>
            </tr>
          </thead>
          <tbody>
            {result.finalGuesses.map((guess, seat) =>
              seat === result.psychicSeat ? (
                <tr key={seat}>
                  <td>{seatName(seat)} · Psychic</td>
                  <td>—</td>
                  {room.hasSecondLook && <td>—</td>}
                  <td>—</td>
                  <td className="mono">{result.psychicPoints}</td>
                </tr>
              ) : (
                <tr key={seat}>
                  <td>{seatName(seat)}</td>
                  <td className="mono">{result.firstGuesses[seat] === UNSEALED ? 'unsealed' : result.firstGuesses[seat]}</td>
                  {room.hasSecondLook && <td>{nudgeFor(result.firstGuesses[seat], result.target)}</td>}
                  <td className="mono">{guess === UNSEALED ? 'unsealed' : guess}</td>
                  <td className="mono">{result.points[seat]}</td>
                </tr>
              ),
            )}
            {result.ghostGuesses.map((guess, ghost) => (
              <tr key={`ghost-${ghost}`}>
                <td>{ghostName(ghost)} · bot</td>
                <td className="mono">{guess}</td>
                {room.hasSecondLook && <td>—</td>}
                <td className="mono">{guess}</td>
                <td className="mono">{result.ghostPoints[ghost]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="row">
        <a className="button" href={`https://x.com/intent/post?text=${shareText}&url=${shareUrl}`} target="_blank" rel="noreferrer">
          {copy.receipt.share} ↗
        </a>
        <Link to={`/room/${roomId}`} className="button">
          Open the room
        </Link>
      </div>

      <details className="drawer" open>
        <summary>{copy.receipt.check}</summary>
        <div className="drawer-body">
          <ul className="list">
            <li>
              <span>{copy.receipt.contract}</span>
              <a className="hash" href={SOURCE_URL} target="_blank" rel="noreferrer">
                Blockscout ↗
              </a>
            </li>
            <li>
              <span>Contract</span>
              <a className="hash" href={addressUrl(HUNCH_ADDRESS)} target="_blank" rel="noreferrer">
                {HUNCH_ADDRESS.slice(0, 10)}… ↗
              </a>
            </li>
            <TxLink label={copy.receipt.drawTx} hash={started?.transactionHash} />
            {seals.map((log) => {
              const args = log.args as { seat: number; stage: number };
              return <TxLink key={log.transactionHash} label={`${copy.receipt.sealTx}: ${seatName(args.seat)}, ${args.stage === 1 ? 'first' : 'second'}`} hash={log.transactionHash} />;
            })}
            <TxLink label={copy.receipt.revealTx} hash={reveal?.transactionHash} />
            <TxLink label={copy.receipt.settleTx} hash={settled?.transactionHash} />
          </ul>
          <div className="stack" style={{ gap: 8 }}>
            <span className="label">{copy.receipt.handles}</span>
            <ol className="rules mono" style={{ fontSize: '0.75rem' }}>
              {handles.map((handle) => (
                <li key={handle} className="hash">
                  {handle}
                </li>
              ))}
            </ol>
          </div>
          <p className="dim">{copy.receipt.rule}</p>
          <RuleCheck result={result} />
          <p>{copy.receipt.proves}</p>
          <p className="dim">{copy.receipt.doesNotProve}</p>
        </div>
      </details>
    </div>
  );
}

/** RuleCheck recomputes every score in the browser and compares it with the contract's. */
function RuleCheck({ result }: { result: RoundResult }) {
  const guessers = result.finalGuesses.map((guess, seat) => ({ guess, seat })).filter(({ seat }) => seat !== result.psychicSeat);
  const recomputed = guessers.map(({ guess }) => (guess === UNSEALED ? 0 : score(guess, result.target)));
  const sum = recomputed.reduce((a, b) => a + b, 0);
  const psychic = result.psychicSeat === NO_SEAT ? 0 : Math.floor((sum * 2 + guessers.length) / (guessers.length * 2));
  const isMatch =
    guessers.every(({ seat }, index) => result.points[seat] === recomputed[index]) &&
    psychic === result.psychicPoints &&
    result.ghostGuesses.every((guess, ghost) => score(guess, result.target) === result.ghostPoints[ghost]);
  return <p className={`notice ${isMatch ? 'notice-ok' : 'notice-error'}`}>{isMatch ? 'Recomputed in your browser: every score matches the contract.' : 'Recomputed scores do not match the contract.'}</p>;
}
