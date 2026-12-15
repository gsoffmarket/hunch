import { copy } from './copy';

const ROWS = [
  ['The target (0 to 63)', 'Only the Psychic, until the reveal', 'If anyone could read it, every guess would score 4.'],
  ['Each guess', 'Its guesser, then everyone at the reveal', 'Otherwise later guessers copy the best-looking needle.'],
  ['The nudge', 'Its guesser only', 'A public nudge would turn the second look into a shared clue.'],
  ['Ghost guesses', 'Nobody, until the reveal', 'Drawn by the contract with FHE randomness, like the target.'],
  ['The clue and the card', 'Everyone, at once', 'Public by design.'],
];

export function How() {
  return (
    <div className="stack" style={{ gap: 32 }}>
      <section className="stack">
        <h2>{copy.how.title}</h2>
        <p className="dim">
          The contract draws the target with Zama’s FHE randomness. Nobody chose it, and it is stored only as a ciphertext
          handle. The contract grants exactly one wallet, the Psychic’s, the right to decrypt it.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Value</th>
                <th>Who can read it</th>
                <th>Why it stays hidden</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([value, who, why]) => (
                <tr key={value}>
                  <td>{value}</td>
                  <td>{who}</td>
                  <td className="dim">{why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="stack">
        <h3>When it opens</h3>
        <p className="dim">
          When the last guess is sealed, or the deadline passes, the contract marks the target and every guess as publicly
          decryptable. Any player’s browser then fetches the cleartexts and a signed proof from Zama’s network and sends them
          back. The contract checks the proof against its own list of handles before it stores a single score, so a forged or
          reordered result is refused.
        </p>
        <p className="dim">
          A room that stalls before the reveal can be expired by anyone after ten minutes. Its secrets are never opened.
        </p>
      </section>
      <section className="stack">
        <h3>Why not commit and reveal?</h3>
        <p className="dim">
          Someone has to choose the target. If the Psychic chooses it, they can agree it with a friend in advance. If it comes
          from the block hash, everyone can read it. FHE gives a target nobody chose and nobody can read, yet exactly one named
          player can decrypt.
        </p>
      </section>
      <section className="stack">
        <h3>What this does not promise</h3>
        <p className="dim">{copy.how.trust}</p>
        <p className="dim">{copy.home.publicNote}</p>
        <p className="dim">{copy.disclaimer}</p>
      </section>
    </div>
  );
}
