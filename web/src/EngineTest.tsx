import { useEffect, useRef, useState } from 'react';

import { browserOptions, openBrowserEngine, threaded } from './browserEngine.ts';
import { Engine } from './engine.ts';
import { classify, display, parse, Review, type Score, TURNS } from './review.ts';

const SAMPLE = `[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

interface Run {
  line: Review;
  scores: Score[];
  verified: Record<number, { best: Score; played: Score }>;
  status: string;
  settings: string;
  loadMs?: number;
  firstPassMs?: number;
  totalMs?: number;
}

const seconds = (ms?: number) => (ms === undefined ? '…' : `${(ms / 1000).toFixed(1)} s`);

export function EngineTest() {
  const [pgn, setPgn] = useState(SAMPLE);
  const [error, setError] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const engine = useRef<Engine | null>(null);
  useEffect(() => () => engine.current?.stop(), []);

  function analyze() {
    engine.current?.stop();
    setRun(null);
    setError('');
    let line: Review;
    try {
      line = new Review(parse(pgn)[0], 'white');
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    const began = performance.now();
    const since = () => performance.now() - began;
    let state: Run = { line, scores: [], verified: {}, status: 'Loading Stockfish…', settings: '' };
    const update = (change: Partial<Run>) => setRun((state = { ...state, ...change }));
    update({});
    const current = new Engine(
      openBrowserEngine,
      (event) => {
        if (event.kind === 'settings') update({ settings: event.text, loadMs: state.loadMs ?? since() });
        if (event.kind === 'score') {
          const scores = state.scores.slice();
          scores[event.ply] = event.score;
          const count = Object.keys(scores).length;
          update({
            scores,
            status: `Analyzed ${count} / ${line.positions.length} positions`,
            firstPassMs: count === line.positions.length ? since() : undefined,
          });
        }
        if (event.kind === 'refining') update({ status: `Refining · ${event.remaining} remaining` });
        if (event.kind === 'verified') {
          update({ verified: { ...state.verified, [event.ply]: { best: event.best, played: event.played } } });
        }
        if (event.kind === 'complete') update({ status: 'Review complete', totalMs: since() });
        if (event.kind === 'failed') update({ status: `Analysis unavailable · ${event.message}` });
      },
      browserOptions(),
    );
    engine.current = current;
    void current.run(line.positions);
  }

  return (
    <main>
      <h1>chessScanner engine test</h1>
      <p>
        Paste a game and press Analyze. Stockfish runs on this computer, and the game never leaves it.
      </p>
      <label htmlFor="pgn">PGN</label>
      <textarea id="pgn" rows={8} value={pgn} onChange={(e) => setPgn(e.target.value)} spellCheck={false} />
      <button onClick={analyze}>Analyze</button>
      {error && <p role="alert">{error}</p>}
      {run && (
        <>
          <p role="status">{run.status}</p>
          <dl>
            <dt>Engine</dt>
            <dd>{run.settings || '…'}</dd>
            <dt>Mode</dt>
            <dd>
              {threaded() ? 'Multi-threaded' : 'Single-threaded fallback'} · {navigator.hardwareConcurrency}{' '}
              processor threads available
            </dd>
            <dt>Engine ready</dt>
            <dd>{seconds(run.loadMs)}</dd>
            <dt>Every move scored</dt>
            <dd>{seconds(run.firstPassMs)}</dd>
            <dt>Review complete</dt>
            <dd>{seconds(run.totalMs)}</dd>
          </dl>
          <Results run={run} />
        </>
      )}
    </main>
  );
}

function Results({ run }: { run: Run }) {
  return (
    <table>
      <thead>
        <tr>
          <th>Move</th>
          <th>Evaluation</th>
          <th>Grade</th>
          <th>Depth</th>
        </tr>
      </thead>
      <tbody>
        {run.line.moves.map((san, n) => {
          const after = run.scores[n];
          const checked = run.verified[n];
          const best = checked?.best ?? run.scores[n - 1];
          const played = checked?.played ?? after;
          const { moves } = run.line.positions[n];
          const grade =
            n && best && played
              ? classify(best, played, moves[n - 1], run.line.positions[n - 1].pos.turn)
              : undefined;
          return (
            <tr key={n}>
              <td>{san}</td>
              <td>{after ? display(after) : '…'}</td>
              <td data-grade={grade}>
                {grade}
                {grade && !checked && TURNS.has(grade) ? ' (provisional)' : ''}
              </td>
              <td>{after?.depth || ''}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
