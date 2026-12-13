import { notFound, redirect } from "next/navigation";
import { GameClient } from "@/components/GameClient";
import { getCurrentUser } from "@/lib/auth/session";
import { db, withTransaction } from "@/lib/db";
import { loadWordChecker } from "@/lib/game/dictionary";
import { expireIfStale, getGameView } from "@/lib/game/store";

export default async function GamePage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();

  const isValid = await loadWordChecker(db());
  let view = await getGameView(db(), id, me.id, isValid);
  if (!view) notFound();
  if (view.status === "active" && Date.parse(view.timeoutAt) < Date.now()) {
    await withTransaction((tx) => expireIfStale(tx, id));
    view = (await getGameView(db(), id, me.id, isValid))!;
  }
  return <GameClient view={view} />;
}
