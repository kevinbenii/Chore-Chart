# Intelligent Chore Planning

**A household chore planner that builds a fair weekly schedule for the whole family.** Add the people at home (age, the days they are around, how many minutes a day they can help) and the chores you share. The planner assigns every chore so that nobody gets a task they are too young for, nobody is booked on a day they are away, and the work is shared in proportion to each person's free time. Tick chores off as you go, and next week's plan rotates who does what.

It sits inside an educational site on how age-appropriate chores support children's responsibility and cognitive development (originally my Senior Mastery Project).

> **Live demo: https://kevinbenii.github.io/Chore-Chart/**
>
> Plain HTML, CSS and JavaScript modules. No server, no accounts, no tracking: everything stays in your browser.

[![CI](https://github.com/kevinbenii/Chore-Chart/actions/workflows/ci.yml/badge.svg)](https://github.com/kevinbenii/Chore-Chart/actions/workflows/ci.yml)
![License: all rights reserved](https://img.shields.io/badge/license-all%20rights%20reserved-lightgrey)

![Weekly plan for the sample family](docs/screenshot.png)

## Features

- **Smart weekly allocation** that respects age, availability and daily time limits, and balances workload.
- **Rotation**: "Plan next week" moves chores to different people where it can, so the same child is not stuck with the same job.
- **Completion tracking** with per-person progress and a balance score. A "Today" line above the week shows how many of today's chores are done and which are still open (for everyone or one person). "Mark all done" under a day ticks everything left that day, with Undo.
- **Points and streaks:** every chore earns points (one per 5 minutes) when it is ticked off, and each person sees their points and how many days in a row they finished everything, a simple motivator for kids. Four badges (First chore, Halfway, 3-day streak, Full week) show on member cards once earned and as goals on the printable reward chart. "Download points (CSV)" saves everyone's points, chores done and streaks for the week, ready for an allowance spreadsheet. Set an optional "Allowance per point" (kept only in this browser) and the file adds each person's allowance and a total.
- **Points from past weeks:** when you plan a new week, each person's points for the week you are leaving are kept (up to 12 weeks, only in your browser), and a table under the plan adds up the last four.
- **Suggested fix:** when some chores have no helper, the planner names one small change (a few more minutes a day, or one more day for someone) that would staff more of them. Each suggestion is checked by planning the week again.
- **Edit a person:** change someone's name, age, minutes a day or available days in place, then plan again (a new name shows up right away). Their preferences and past points are kept.
- **Edit a chore:** change its name, minutes, times a week or minimum age the same way, without adding it again.
- **Set days for a chore:** when you add or edit a chore, tick the days it has to happen (trash on Tuesday and Friday, say) and the planner uses exactly those days, then fits the flexible chores around them.
- **Undo a removal:** after removing a person or chore, Undo puts it back along with its place in the plan, preferences and past points.
- **Manual override**: reassign any chore; the menu only offers people who can actually take it that day.
- **Starter chores** matched to the ages in your household, based on the site's age guide.
- **Per-person view:** pick a family member to see and print only their chores for the week.
- **Chore trades:** in a person's view, each open chore has a "Trade with..." list of chores held by others that the two could swap without breaking anyone's age, day or time limits. Trade now, or tap "Ask <name>" to send a request link: the other person opens it on the family device and taps Accept or Decline, and the trade is re-checked against the current plan at that moment (a stale or replayed request is refused).
- **Sick or away:** in a person's view, pick a day they can't help and the planner shows who could cover each open chore, within everyone's age, day and time limits, before you hand them over.
- **"Rather not do" preferences:** each person can mark chores they dislike. The planner treats this as a soft cost, never a rule, so fairness and coverage come first. On the sample family, marking each person's most frequent chore cut "rather not" assignments from 13 to 5 with the same coverage and balance.
- **Share links:** send one person a read-only link to their chores for the week. The list lives in the link fragment, so there is no server, account or upload.
- **Copy week as text:** copy everyone's chores (or one person's) as plain text, by day, to paste into a family group chat.
- **Add to calendar:** download one person's week as a calendar file (.ics, one all-day event per chore) for Google, Apple or Outlook calendar, from the planner or from a share link. Built in the browser; nothing is uploaded.
- **Print, export and import** a plan as a file. Plans from the original single-child generator are migrated automatically.
- Responsive and keyboard accessible, with a skip link and labelled controls.

## How the algorithm works

1. **Spread each chore over the week** at an even rhythm (3x a week becomes every two or three days), starting on the day that puts work where the household has the most free time. A chore with set days keeps them.
2. **Greedy pass**: staff the hardest-to-staff chores first (fewest eligible people, then longest), giving each to the eligible person whose load rises least.
3. **Local search**: try moving each chore to someone else, and swapping chores between two people on the same day, while that lowers the objective.
4. **Objective**: the sum of each person's squared share of their free time used (so load is spread evenly), plus small penalties for repeating the same chore within a week and for repeating last week's chores.

Age, availability and daily time limits are hard rules: the planner never breaks them, and `validatePlan` checks every plan independently. If a chore cannot be staffed, it stays open with the reason. The planner is deterministic and runs in about 2 ms.

## Results

Benchmark: 200 synthetic households (1 or 2 adults, 1 to 4 children aged 3 to 18, random days away), each with the starter chores its members are old enough for. The baseline is a classic rotating chore chart: each chore goes to the next person old enough for it. Reproduce with `npm run bench`.

| Metric (mean per household-week) | Rotating chart | Smart planner |
|---|---|---|
| Rule conflicts (too young, away that day, over daily time limit) | 18.3 | **0** |
| Weeks with at least one conflict | 100% | **0%** |
| Load imbalance (SD of each person's share of free time used) | 0.401 | **0.135** (-66%) |
| Busiest person: share of their free time used | 167% | **97%** |
| Chore slots that can really happen as planned | 69.3% | **83.3%** |
| Same person, same chore slot as last week (after rotation) | n/a | 47.8% |

The smart planner was fairer in 165 of 200 households. When a household simply does not have enough time for every chore (common with one adult and young children), it leaves slots open and says so, instead of quietly overbooking someone.

## Run it locally

ES modules need a local web server (opening `index.html` as a file will not work):

```bash
npm start            # serves on http://localhost:8080
npm test             # unit tests (Node's built-in test runner, no dependencies)
npm run coverage     # tests with coverage
npm run bench        # fairness benchmark
npm run check        # static checks on the site
npm run smoke        # browser smoke test (needs: npm i --no-save playwright && npx playwright install chromium)
```

Node.js 20 or newer. There are no npm dependencies. CI also runs a headless Chromium smoke test (load the page, plan the sample family, edit a person and a chore and plan again, undo a removal, per-person view with trades, a trade request accepted and then refused on replay, next week) and fails on any console error or blocked request.

## Project structure

| Path | Purpose |
|---|---|
| `index.html`, `styles.css` | Page structure, educational content and styling |
| `src/planner.js` | Allocation engine, baseline, validator and metrics (no DOM) |
| `src/state.js` | Saved-data model: validation, migration, import and export |
| `src/share.js` | Read-only share links: encode and validate one person's list in the URL fragment |
| `src/catalog.js` | Starter chores with minutes, frequency and minimum age |
| `src/app.js` | User interface |
| `tests/` | Unit tests for the engine and data model, plus `smoke.e2e.mjs` (browser smoke test) |
| `scripts/` | Benchmark and site checks |

## Roadmap

- Trade requests that sync between phones (today a request is accepted on the device that holds the family plan)

## Legal and security

- [LICENSE](LICENSE): all rights reserved; the code is public to view.
- [LEGAL.md](LEGAL.md): disclaimer, privacy and sources.
- [SECURITY.md](SECURITY.md): how to report a vulnerability privately.

## Author

**Kevin Beni**, Computer Information Systems student, University of South Carolina
