* When it is not their turn, users should still be able to play around with putting tiles on the board, they just can't actually play a word until it is their turn. If they put tiles on the board and another player puts tiles on the same spot to create a conflict, the player whose turn it isn't (who was just playing around with tiles) has theirs removed to the tray. 

* Since we have very few players, intead of searching by username, have a list that the user can both search or just select from. 

* Investigate the feasibility of making this a stand-alone android app. Remember that I don't want to actually pay for anything. 

* When starting a game, provide an option to use our "standard" board layout, or a randomized one. The randomized layout has the same distribution of bonus spaces, just in a random location. See if there are any algorithms or statistical distributions that provide a "uniform" layout. Also maintain a rule that on the first turn, there are no bonus tiles for words less than length 4. 

* In the game view, the player section has three rows: name, score, nmber of tiles remaining. Instead of displaying a number for tiles remaining, display tiny little tile icons, which are filled-in for present tiles, and "empty" when the player has a less-than-full rack. 

* On mobile, there should be no vertical scroll. Right now, the player can scroll the entire pane down see the list of words played. Instead, make that a separate pane that scrolls independently. Or, if there isn't enough room, a separate window entirely. Like it could have a preview of the last couple lines, and clicking on it expands a new window in the foreground. 

* Build player statistics (R11). The data is already recorded: every move and challenge is stored. Needs a stats page, overall and per opponent.

* Build the dictionary-change screens (O3): propose adding or removing a word from a game, every player in that game agrees, and an admin page to see and revoke changes. The database tables, and challenges respecting agreed changes, already exist.

* Make sure the admin account `anthony` is registered on the live site (sign-up is open, so anyone could take the name).

* Admin: a way to delete users. The test accounts test_ann, test_ben, test_cyn and test_dee were created on the live site for testing and can't be removed yet.

* Decide whether people outside a game can view it by its link. Right now any logged-in user with the link sees the board, scores and move log (never racks or the bag) but can't act.
