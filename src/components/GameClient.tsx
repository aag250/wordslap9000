"use client";

import { ExchangeIcon, PassIcon, PlayIcon, RecallIcon, ShuffleIcon } from "./Icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { AutoRefresh } from "@/components/AutoRefresh";
import type { Placement, Tile } from "@/lib/db/schema";
import { BOARD_SIZE, CENTER } from "@/lib/game/board";
import { analyzePlay, FIRST_PLAY_PREMIUM_MIN_LENGTH, GameError } from "@/lib/game/engine";
import type { GameView, LoggedWord, MoveView } from "@/lib/game/store";
import { latestChallenge, type ChallengeResult } from "@/lib/game/challengeResult";
import { getDefinition, type Definition, type Sense } from "@/lib/definitions";
import { MIN_BAG_FOR_EXCHANGE, RACK_SIZE, tilePoints } from "@/lib/game/tiles";
import {
  acceptEndAction,
  agreeWordAction,
  challengeAction,
  exchangeAction,
  passAction,
  playAction,
  proposeWordAction,
  rejectWordAction,
  rematchAction,
  resignAction,
  type ActionState,
} from "@/lib/game/actions";
import type { Proposal } from "@/lib/game/proposals";

const POLL_MS = 5000;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

/** A tile the player has put on the board but not yet played. */
type Draft = { row: number; col: number; rackIndex: number; letter: string };

/** What is being dragged: a tile from the rack, or one already put on the board this turn. */
type DragSource = { kind: "rack" | "draft"; rackIndex: number };

/** Where a dragged tile would land. */
type DropTarget = { kind: "square"; row: number; col: number } | { kind: "rack"; pos: number | null };

/** Movement (px) before a press becomes a drag rather than a tap. */
const DRAG_THRESHOLD = 8;

function dropTargetAt(x: number, y: number): DropTarget | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  const sq = el?.closest<HTMLElement>("[data-row]");
  if (sq) return { kind: "square", row: Number(sq.dataset.row), col: Number(sq.dataset.col) };
  const slot = el?.closest<HTMLElement>("[data-rack-pos]");
  if (slot) return { kind: "rack", pos: Number(slot.dataset.rackPos) };
  if (el?.closest("[data-rack]")) return { kind: "rack", pos: null };
  return null;
}

export function GameClient({ view, proposals, version }: { view: GameView; proposals: Proposal[]; version: string }) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [status, setStatus] = useState<ActionState>(undefined);

  // Players can arrange tiles on the board at any time; only playing waits for their turn.
  const mePlayer = view.players.find((p) => p.seat === view.mySeat);
  const canArrange = view.status === "active" && mePlayer?.status === "active";

  // Local, unsaved state, which refers to rack tiles by index. It's reset during render whenever the
  // rack changes: stale indices must never be used (the rack can shrink). Other players' moves don't
  // change the rack, so tiles being arranged while waiting survive them.
  const freshOrder = view.myRack.map((_, i) => i);
  const rackKey = view.myRack.map((t) => (t.blank ? "?" : t.letter)).join("");
  const [seenRackKey, setSeenRackKey] = useState(rackKey);
  const [orderState, setOrder] = useState<number[]>(freshOrder);
  const [draftsState, setDrafts] = useState<Draft[]>([]);
  const [selectedState, setSelected] = useState<number | null>(null);
  const [exchangingState, setExchanging] = useState<Set<number> | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  // Board zoom: a double-tap on the board toggles it. The rack and buttons stay outside the zoomed area.
  const [zoomed, setZoomed] = useState(false);
  const boardArea = useRef<HTMLDivElement>(null);
  const zoomFocus = useRef<{ row: number; col: number } | null>(null);
  const lastTap = useRef<{ time: number; row: number; col: number; drafts: Draft[]; selected: number | null } | null>(null);
  const [blankFor, setBlankFor] = useState<{ row: number; col: number; rackIndex: number } | null>(null);
  const stale = seenRackKey !== rackKey;
  if (stale) {
    setSeenRackKey(rackKey);
    setOrder(freshOrder);
    setDrafts([]);
    setSelected(null);
    setExchanging(null);
    setBlankFor(null);
  }
  // A tile arranged on a square someone has since played on goes back to the rack.
  const bumped = stale ? [] : draftsState.filter((d) => view.board[d.row]![d.col]);
  if (bumped.length > 0) {
    setDrafts(draftsState.filter((d) => !view.board[d.row]![d.col]));
    setStatus({ message: `${bumped.length === 1 ? "A tile was" : "Tiles were"} moved back to your rack: that square was just played.` });
  }
  const order = stale ? freshOrder : orderState;
  const drafts = stale ? [] : draftsState.filter((d) => !view.board[d.row]![d.col]);
  const selected = stale ? null : selectedState;
  const exchanging = stale ? null : exchangingState;

  // Drag and drop (pointer events, so it works with touch as well as a mouse).
  const [ghost, setGhost] = useState<{ tile: Tile; x: number; y: number } | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const suppressClick = useRef(false);
  const ghostSource = useRef<number | null>(null);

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
      return analyzePlay(view.board, placements, view.layout);
    } catch (e) {
      return { error: e instanceof GameError ? e.message : "Invalid play" };
    }
  }, [drafts, view.board]);

  const lastPlay = new Set((view.pendingPlay?.placements ?? []).map((p) => p.row * BOARD_SIZE + p.col));
  const challengeResult = useMemo(() => latestChallenge(view.recentMoves), [view.recentMoves]);
  const challengeSquares = new Map(
    (challengeResult?.placements ?? []).map((p) => [p.row * BOARD_SIZE + p.col, challengeResult!.outcome] as const),
  );
  const draftAt = (r: number, c: number) => drafts.find((d) => d.row === r && d.col === c);
  const nameOf = (seat: number) => view.players.find((p) => p.seat === seat)?.displayName ?? "?";

  function run(fn: () => Promise<ActionState>) {
    setStatus(undefined);
    startTransition(async () => {
      const result = await fn();
      if (result?.goHome) {
        router.push("/");
        return;
      }
      setStatus(result);
      if (!result?.error) router.refresh();
    });
  }

  function moveInRack(rackIndex: number, pos: number) {
    const without = order.filter((i) => i !== rackIndex);
    without.splice(Math.min(pos, without.length), 0, rackIndex);
    setOrder(without);
  }

  function drop(src: DragSource, target: DropTarget | null) {
    if (target?.kind === "square") {
      const { row, col } = target;
      if (!canArrange || view.board[row]![col] || draftAt(row, col)) return;
      const others = drafts.filter((d) => d.rackIndex !== src.rackIndex);
      const moving = drafts.find((d) => d.rackIndex === src.rackIndex);
      const tile = view.myRack[src.rackIndex]!;
      if (moving) setDrafts([...others, { ...moving, row, col }]);
      else if (tile.blank) setBlankFor({ row, col, rackIndex: src.rackIndex });
      else setDrafts([...others, { row, col, rackIndex: src.rackIndex, letter: tile.letter }]);
      return;
    }
    // Dropped anywhere else: a tile from the board goes back to the rack.
    if (src.kind === "draft") setDrafts(drafts.filter((d) => d.rackIndex !== src.rackIndex));
    if (target?.kind === "rack" && target.pos !== null) moveInRack(src.rackIndex, target.pos);
  }

  function startDrag(e: React.PointerEvent, src: DragSource) {
    if (exchanging || busy || (e.pointerType === "mouse" && e.button !== 0)) return;
    const draft = drafts.find((d) => d.rackIndex === src.rackIndex);
    const rackTile = view.myRack[src.rackIndex]!;
    const tile: Tile = src.kind === "draft" && draft ? { letter: draft.letter, blank: rackTile.blank } : rackTile;
    const startX = e.clientX;
    const startY = e.clientY;
    let active = false;

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
        active = true;
        setSelected(null);
      }
      ev.preventDefault();
      setGhost({ tile, x: ev.clientX, y: ev.clientY });
      const t = dropTargetAt(ev.clientX, ev.clientY);
      setHoverKey(t?.kind === "square" ? `${t.row}-${t.col}` : null);
    };
    const finish = (ev: PointerEvent | null) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setGhost(null);
      setHoverKey(null);
      if (!active || !ev) return;
      // The browser follows pointerup with a click; don't treat it as a tap.
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      drop(src, dropTargetAt(ev.clientX, ev.clientY));
    };
    const onUp = (ev: PointerEvent) => finish(ev);
    const onCancel = () => finish(null);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  // Centre the zoomed board on the square that was double-tapped.
  useEffect(() => {
    const area = boardArea.current;
    if (!area) return;
    if (!zoomed) {
      area.scrollTo(0, 0);
      return;
    }
    const f = zoomFocus.current;
    const sq = f && area.querySelector<HTMLElement>(`[data-row="${f.row}"][data-col="${f.col}"]`);
    if (!sq) return;
    const a = area.getBoundingClientRect();
    const q = sq.getBoundingClientRect();
    area.scrollTo(
      area.scrollLeft + q.left - a.left - (a.width - q.width) / 2,
      area.scrollTop + q.top - a.top - (a.height - q.height) / 2,
    );
  }, [zoomed]);

  /** A tap on a square. Two quick taps on the same square zoom instead, and undo the first tap's effect. */
  function tapSquare(row: number, col: number) {
    const now = Date.now();
    const prev = lastTap.current;
    if (prev && now - prev.time < 350 && prev.row === row && prev.col === col) {
      lastTap.current = null;
      setDrafts(prev.drafts);
      setSelected(prev.selected);
      zoomFocus.current = { row, col };
      setZoomed(!zoomed);
      return;
    }
    lastTap.current = { time: now, row, col, drafts, selected };
    onSquare(row, col);
  }

  function onSquare(row: number, col: number) {
    if (!canArrange || exchanging) return;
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
    lastTap.current = null;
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
    <div className="game">
      {(view.status === "active" || proposals.some((p) => !p.approvedAt)) && (
        <AutoRefresh endpoint={`/api/game/${view.id}/version`} version={version} intervalMs={POLL_MS} />
      )}
      <Scoreboard view={view} />
      {challengeResult && <ChallengeBanner view={view} result={challengeResult} />}

      <div className={zoomed ? "board-area zoomed" : "board-area"} ref={boardArea}>
        <div className="board" role="grid" aria-label="Board">
          {Array.from({ length: BOARD_SIZE }, (_, r) =>
            Array.from({ length: BOARD_SIZE }, (_, c) => {
              const tile = view.board[r]![c];
              const draft = draftAt(r, c);
              const premium = view.layout[r]![c];
              const cls = [
                "sq",
                premium ? `p-${premium}` : "",
                r === CENTER && c === CENTER ? "center" : "",
                tile ? "filled" : "",
                draft ? "draft" : "",
                lastPlay.has(r * BOARD_SIZE + c) ? "last" : "",
                challengeSquares.has(r * BOARD_SIZE + c) ? `challenge-${challengeSquares.get(r * BOARD_SIZE + c)}` : "",
                hoverKey === `${r}-${c}` ? "drop-target" : "",
              ].join(" ");
              const shown: Tile | null = tile ?? (draft ? { letter: draft.letter, blank: view.myRack[draft.rackIndex]!.blank } : null);
              return (
                <button
                  key={`${r}-${c}`}
                  className={cls}
                  data-row={r}
                  data-col={c}
                  onClick={() => !suppressClick.current && tapSquare(r, c)}
                  onPointerDown={draft ? (e) => startDrag(e, { kind: "draft", rackIndex: draft.rackIndex }) : undefined}
                  aria-label={`row ${r + 1} column ${c + 1}`}
                >
                  {shown ? <TileFace tile={shown} /> : <span className="premium">{r === CENTER && c === CENTER ? "★" : premium ?? ""}</span>}
                </button>
              );
            }),
          )}
        </div>
      </div>

      <div className="controls">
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
              {view.randomBoard && " · random board"}
            </p>

            {me && me.status === "active" && (
              <div className="rack" data-rack>
                {order.map((i, pos) => {
                  const tile = view.myRack[i]!;
                  if (placedIdx.has(i)) return <span key={i} className="rack-slot" data-rack-pos={pos} />;
                  const cls = [
                    "rack-tile",
                    selected === i ? "selected" : "",
                    exchanging?.has(i) ? "selected" : "",
                    ghost && !drafts.some((d) => d.rackIndex === i) && ghostSource.current === i ? "dragging" : "",
                  ].join(" ");
                  return (
                    <button
                      key={i}
                      className={cls}
                      data-rack-pos={pos}
                      onClick={() => !suppressClick.current && onRackTile(i)}
                      onPointerDown={(e) => {
                        ghostSource.current = i;
                        startDrag(e, { kind: "rack", rackIndex: i });
                      }}
                    >
                      <TileFace tile={tile} />
                    </button>
                  );
                })}
              </div>
            )}

            {canArrange && !exchanging && (
              <div className="row wrap">
                <button
                  disabled={busy || !view.isMyTurn || !preview || "error" in preview}
                  onClick={() => run(() => playAction(view.id, placements))}
                >
                  <PlayIcon />
                  {preview && !("error" in preview) ? (
                    <>
                      {`${view.isMyTurn ? "Play " : ""}${preview.words[0]!.word} · `}
                      <span className="play-score">{preview.score}</span>
                    </>
                  ) : view.isMyTurn ? (
                    "Play"
                  ) : (
                    "Not your turn"
                  )}
                </button>
                {drafts.length > 0 ? (
                  <button className="secondary" onClick={() => { lastTap.current = null; setDrafts([]); }}>
                    <RecallIcon /> Recall
                  </button>
                ) : (
                  <button
                    className="secondary"
                    onClick={() => setOrder([...order].sort(() => Math.random() - 0.5))}
                  >
                    <ShuffleIcon /> Shuffle
                  </button>
                )}
                {view.isMyTurn && (
                  <>
                    <button
                      className="secondary"
                      disabled={busy || view.bagCount < MIN_BAG_FOR_EXCHANGE}
                      onClick={() => {
                        setDrafts([]);
                        setSelected(null);
                        setExchanging(new Set());
                      }}
                    >
                      <ExchangeIcon /> Exchange
                    </button>
                    <button className="secondary" disabled={busy} onClick={() => run(() => passAction(view.id))}>
                      <PassIcon /> Pass
                    </button>
                  </>
                )}
              </div>
            )}
            {preview && "error" in preview && <p className="hint">{preview.error}</p>}
            {preview &&
              !("error" in preview) &&
              view.board.every((row) => row.every((t) => !t)) &&
              preview.words[0]!.word.length < FIRST_PLAY_PREMIUM_MIN_LENGTH && (
                <p className="hint">
                  First word: premium squares count only for words of {FIRST_PLAY_PREMIUM_MIN_LENGTH}+ letters.
                </p>
              )}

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
      </div>

      <LogStrip
        moves={view.recentMoves}
        onOpen={() => setLogOpen(true)}
        votes={proposals.filter((p) => p.needsMyVote).length}
      >
        {view.canChallenge && view.pendingPlay && (
          <>
            <button disabled={busy} onClick={() => run(() => challengeAction(view.id))}>
              Challenge
            </button>
            {view.canAcceptEnd && (
              <button className="secondary" disabled={busy} onClick={() => run(() => acceptEndAction(view.id))}>
                Accept
              </button>
            )}
          </>
        )}
      </LogStrip>

      {logOpen && (
        <div className="overlay sheet-backdrop" onClick={() => setLogOpen(false)}>
          <div className="card sheet" role="dialog" aria-label="Moves" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <h2>Moves</h2>
              <button className="link close" onClick={() => setLogOpen(false)} aria-label="Close moves">
                ×
              </button>
            </div>
            <div className="sheet-body">
              <MoveLog moves={view.recentMoves} />
              <DictionaryChanges gameId={view.id} proposals={proposals} canPropose={me?.status === "active"} />
              {view.status === "active" && me?.status === "active" && (
                <p>
                  <button
                    className="link danger"
                    disabled={busy}
                    onClick={() => {
                      if (confirm("Resign this game?")) {
                        setLogOpen(false);
                        run(() => resignAction(view.id));
                      }
                    }}
                  >
                    Resign
                  </button>{" "}
                  <small>
                    · {nameOf(view.turnSeat)} times out {new Date(view.timeoutAt).toLocaleDateString()} if they don't
                    move
                  </small>
                </p>
              )}
              <p>
                <Link href="/">← All games</Link>
              </p>
            </div>
          </div>
        </div>
      )}

      {ghost && (
        <div className="drag-ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden>
          <TileFace tile={ghost.tile} />
        </div>
      )}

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

/** Says what a challenge decided, to everyone in the game, until the next move. */
function ChallengeBanner({ view, result }: { view: GameView; result: ChallengeResult }) {
  const name = (seat: number) => view.players.find((p) => p.seat === seat)?.displayName ?? "?";
  const you = (seat: number) => seat === view.mySeat;
  const challenger = you(result.challengerSeat) ? "You" : name(result.challengerSeat);
  const owner = you(result.challengedSeat) ? "your" : `${name(result.challengedSeat)}'s`;
  const words = result.words.join(", ");
  const won = result.outcome === "won";
  const bad = result.invalidWords.join(", ");
  return (
    <div className={`challenge-banner ${won ? "won" : "lost"}`} role="status" data-challenge={result.outcome}>
      <strong>{won ? "Word challenge won" : "Word challenge lost"}</strong>
      <span>
        {challenger} challenged {owner} {words}.{" "}
        {won
          ? `${bad} ${result.invalidWords.length === 1 ? "isn't a word" : "aren't words"}: the word stays on the board, but ${
              you(result.challengerSeat) ? "you get" : `${challenger} gets`
            } its ${result.points} points${you(result.challengedSeat) ? " instead of you" : ""}.`
          : `It's a word, so it stands and ${you(result.challengerSeat) ? "you lose" : `${challenger} loses`} a turn.`}
      </span>
    </div>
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
          {p.status === "active" ? (
            <span className="rack-count" role="img" aria-label={`${p.rackCount} tiles`} title={`${p.rackCount} tiles`}>
              {Array.from({ length: Math.max(RACK_SIZE, p.rackCount) }, (_, i) => (
                <i key={i} className={i < p.rackCount ? "full" : ""} />
              ))}
            </span>
          ) : (
            <small>{p.status === "resigned" ? "resigned" : "timed out"}</small>
          )}
          {p.skipNextTurn && <small>skips next turn</small>}
        </div>
      ))}
    </div>
  );
}

/** Which word's definition is open in a log line, and how to toggle it. */
type WordToggle = { open: string | null; toggle: (word: string) => void };

function describe(m: MoveView, t: WordToggle): ReactNode {
  switch (m.type) {
    case "play":
      return (
        <>
          {m.displayName} played <Words words={m.words ?? []} t={t} /> for {m.score}
          {m.usedAllTiles ? " (all 7 tiles!)" : ""}
        </>
      );
    case "exchange":
      return `${m.displayName} exchanged ${m.exchangedCount} tile${m.exchangedCount === 1 ? "" : "s"}`;
    case "pass":
      return `${m.displayName} passed`;
    case "challenge_won":
      return (
        <>
          {m.displayName} challenged:{" "}
          <Words words={(m.invalidWords ?? []).map((word) => ({ word, score: 0, valid: false }))} t={t} /> not
          allowed: the word stays, challenger gets {m.score} points
        </>
      );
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

/** Words in the log: green (valid, tap for its definition), red (not in the dictionary), or plain (still challengeable). */
function Words({ words, t }: { words: LoggedWord[]; t: WordToggle }) {
  return (
    <>
      {words.map((w, i) => (
        <span key={i}>
          {i > 0 && ", "}
          <Word word={w} t={t} />
        </span>
      ))}
    </>
  );
}

function Word({ word, t }: { word: LoggedWord; t: WordToggle }) {
  if (word.valid === undefined) return <span className="word">{word.word}</span>;
  if (!word.valid) return <span className="word bad" title="Not in the dictionary">{word.word}</span>;
  return (
    <button className="word good" aria-expanded={t.open === word.word} onClick={() => t.toggle(word.word)}>
      {word.word}
    </button>
  );
}

/** One log line; a tapped word's definition opens below the whole line. */
function MoveLine({ move }: { move: MoveView }) {
  const [open, setOpen] = useState<string | null>(null);
  const t: WordToggle = { open, toggle: (w) => setOpen(open === w ? null : w) };
  return (
    <li>
      {describe(move, t)}
      {open && <DefinitionPanel key={open} word={open} onClose={() => setOpen(null)} />}
    </li>
  );
}

function DefinitionPanel({ word, onClose }: { word: string; onClose: () => void }) {
  const [state, setState] = useState<{ status: "loading" } | { status: "done"; def: Definition | null } | { status: "error" }>({
    status: "loading",
  });
  useEffect(() => {
    let cancelled = false;
    getDefinition(word).then(
      (def) => !cancelled && setState({ status: "done", def }),
      () => !cancelled && setState({ status: "error" }),
    );
    return () => {
      cancelled = true;
    };
  }, [word]);

  return (
    <span className="definition" role="region" aria-label={`Definition of ${word}`}>
      <button className="link close" onClick={onClose} aria-label="Close definition">
        ×
      </button>
      {state.status === "loading" && <span className="hint">Looking up {word}…</span>}
      {state.status === "error" && <span className="hint">Couldn&apos;t reach Wiktionary. Try again later.</span>}
      {state.status === "done" && !state.def && <span className="hint">No definition found for {word}.</span>}
      {state.status === "done" && state.def && (
        <>
          <Senses word={state.def.word} senses={state.def.senses} />
          {state.def.base && <Senses word={state.def.base.word} senses={state.def.base.senses} />}
          <a
            className="source"
            href={`https://en.wiktionary.org/wiki/${encodeURIComponent(word.toLowerCase())}`}
            target="_blank"
            rel="noreferrer"
          >
            Wiktionary
          </a>
        </>
      )}
    </span>
  );
}

function Senses({ word, senses }: { word: string; senses: Sense[] }) {
  return (
    <span className="senses">
      <strong>{word.toLowerCase()}</strong>
      {senses.map((s, i) => (
        <span key={i} className="sense">
          <em>{s.partOfSpeech.toLowerCase()}</em>
          <ol>
            {s.definitions.map((d, j) => (
              <li key={j}>{d}</li>
            ))}
          </ol>
        </span>
      ))}
    </span>
  );
}

function MoveLog({ moves }: { moves: MoveView[] }) {
  if (moves.length === 0) return <p className="hint">No moves yet.</p>;
  return (
    <ul className="move-log">
      {moves.map((m) => (
        <MoveLine key={m.seq} move={m} />
      ))}
    </ul>
  );
}

const NO_TOGGLE: WordToggle = { open: null, toggle: () => {} };

/**
 * One line at the bottom of the game screen: the latest play or move, plus any buttons for it
 * (Challenge, Accept). Tapping the line opens the whole log.
 */
function LogStrip({
  moves,
  onOpen,
  votes,
  children,
}: {
  moves: MoveView[];
  onOpen: () => void;
  votes: number;
  children?: React.ReactNode;
}) {
  const latest = moves.find((m) => m.type === "play" && children) ?? moves[0];
  return (
    <div className="log-strip" onClick={onOpen}>
      <span className="latest">{latest ? describe(latest, NO_TOGGLE) : <span className="hint">No moves yet</span>}</span>
      {children && (
        <span className="actions" onClick={(e) => e.stopPropagation()}>
          {children}
        </span>
      )}
      <button
        className={votes ? "log-open vote" : "secondary log-open"}
        aria-label={votes ? `Moves (${votes} dictionary vote${votes === 1 ? "" : "s"} needed)` : "Moves"}
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
      >
        {votes ? "Vote ›" : children ? "›" : "Moves ›"}
      </button>
    </div>
  );
}

/** Dictionary changes proposed in this game (O3), with voting, and a form to propose one. */
function DictionaryChanges({ gameId, proposals, canPropose }: { gameId: string; proposals: Proposal[]; canPropose: boolean }) {
  const [word, setWord] = useState("");
  const [status, setStatus] = useState<ActionState>(undefined);
  const [busy, startTransition] = useTransition();
  const run = (fn: () => Promise<ActionState>, after?: () => void) =>
    startTransition(async () => {
      const result = await fn();
      setStatus(result);
      if (!result?.error) after?.();
    });
  const verb = (p: Proposal) => (p.action === "add" ? "adding" : "removing");

  return (
    <section className="dictionary">
      <h3>Dictionary</h3>
      {proposals.length > 0 && (
        <ul className="proposals">
          {proposals.map((p) => (
            <li key={p.id} className={p.needsMyVote ? "needs-vote" : ""}>
              {p.revokedAt ? (
                <span>
                  <strong>{p.word}</strong> {p.action === "add" ? "added" : "removed"}, then undone by the admin
                </span>
              ) : p.approvedAt ? (
                <span>
                  <strong>{p.word}</strong> {p.action === "add" ? "added to" : "removed from"} the dictionary
                </span>
              ) : (
                <>
                  <span>
                    {p.proposedBy} proposes {verb(p)} <strong>{p.word}</strong>
                    <small>
                      {" "}
                      · waiting for {p.waitingFor.join(", ")}
                    </small>
                  </span>
                  {p.needsMyVote && (
                    <span className="row">
                      <button disabled={busy} onClick={() => run(() => agreeWordAction(p.id))}>
                        Agree
                      </button>
                      <button className="secondary" disabled={busy} onClick={() => run(() => rejectWordAction(p.id))}>
                        Reject
                      </button>
                    </span>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {canPropose && (
        <form className="propose" onSubmit={(e) => e.preventDefault()}>
          <input
            value={word}
            onChange={(e) => setWord(e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())}
            placeholder="WORD"
            aria-label="Word to add or remove"
            autoCapitalize="characters"
            autoComplete="off"
            maxLength={15}
          />
          <button
            type="button"
            className="secondary"
            disabled={busy || word.length < 2}
            onClick={() => run(() => proposeWordAction(gameId, word, "add"), () => setWord(""))}
          >
            Propose adding
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy || word.length < 2}
            onClick={() => run(() => proposeWordAction(gameId, word, "remove"), () => setWord(""))}
          >
            Propose removing
          </button>
        </form>
      )}
      {canPropose && <p className="hint">Every player in this game must agree. Agreed changes apply in all games.</p>}
      {status?.error && <p className="error">{status.error}</p>}
      {status?.message && <p className="ok">{status.message}</p>}
    </section>
  );
}
