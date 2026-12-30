# On the gaming PC

About 15 minutes plus downloads.

## 1. Install

- [ ] Install **Counter-Strike 2**.
- [ ] Steam → Counter-Strike 2 → Properties → **DLC** → tick the **Workshop Tools**. The installer needs
      Valve's compiler from it. You won't have to open the tools.
- [ ] Copy this whole folder over and double-click **`install/install.bat`**. It should end with `Installed.`
- [ ] If CS2 was open, restart it. (The console must be on: Settings → Game → Enable Developer Console.)

## 2. Start

- [ ] Start an **offline match with bots**, Competitive, on **Mirage**, **Ancient** or **Dust2**.
- [ ] Wait until the first round is live, open the console and type **`exec execperience`**.
- [ ] Chat should show `Execperience v0.5.0`.
  - Nothing? Look for a red line about `execperience.vjs` or `point_script` in the console and open an issue with it.
- [ ] Type `exec execperience` again after every map change.

## 3. Self-test (30 seconds)

- [ ] Type **`!selftest`** in chat, stand still, don't shoot.
- [ ] You get four lines starting with `OK` or `BAD`, and a question: did a smoke appear right in front of
      you at once?
- [ ] Copy the console line starting with **`EXEC_REPORT`** and keep it with your answer (or open an issue with both). If
      something is `BAD`, that line tells me what to change.

## 4. Play

- [ ] `!watch b_exec` to see the execute once, then `!bots 2` and `!b_exec`.
- [ ] `!again` after each run, or `!auto`. Add bots as you get better: `!bots 3` … `!bots 0` (everyone).
- [ ] Then attack: `!r3 donk`. You have the bomb and can go where you like.
- [ ] `!a_exec`, `!mix donk` and `!next`, `!rounds`, `!random`, `!stats`.
- [ ] If a bot walks through a wall or stands in the air, note the round and the place.

## Uninstall

Delete `execperience.vjs_c` and `execperience.cfg` from `Counter-Strike Global Offensive\game\csgo\cfg`.

`exec execperience` turns on `sv_cheats`, so this works in offline matches only.
