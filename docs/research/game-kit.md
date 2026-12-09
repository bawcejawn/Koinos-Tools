# Game kit

## Item 112: Game kit

**Real-world use.** A small game (the ones under Play, or anyone's) wants players to come back each day and to
compare scores. The game kit is one contract per game that keeps daily check-ins and streaks, streak badges and
badges the game names, and top-10 leaderboards, so every game reuses one reviewed contract instead of writing its own.

**What exists (checked 2026-12-09).** No shared check-in, streak or leaderboard contract was found for Koinos: not
in the official repos, docs.koinos.io, npm (`koinos`) or the GitHub topic `koinos`. Knode Games (Carl's, proprietary)
runs its own games; we take no code or design from it. Other chains have daily check-in and leaderboard contracts
(for example Solidity "daily reward" tutorials and B3's leaderboards); the idea is common, the code here is our own.
The set-up signed by the contract key, the direct-call check and the owner hand-over come from our community polls
contract (tools/community-polls).

**How it is built.**
- One AssemblyScript contract per game, template `koinos-tools-game-kit/1`, built with the same pinned compiler as
  our other templates. It is SEALED: put on the chain with every authorizes switch on, and its authorize always says
  no, so nobody (not even the game's key or owner) can change its code or act as it. A new version is a new game.
- It never calls another contract and holds no tokens: there is nothing to steal, and no reentrancy through tokens.
  No stored lock (the independent review showed one could get stuck if a calling contract ignores a failure):
  instead every change checks who signed first (a smart wallet's authorize runs then), reads after that, and
  makes every check before its first write.
- Check-ins: once per UTC day (block time / 86,400,000), signed by the player; the very next day grows the streak,
  a gap restarts it at 1; streaks of 3, 7, 30 and 100 days earn badges 1 to 4 for good.
- Badges 5 to 63: the owner names them and gives or takes them back. All of a player's badges fit in one number.
- Leaderboards: any board number the game picks (a week, a level). Each keeps every wallet's best and the top 10,
  best first; a tie keeps the earlier score first. A score must beat the wallet's own best and stay at or under the
  game's highest score (set once, 0 = none). The owner can take a score off a board (a cheat or a typo).
- Who posts scores is fixed at set-up: each player (just for fun: nobody can prove a browser game's score) or only
  the owner (who checks a score first, for boards that matter).
- Reading uses the starter kit's read-only client and fixed decoding (no ABI from the chain); sending uses the
  escrow's checked pipeline in the person's own wallet. Mainnet uploads wait for the contract audits (Carl,
  2026-12-08), so `deployGame` refuses mainnet for now.
