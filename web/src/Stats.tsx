import { useEffect, useState } from 'react';

import { Link } from './App';
import { readCounters, readLogs } from './chain';
import { copy } from './copy';
import { ErrorNotice, Loading } from './ui';

type Numbers = { rooms: number; rounds: number; abandoned: number; wallets: number; recent: { roomId: bigint; round: number; target: number }[] };

/** RECENT_ROUNDS_MAX caps the list of linked receipts on the page. */
const RECENT_ROUNDS_MAX = 12;

export function Stats() {
  const [numbers, setNumbers] = useState<Numbers | undefined>();
  const [error, setError] = useState<unknown>(null);

  async function load() {
    setError(null);
    try {
      const [counters, logs] = await Promise.all([readCounters(), readLogs()]);
      const wallets = new Set(logs.filter((log) => log.eventName === 'PlayerJoined').map((log) => (log.args as { player: string }).player));
      const recent = logs
        .filter((log) => log.eventName === 'RoundSettled')
        .map((log) => log.args as { roomId: bigint; round: number; target: number })
        .reverse()
        .slice(0, RECENT_ROUNDS_MAX);
      setNumbers({ ...counters, wallets: wallets.size, recent });
    } catch (caught) {
      setError(caught);
    }
  }

  useEffect(() => void load(), []);

  if (error !== null) return <ErrorNotice error={error} onRetry={load} />;
  if (!numbers) return <Loading>Counting rooms on Sepolia</Loading>;

  const figures = [
    ['Rooms created', numbers.rooms],
    ['Rounds completed', numbers.rounds],
    ['Distinct wallets', numbers.wallets],
    ['Rooms abandoned', numbers.abandoned],
  ] as const;

  return (
    <div className="stack" style={{ gap: 28 }}>
      <div className="stack" style={{ gap: 8 }}>
        <h2>{copy.stats.title}</h2>
        <p className="dim">{copy.stats.note}</p>
      </div>
      <div className="seats">
        {figures.map(([label, value]) => (
          <div key={label} className="seat">
            <span className="label">{label}</span>
            <span className="points">{value}</span>
          </div>
        ))}
      </div>
      <section className="stack">
        <h3>Latest rounds</h3>
        {numbers.recent.length === 0 ? (
          <p className="dim">No round has been completed yet.</p>
        ) : (
          <ul className="list">
            {numbers.recent.map(({ roomId, round, target }) => (
              <li key={`${roomId}-${round}`}>
                <Link to={`/room/${roomId}/round/${round}`}>
                  Room {String(roomId)}, round {round}
                </Link>
                <span className="mono dim">target {target}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
