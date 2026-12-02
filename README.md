# Codeforces Weakness Report

A Chrome extension that adds an analysis panel to any Codeforces profile page.

## Install (2 minutes)

1. Unzip the folder somewhere permanent (moving it later breaks the extension).
2. Open Chrome and go to `chrome://extensions`
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the folder that contains `manifest.json`.
5. Open `https://codeforces.com/profile/your_handle`
6. Wait a second. The cards appear under the "User activity" box on the same page.

## What it shows

One card under the "User activity" box: your weakest tag at the top with attempted / solved / unsolved / wrong answers and an estimated level, then every tag you have attempted sorted weakest first with your estimated level in it, a fail-rate bar, and a button that expands the full tag list. Under the table, suggested unsolved problems at your level for your three weakest tags.

## Notes

- Data comes from the Codeforces API only. No server, no account, no tracking, nothing leaves your browser.
- Cached locally so the page opens fast: submissions 5 minutes, problem list 24 hours.
- The per-tag level is an **estimate** computed from the ratings of the problems you solved in that tag, not an official Codeforces rating. Tags with fewer than 3 rated solves show "not enough data" instead of a number.
- Gym/ICPC problems are not in `problemset.problems`, so they are left out of the tag analysis (they still count in the total solved).
- Works on any profile, not just your own.
