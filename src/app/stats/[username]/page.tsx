import { eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { getPlayerStats } from "@/lib/game/store";

const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : "–");

export default async function PlayerStatsPage({ params }: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  const { username } = await params;
  const [player] = await db()
    .select({ id: users.id, username: users.username, displayName: users.displayName })
    .from(users)
    .where(eq(users.username, decodeURIComponent(username).toLowerCase()));
  if (!player) notFound();

  const s = await getPlayerStats(db(), player.id);
  const names = s.opponents.length
    ? await db()
        .select({ id: users.id, username: users.username, displayName: users.displayName })
        .from(users)
        .where(inArray(users.id, s.opponents.map((o) => o.userId)))
    : [];
  const nameOf = new Map(names.map((n) => [n.id, n]));
  const { wins, losses, draws } = s.results;

  return (
    <div className="stack">
      <h1>
        {player.displayName}
        {player.id === me.id ? " (you)" : ""}
      </h1>

      <section className="card">
        <h2>Results</h2>
        <dl className="stats">
          <dt>Finished games</dt>
          <dd>{s.games}</dd>
          <dt>Won · lost · drawn</dt>
          <dd>
            {wins} · {losses} · {draws}
          </dd>
          <dt>Win rate</dt>
          <dd>{pct(wins, s.games)}</dd>
          <dt>Average final score</dt>
          <dd>{s.averageScore ?? "–"}</dd>
          <dt>Best final score</dt>
          <dd>{s.bestScore ?? "–"}</dd>
        </dl>
      </section>

      <section className="card">
        <h2>Plays</h2>
        <dl className="stats">
          <dt>Plays</dt>
          <dd>{s.plays}</dd>
          <dt>Points per turn</dt>
          <dd>{s.pointsPerTurn ?? "–"}</dd>
          <dt>Best play</dt>
          <dd>
            {s.bestPlay ? (
              <Link href={`/game/${s.bestPlay.gameId}`}>
                {s.bestPlay.words.join(", ")} · {s.bestPlay.score}
              </Link>
            ) : (
              "–"
            )}
          </dd>
          <dt>Best word</dt>
          <dd>{s.bestWord ? `${s.bestWord.word} · ${s.bestWord.score}` : "–"}</dd>
          <dt>Longest word</dt>
          <dd>{s.longestWord ?? "–"}</dd>
          <dt>All-7-tile bonuses</dt>
          <dd>{s.allTilesBonuses}</dd>
        </dl>
      </section>

      <section className="card">
        <h2>Challenges</h2>
        <dl className="stats">
          <dt>Challenges made</dt>
          <dd>{s.challengesMade}</dd>
          <dt>Successful</dt>
          <dd>
            {s.challengesWon} ({pct(s.challengesWon, s.challengesMade)})
          </dd>
          <dt>Own plays challenged</dt>
          <dd>{s.challengedPlays}</dd>
          <dt>Taken back</dt>
          <dd>{s.playsChallengedOff}</dd>
        </dl>
      </section>

      {s.opponents.length > 0 && (
        <section className="card">
          <h2>Against each opponent</h2>
          <table className="stats-table">
            <thead>
              <tr>
                <th>Opponent</th>
                <th title="Games">G</th>
                <th title="Wins">W</th>
                <th title="Losses">L</th>
                <th title="Draws">D</th>
              </tr>
            </thead>
            <tbody>
              {s.opponents.map((o) => {
                const u = nameOf.get(o.userId);
                return (
                  <tr key={o.userId}>
                    <td>{u ? <Link href={`/stats/${u.username}`}>{u.displayName}</Link> : "?"}</td>
                    <td>{o.games}</td>
                    <td>{o.wins}</td>
                    <td>{o.losses}</td>
                    <td>{o.draws}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <p>
        <Link href="/stats">← Everyone</Link>
      </p>
    </div>
  );
}
