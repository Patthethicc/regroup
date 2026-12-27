/** What is stored and why. Keep it true: change it together with the code. */
export const Privacy = () => <div className="prose">
  <h1>Privacy</h1>
  <p>Regroup is a private site for groups of friends. Whoever runs this server is responsible for the data on it.</p>
  <h2>What is stored about you</h2>
  <ul>
    <li><b>From Discord:</b> your user ID and display name. No password, email or friends list.</li>
    <li><b>From you:</b> your Riot IDs, groups, teams, notes, plans, saved drafts and share links.</li>
    <li><b>From Riot:</b> your account's ID, the Ranked Flex games your group played together, and numbers from your last 90 days of Solo Queue games. A Flex game includes all ten players as Riot sends them.</li>
    <li><b>Your sign-in:</b> one cookie, for 30 days. There are no ads and no tracking.</li>
  </ul>
  <h2>Who can see it</h2>
  <p>People in your groups see your name, Riot ID, games and numbers. Players outside your group aren't named in reviews. A share link shows one review to anyone who has it, with names only if its maker chose that.</p>
  <p>Champion pictures come from Riot's site, so your browser contacts Riot to load them. Discord recaps go to the channel your group chose. Questions to the chat are answered by a model on this server and aren't saved. Only the time you asked is kept. If the owner has connected Reddit or Mobalytics, they get the champion names, role and topic of a question, never your words or name.</p>
  <h2>How long it stays</h2>
  <ul>
    <li>Solo Queue numbers: 90 days.</li>
    <li>Scouting reports: 14 days. Share links: up to 30 days.</li>
    <li>Ranked games used for champion numbers: up to 50,000 of the newest this season, without who played them.</li>
    <li>Backups: about a month after something is deleted.</li>
    <li>Everything else: until you or your group delete it.</li>
  </ul>
  <h2>Your choices</h2>
  <p>Under <a href="/account">Account</a> you can download your data, leave a group or delete your account. Notes, plans and drafts you wrote for a group stay there without your name. Flex games stay with the group. If you were added by Riot ID and never signed in, ask the group's owner or a coach to remove you.</p>
</div>

/** Where the numbers come from and how far to trust them. */
export const How = () => <div className="prose">
  <h1>How it works</h1>
  <h2>Reviews</h2>
  <p>Ranked Flex games count when at least four of you were on the same side. The win chance at each minute is how often professional teams won from a similar position. Your games aren't professional games, so read it as a guide to which moments mattered, not as a forecast.</p>
  <p>Advice comes from fixed rules that compare your numbers with professional players in the same role. It points at gaps. A gap isn't proof of why you lost.</p>
  <h2>Ranked comparison</h2>
  <p>"Middle" is the number half of the players in your role are above, from Ranked Flex games between Gold and Emerald. "Better than 60%" means six in ten did worse on that number. One game says little.</p>
  <h2>Trends and practice goals</h2>
  <p>Patterns need several games before they show. A practice goal is called improved only when the change is larger than luck usually makes it.</p>
  <h2>Draft</h2>
  <p>Win chances come from up to 50,000 of this season's newest ranked games: how each champion does in its role, against its lane and next to its team mates. Champions with few games are pulled towards average.</p>
  <p>In a draft, every champion they pick changes your suggestions: how yours do into it, and what's left for them to answer with. "Into them" is the part of the win chance that comes from their picks. The line at the top of the draft page says whether new games are coming in.</p>
  <p>"China" is the Chinese super server, Solo Queue of the country's best players, from <a href="https://101.qq.com" rel="noreferrer" target="_blank">Tencent's champion page</a>. Lines such as "wins 56% into Jax in China" cover all ranks there. The page doesn't say how many games are behind its numbers, so they never change the win chance.</p>
  <p>The gain is small. In a test on about 9,000 games it hadn't seen, it named the winner 55% of the time, hardly more than always naming the side that wins more often. Use it to compare ideas, not to decide for you.</p>
  <h2>Builds and bans</h2>
  <p>These show what people choose, not what works best.</p>
  <h2>Pros</h2>
  <p>Pro builds and lookalikes come from the last year of top-level games on <a href="https://lol.fandom.com" rel="noreferrer" target="_blank">Leaguepedia</a>, under <a href="https://creativecommons.org/licenses/by-sa/3.0/" rel="noreferrer" target="_blank">CC BY-SA 3.0</a>. A lookalike compares style: how much you farm, die, join kills and ward, next to others at your level. It says nothing about skill.</p>
  <h2>In game</h2>
  <p>The page only knows which champions are in the match. It never sees the match itself. Facts come from Riot's published game data. Ripple, the chat, looks up runes, items, lanes and partners in the ranked games we collected before it answers. A small AI model writes the answer and can be wrong. What most players take isn't proof of what wins.</p>
</div>
