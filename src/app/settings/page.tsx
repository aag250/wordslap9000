import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";
import { NotificationSettings } from "@/components/NotificationSettings";
import { vapidPublicKey } from "@/lib/push";
import { setTheme } from "./actions";

export default async function SettingsPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <div className="stack">
      <h1>Settings</h1>
      <form action={setTheme} className="card stack">
        <fieldset className="theme-choice">
          <legend>Appearance</legend>
          <label className="check">
            <input type="radio" name="theme" value="light" defaultChecked={theme === "light"} /> Light
          </label>
          <label className="check">
            <input type="radio" name="theme" value="dark" defaultChecked={theme === "dark"} /> Dark
          </label>
        </fieldset>
        <p className="hint">Saved on this device.</p>
        <button type="submit">Save</button>
      </form>
      <NotificationSettings publicKey={vapidPublicKey()} />
    </div>
  );
}
