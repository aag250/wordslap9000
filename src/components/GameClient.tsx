"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import type { Placement, Tile } from "@/lib/db/schema";
import { BOARD_SIZE, CENTER, LAYOUT } from "@/lib/game/board";
import { analyzePlay, GameError } from "@/lib/game/engine";
import type { GameView, MoveView } from "@/lib/game/store";
import { MIN_BAG_FOR_EXCHANGE, tilePoints } from "@/lib/game/tiles";
import {
  acceptEndAction,
  challengeAction,
  exchangeAction,
  passAction,
  playAction,
  rematchAction,
  resignAction,
  type ActionState,
} from "@/lib/game/actions";

const POLL_MS = 5000;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

/** A tile the player has put on the board but not yet played. */
type Draft = { row: number; col: number; rackIndex: number; letter: string };

export function GameClient({ view }: { view: GameView }) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [status, setStatus] = useState<ActionState>(undefined);

  // Local, unsaved state. Reset whenever the game moves on.
  const [order, setOrder] = useState<number[]>(() => view.myRack.map((_, i) => i));
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [exchanging, setExchanging] = useState<Set<number> | null>(null);
  const [blankFor, setBlankFor] = useState<{ row: number; col: number; rackIndex: number } | null>(null);

  useEffect(() => {
    setOrder(view.myRack.map((_, i) => i));
    setDrafts([]);
    setSelected(null);
    setExchanging(null);
  }, [view.moveCount, view.myRack]);

  // Poll for other players' moves while the page is visible.
  useEffect(() => {
    if (view.status !== "active") return;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/game/${view.id}/version`, { cache: "no-store" });
        if (!res.ok) return;
        const { moveCount } = (await res.json()) as { moveCount: number };
        if (moveCount !== view.moveCount) router.refresh();
      } catch {
        // Offline for a moment; try again next tick.
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [view.id, view.moveCount, view.status, router]);

  const placedIdx = new Set(drafts.map((d) => d.rackIndex));
  const placements: Placement[] = drafts.map((d) => ({
    row: d.row,
    col: d.col,
    letter: d.letter,
    blank: view.myRack[d.rackIndex]!.blank,
  }));
  const preview = useMemo(() => {
    if (drafts.length === 0) return null;
    try {
      return analyzePlay(view.board, placements);
    } catch (e) {
      return { error: e instanceof GameError ? e.message : "Invalid play" };
    }
  }, [drafts, view.board]);

  const lastPlay = new Set((view.pendingPlay?.placements ?? []).map((p) => p.row * BOARD_SIZE + p.col));
  const draftAt = (r: number, c: number) => drafts.find((d) => d.row === r && d.col === c);
  const nameOf = (seat: number) => view.players.find((p) => p.seat === seat)?.displayName ?? "?";

  function run(fn: () => Promise<ActionState>) {
    setStatus(undefined);
    startTransition(async () => {
      const result = await fn();
      setStatus(result);
      if (!result?.error) router.refresh();
    });
  }

  function onSquare(row: number, col: number) {
    if (!view.isMyTurn || exchanging) return;
    const draft = draftAt(row, col);
    if (draft) {
      setDrafts(drafts.filter((d) => d !== draft));
      return;
    }
    if (view.board[row]![col] || selected === null) return;
    const tile = view.myRack[selected]!;
    if (tile.blank) {
      setBlankFor({ row, col, rackIndex: selected });
    } else {
      setDrafts([...drafts, { row, col, rackIndex: selected, letter: tile.letter }]);
    }
    setSelected(null);
  }

  function onRackTile(i: number) {
    if (exchanging) {
      const next = new Set(exchanging);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      setExchanging(next);
      return;
    }
    setSelected(selected === i ? null : i);
  }

  const me = view.mySeat !== null ? view.players.find((p) => p.seat === view.mySeat) : undefined;
  const winner = view.status === "finished" ? view.players.filter((p) => p.placing === 1) : [];

  return (
    <div className="game stack">
      <Scoreboard view={view} />

      <div className="board" role="grid" aria-label="Board">
        {Array.from({ length: BOARD_SIZE }, (_, r) =>
          Array.from({ length: BOARD_SIZE }, (_, c) => {
            const tile = view.board[r]![c];
            const draft = draftAt(r, c);
            const premium = LAYOUT[r]![c];
            const cls = [
              "sq",
              premium ? `p-${premium}` : "",
              r === CENTER && c === CENTER ? "center" : "",
              tile ? "filled" : "",
              draft ? "draft" : "",
              lastPlay.has(r * BOARD_SIZE + c) ? "last" : "",
            ].join(" ");
            const shown: Tile | null = tile ?? (draft ? { letter: draft.letter, blank: view.myRack[draft.rackIndex]!.blank } : null);
            return (
              <button key={`${r}-${c}`} className={cls} onClick={() => onSquare(r, c)} aria-label={`row ${r + 1} column ${c + 1}`}>
                {shown ? <TileFace tile={shown} /> : <span className="premium">{r === CENTER && c === CENTER ? "★" : premium ?? ""}</span>}
              </button>
            );
          }),
        )}
      </div>

      {view.status === "finished" ? (
        <div className="card stack">
          <h2>
            Game over:{" "}
            {winner.length > 1 ? `tie between ${winner.map((w) => w.displayName).join(" and ")}` : `${winner[0]?.displayName} wins`}
          </h2>
          {me && (
            <form action={rematchAction.bind(null, view.id)}>
              <button type="submit">Rematch</button>
            </form>
          )}
        </div>
      ) : (
        <>
          <p className="turn-line">
            {view.isMyTurn
              ? "Your turn"
              : view.canAcceptEnd
                ? `${nameOf(view.pendingPlay!.seat)} went out. Challenge or accept?`
                : `Waiting for ${nameOf(view.turnSeat)}`}
            {" · "}
            {view.bagCount} in bag
          </p>

          {me && me.status === "active" && (
            <div className="rack">
              {order.map((i) => {
                const tile = view.myRack[i]!;
                if (placedIdx.has(i)) return <span key={i} className="rack-slot" />;
                const cls = ["rack-tile", selected === i ? "selected" : "", exchanging?.has(i) ? "selected" : ""].join(" ");
                return (
                  <button key={i} className={cls} onClick={() => onRackTile(i)}>
                    <TileFace tile={tile} />
                  </button>
                );
              })}
            </div>
          )}

          {view.canChallenge && view.pendingPlay && (
            <div className="card row wrap">
              <span>
                {nameOf(view.pendingPlay.seat)} played {view.pendingPlay.words.map((w) => w.word).join(", ")}
              </span>
              <button disabled={busy} onClick={() => run(() => challengeAction(view.id))}>Challenge</button>
              {view.canAcceptEnd && (
                <button className="secondary" disabled={busy} onClick={() => run(() => acceptEndAction(view.id))}>
                  Accept
                </button>
              )}
            </div>
          )}

          {view.isMyTurn && !exchanging && (
            <div className="row wrap">
              <button
                disabled={busy || !preview || "error" in preview}
                onClick={() => run(() => playAction(view.id, placements))}
              >
                {preview && !("error" in preview) ? `Play ${preview.words[0]!.word} · ${preview.score}` : "Play"}
              </button>
              {drafts.length > 0 ? (
                <button className="secondary" onClick={() => setDrafts([])}>Recall</button>
              ) : (
                <button
                  className="secondary"
                  onClick={() => setOrder([...order].sort(() => Math.random() - 0.5))}
                >
                  Shuffle
                </button>
              )}
              <button
                className="secondary"
                disabled={busy || view.bagCount < MIN_BAG_FOR_EXCHANGE}
                onClick={() => {
                  setDrafts([]);
                  setSelected(null);
                  setExchanging(new Set());
                }}
              >
                Exchange
              </button>
              <button className="secondary" disabled={busy} onClick={() => run(() => passAction(view.id))}>Pass</button>
            </div>
          )}
          {preview && "error" in preview && <p className="hint">{preview.error}</p>}

          {exchanging && (
            <div className="row wrap">
              <span>Tap tiles to swap</span>
              <button
                disabled={busy || exchanging.size === 0}
                onClick={() => run(() => exchangeAction(view.id, [...exchanging].map((i) => view.myRack[i]!.letter)))}
              >
                Exchange {exchanging.size || ""}
              </button>
              <button className="secondary" onClick={() => setExchanging(null)}>Cancel</button>
            </div>
          )}
        </>
      )}

      {status?.error && <p className="error">{status.error}</p>}
      {status?.message && <p className="ok">{status.message}</p>}

      <MoveLog moves={view.recentMoves} />

      {view.status === "active" && me?.status === "active" && (
        <p>
          <button
            className="link danger"
            disabled={busy}
            onClick={() => {
              if (confirm("Resign this game?")) run(() => resignAction(view.id));
            }}
          >
            Resign
          </button>{" "}
          <small>
            · {nameOf(view.turnSeat)} times out {new Date(view.timeoutAt).toLocaleDateString()} if they don't move
          </small>
        </p>
      )}
      <p>
        <Link href="/">← All games</Link>
      </p>

      {blankFor && (
        <div className="overlay" onClick={() => setBlankFor(null)}>
          <div className="card letter-picker" onClick={(e) => e.stopPropagation()}>
            <h2>Blank tile: choose a letter</h2>
            <div className="letters">
              {LETTERS.map((l) => (
                <button
                  key={l}
                  onClick={() => {
                    setDrafts([...drafts, { ...blankFor, letter: l }]);
                    setBlankFor(null);
                  }}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TileFace({ tile }: { tile: Tile }) {
  return (
    <span className={tile.blank ? "tile blank" : "tile"}>
      {tile.letter === "?" ? "" : tile.letter}
      {!tile.blank && <sub>{tilePoints(tile)}</sub>}
    </span>
  );
}

function Scoreboard({ view }: { view: GameView }) {
  return (
    <div className="scoreboard">
      {view.players.map((p) => (
        <div
          key={p.seat}
          className={[
            "score",
            view.status === "active" && p.seat === view.turnSeat ? "on-turn" : "",
            p.status !== "active" ? "out" : "",
          ].join(" ")}
        >
          <span className="name">
            {p.displayName}
            {p.seat === view.mySeat ? " (you)" : ""}
          </span>
          <strong>{p.score}</strong>
          <small>
            {p.status === "resigned" ? "resigned" : p.status === "timed_out" ? "timed out" : `${p.rackCount} tiles`}
            {p.skipNextTurn ? " · skips next turn" : ""}
          </small>
        </div>
      ))}
    </div>
  );
}

function describe(m: MoveView): string {
  switch (m.type) {
    case "play":
      return `${m.displayName} played ${m.words?.map((w) => w.word).join(", ")} for ${m.score}${m.usedAllTiles ? " (all 7 tiles!)" : ""}`;
    case "exchange":
      return `${m.displayName} exchanged ${m.exchangedCount} tile${m.exchangedCount === 1 ? "" : "s"}`;
    case "pass":
      return `${m.displayName} passed`;
    case "challenge_won":
      return `${m.displayName} challenged: ${m.invalidWords?.join(", ")} not allowed, play taken back`;
    case "challenge_lost":
      return `${m.displayName} challenged and was wrong: loses a turn`;
    case "skipped":
      return `${m.displayName}'s turn was skipped`;
    case "resign":
      return `${m.displayName} resigned`;
    case "timeout":
      return `${m.displayName} timed out`;
    case "end_adjustment":
      return `${m.displayName} ${m.score >= 0 ? "+" : ""}${m.score} for tiles left at the end`;
  }
}

function MoveLog({ moves }: { moves: MoveView[] }) {
  if (moves.length === 0) return null;
  return (
    <details className="card" open>
      <summary>Moves</summary>
      <ul className="move-log">
        {moves.map((m) => (
          <li key={m.seq}>{describe(m)}</li>
        ))}
      </ul>
    </details>
  );
}
