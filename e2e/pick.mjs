// Shared helper: tick players in the new-game player list and start the game.
export async function pickAndStart(page, usernames) {
  for (const u of usernames) {
    await page.locator(".player-list li", { hasText: new RegExp(`@${u}(?!\\w)`) }).locator('input[type="checkbox"]').check();
  }
  await page.click('button:text-matches("^Start game")');
}

// Opens the move-log sheet (where the full log and Resign live) if it isn't open yet.
export async function openLog(page) {
  const sheet = page.getByRole("dialog", { name: "Moves" });
  if ((await sheet.count()) === 0) {
    await page.getByRole("button", { name: "Moves", exact: true }).click();
    await sheet.waitFor();
  }
}
