import { asc } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { getLeaderboard } from "@/lib/game/store";

export default async function StatsPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");

  const [rows, everyone] = await Promise.all([
    getLeaderboard(db()),
    db().select({ id: users.id, username: users.username, displayName: users.displayName }).from(users).orderBy(asc(users.username)),
  ]);
  const byId = new Map(everyone.map((u) => [u.id, u]));
  const withGames = new Set(rows.map((r) => r.userId));
  const noGames = everyone.filter((u) => !withGames.has(u.id));

  return (
    <div className="stack">
      <h1>Stats</h1>
      <section className="card stack">
        <p className="hint">Finished games only. Tap a player for their details.</p>
        <table className="stats-table">
          <thead>
            <tr>
              <th>Player</th>
              <th title="Games">G</th>
              <th title="Wins">W</th>
              <th title="Losses">L</th>
              <th title="Draws">D</th>
              <th title="Average final score">Avg</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const u = byId.get(r.userId);
              if (!u) return null;
              return (
                <tr key={r.userId} className={r.userId === me.id ? "me" : ""}>
                  <td>
                    <Link href={`/stats/${u.username}`}>{u.displayName}</Link>
                  </td>
                  <td>{r.games}</td>
                  <td>{r.wins}</td>
                  <td>{r.losses}</td>
                  <td>{r.draws}</td>
                  <td>{r.averageScore}</td>
                </tr>
              );
            })}
            {noGames.map((u) => (
              <tr key={u.id} className={u.id === me.id ? "me" : ""}>
                <td>
                  <Link href={`/stats/${u.username}`}>{u.displayName}</Link>
                </td>
                <td>0</td>
                <td colSpan={4} className="hint">
                  no finished games
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
