import { asc, eq, ne } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PlayerPicker } from "@/components/PlayerPicker";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { friendships, users } from "@/lib/db/schema";

export default async function NewGame() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");

  const [everyone, friendRows] = await Promise.all([
    db()
      .select({ id: users.id, username: users.username, displayName: users.displayName })
      .from(users)
      .where(ne(users.id, me.id))
      .orderBy(asc(users.username)),
    db().select({ id: friendships.friendId }).from(friendships).where(eq(friendships.userId, me.id)),
  ]);
  const friendIds = new Set(friendRows.map((f) => f.id));
  const players = everyone.map((u) => ({ ...u, isFriend: friendIds.has(u.id) }));

  return (
    <div className="stack">
      <p>
        <Link href="/">← Your games</Link>
      </p>
      <PlayerPicker players={players} />
    </div>
  );
}
