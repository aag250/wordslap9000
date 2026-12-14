import { asc, eq, ne } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PlayerPicker } from "@/components/PlayerPicker";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { friendships, users } from "@/lib/db/schema";
import { AutoRefresh } from "@/components/AutoRefresh";
import { homeVersion, listGames } from "@/lib/game/store";
import { gamesNeedingMyVote } from "@/lib/game/proposals";

// "You 37 · Ann 14": the viewer first, then everyone else, each labelled with their score.
function scoreLine(players: { userId: string; displayName: string; score: number }[], meId: string) {
  const mine = players.filter((p) => p.userId === meId);
  const others = players.filter((p) => p.userId !== meId);
  return [
    ...mine.map((p) => `You ${p.score}`),
    ...others.map((p) => `${p.displayName} ${p.score}`),
  ].join(" · ");
}

export default async function Home() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");

  const [games, version, everyone, friendRows, voteNeeded] = await Promise.all([
    listGames(db(), me.id),
    homeVersion(db(), me.id),
    db()
      .select({ id: users.id, username: users.username, displayName: users.displayName })
      .from(users)
      .where(ne(users.id, me.id))
      .orderBy(asc(users.username)),
    db().select({ id: friendships.friendId }).from(friendships).where(eq(friendships.userId, me.id)),
    gamesNeedingMyVote(db(), me.id),
  ]);
  const friendIds = new Set(friendRows.map((f) => f.id));
  const players = everyone.map((u) => ({ ...u, isFriend: friendIds.has(u.id) }));
  const active = games.filter((g) => g.status === "active");
  const finished = games.filter((g) => g.status === "finished").slice(0, 10);

  return (
    <div className="stack">
      <AutoRefresh endpoint="/api/home/version" version={version} intervalMs={8000} />
      <h1>Hi, {me.displayName}</h1>

      <section className="card stack">
        <h2>Your games</h2>
        {active.length === 0 && <p>No games going. Start one below.</p>}
        <ul className="game-list">
          {active.map((g) => (
            <li key={g.id}>
              <Link href={`/game/${g.id}`} className={g.isMyTurn ? "game-link my-turn" : "game-link"}>
                <span>
                  {g.players
                    .filter((p) => p.userId !== me.id)
                    .map((p) => p.displayName)
                    .join(", ")}
                </span>
                <span className="game-meta">
                  {voteNeeded.has(g.id) && <strong className="vote-needed">vote needed · </strong>}
                  {g.isMyTurn ? "Your turn" : `${g.players.find((p) => p.isTurn)?.displayName ?? "?"}'s turn`} ·{" "}
                  {scoreLine(g.players, me.id)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {finished.length > 0 && (
          <details open={finished.some((g) => voteNeeded.has(g.id))}>
            <summary>Finished games</summary>
            <ul className="game-list">
              {finished.map((g) => {
                const mine = g.players.find((p) => p.userId === me.id);
                return (
                  <li key={g.id}>
                    <Link href={`/game/${g.id}`} className="game-link">
                      <span>
                        {g.players
                          .filter((p) => p.userId !== me.id)
                          .map((p) => p.displayName)
                          .join(", ")}
                      </span>
                      <span className="game-meta">
                        {voteNeeded.has(g.id) && <strong className="vote-needed">vote needed · </strong>}
                        {mine?.placing !== 1 ? "Lost" : g.players.filter((p) => p.placing === 1).length > 1 ? "Tied" : "Won"} · {scoreLine(g.players, me.id)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </section>

      <PlayerPicker players={players} />
    </div>
  );
}
