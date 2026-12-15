import { useState } from 'react';

import { navigate } from './App';
import { createDemoPlayer, createRoom, demoPlayers, fund, joinRoom, type Player } from './chain';
import { copy } from './copy';
import { Dial } from './Dial';
import { ErrorNotice, Loading, StatusLine, useAction } from './ui';

type Mode = 'friends' | 'local' | 'ghosts';

const SEAT_CHOICES = [2, 3, 4, 5, 6, 7, 8];
const LOCAL_CHOICES = [2, 3, 4];
const GHOST_CHOICES = [0, 1, 2];

/** primaryPlayer is the demo wallet this browser uses for rooms it creates or joins. */
export function primaryPlayer(): Player {
  return demoPlayers()[0] ?? createDemoPlayer();
}

function Choice({ label, options, value, onChange }: { label: string; options: number[]; value: number; onChange: (value: number) => void }) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span className="label">{label}</span>
      <div className="choice">
        {options.map((option) => (
          <button key={option} type="button" aria-pressed={option === value} onClick={() => onChange(option)}>
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

function Setup({ mode, onCancel }: { mode: Mode; onCancel: () => void }) {
  const [seats, setSeats] = useState(mode === 'local' ? 2 : 4);
  const [ghosts, setGhosts] = useState(mode === 'ghosts' ? 2 : 0);
  const [hasSecondLook, setSecondLook] = useState(true);
  const [stage, setStage] = useState<string | null>(null);
  const action = useAction();

  async function create() {
    const roomId = await action.run(async (onStep) => {
      setStage(copy.setup.preparing);
      const players = mode === 'local' ? Array.from({ length: seats }, createDemoPlayer) : [primaryPlayer()];
      await fund(players);

      setStage(copy.setup.creating);
      const [host, ...guests] = players;
      const maxSeats = mode === 'ghosts' ? 1 : seats;
      const id = await createRoom(host, maxSeats, ghosts, hasSecondLook, onStep);

      if (guests.length > 0) {
        setStage(copy.setup.joining);
        await Promise.all(guests.map((guest) => joinRoom(guest, id, () => {})));
      }
      return id;
    });
    setStage(null);
    if (roomId !== undefined) navigate(`/room/${roomId}`);
  }

  const title = { friends: copy.home.friends, local: copy.home.passAndPlay, ghosts: copy.home.ghosts }[mode];
  return (
    <div className="panel stack">
      <div className="spread">
        <h3>{title}</h3>
        <button className="link-button" onClick={onCancel} disabled={action.isBusy}>
          Back
        </button>
      </div>
      {mode === 'friends' && <Choice label={copy.setup.seats} options={SEAT_CHOICES} value={seats} onChange={setSeats} />}
      {mode === 'local' && <Choice label={copy.setup.players} options={LOCAL_CHOICES} value={seats} onChange={setSeats} />}
      {mode !== 'ghosts' && <Choice label={copy.setup.ghosts} options={GHOST_CHOICES} value={ghosts} onChange={setGhosts} />}
      {ghosts > 0 && <p className="dim">{copy.setup.ghostsNote}</p>}
      <label className="toggle">
        <input type="checkbox" checked={hasSecondLook} onChange={(event) => setSecondLook(event.target.checked)} />
        <span>
          <strong>{copy.setup.secondLook}</strong>
          <br />
          <span className="dim">{copy.setup.secondLookNote}</span>
        </span>
      </label>
      <p className="dim">{copy.lobby.demoNote}</p>
      <p className="dim">{copy.home.publicNote}</p>
      <button className="button button-primary button-wide" onClick={create} disabled={action.isBusy}>
        {copy.setup.create}
      </button>
      {stage && <Loading>{stage}</Loading>}
      <StatusLine progress={action.progress} />
      {action.error !== null && <ErrorNotice error={action.error} onRetry={create} />}
    </div>
  );
}

export function Home() {
  const [mode, setMode] = useState<Mode | null>(null);
  return (
    <div className="stack" style={{ gap: 32 }}>
      <section className="home-hero">
        <h1>{copy.tagline}</h1>
        <p className="dim" style={{ fontSize: '1.125rem' }}>
          {copy.pitch}
        </p>
        <Dial left="Cold" right="Hot" idle />
      </section>

      {mode ? (
        <Setup mode={mode} onCancel={() => setMode(null)} />
      ) : (
        <section className="stack" aria-label="Start a game">
          <button className="option option-primary" onClick={() => setMode('friends')}>
            <strong>{copy.home.friends}</strong>
            <span className="dim">{copy.home.friendsHint}</span>
          </button>
          <button className="option" onClick={() => setMode('local')}>
            <strong>{copy.home.passAndPlay}</strong>
            <span className="dim">{copy.home.passAndPlayHint}</span>
          </button>
          <button className="option" onClick={() => setMode('ghosts')}>
            <strong>{copy.home.ghosts}</strong>
            <span className="dim">{copy.home.ghostsHint}</span>
          </button>
        </section>
      )}

      <section className="stack">
        <h3>{copy.home.howToWin}</h3>
        <ol className="rules">
          {copy.home.rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ol>
      </section>
    </div>
  );
}
