# Design: "Options" — deciding what to watch tonight

> **Status:** APPROVED 2026-12-24. **Phase 1 and quick voting built** (see §10). The rest not started.
> **Last updated:** 2026-12-24

---

## 1. The problem

Every night the question is the same: **"What are the options?"** (Gordon and Davin both
literally say this.) Today the app answers it only for _standing_ lists in one of six fixed
contexts (family / nupur / arianne / davin / solo / christmas). But real nights are messier:

- The group is **ad-hoc** — could be just Gordon, Gordon + Davin, or the whole family + friends.
- Candidates come from **all over** — a couple off Arianne's 100, a show on Netflix right
  now that nobody wants to commit to a permanent list, something someone just remembered.
- We want a **small, shared, visible pile** of ~3–10 candidates that everyone can see at once.
- _Sometimes_ we want help narrowing it down; often we just want everything visible so we can
  talk it through. Occasionally it's really **one person's call** and we're just helping them.

This feature — **"Options"** — is that shared pile, plus optional tools for narrowing it.

## 2. The core idea: a board first, decision tools optional

The heart of the feature is a **board of candidates** for tonight. That board, on its own, is
the value most nights. Narrowing/voting is **not a mandatory step** — it's a set of tools you
reach for only when a particular night needs one.

```
┌─────────────────────────────────────────────┐
│  Tonight's Options            👤 who's in ▸  │
│  ─────────────────────────────────────────  │
│  🎬 Title A   1h52 · PG · 🍅82 · added by Davin
│  🎬 Title B   2h10 · PG-13 · 🍅91 · Gordon
│  🎬 Title C   ...
│  … up to ~10 …                               │
│                                              │
│  [ + Add ]  [ 🥊 Narrow ] [ 👍 Vote ] [ 💬 Ask ]
└─────────────────────────────────────────────┘
```

**Base (always present):** the visible list of candidates, each with poster, runtime, age
certificate, ratings, and who added it.

**Optional tools (you invoke them; the app never forces one):**

- **🥊 Narrow (head-to-head)** — for the "more than 5 and it's chaos" nights. Show two at a
  time, tap the keeper, converge on a winner. On-demand only.
- **👍 Vote (quick temperature check)** — a fast approval/thumbs pass, pass-the-phone, to see
  where people lean without a full bracket.
- **🎯 "It's \_\_\_'s call"** — a light mode: tag the board as one person's decision and reorder
  to surface _their_ ratings/history. (Light for v1 — see §7.)
- **💬 Ask about these options** — hands the current candidates to the existing Ask assistant
  with a suggested question ("Are all of these OK for Davin?", "Which is shortest?", "Which
  have we already seen?"). This is a brand-new, high-value tie between the board and the chat.

**Mental model in one line:** _the board is the noun; narrowing, voting, "someone's call," and
asking the assistant are verbs you apply only when you want them._

## 3. Decisions locked so far

| Decision                 | Choice                                      | Why                                                                                                                                                                    |
| ------------------------ | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name                     | **Options**                                 | It's the question the family already asks.                                                                                                                             |
| Placement                | **Options = its own bottom tab (Option A)** | Tonight stays as the "browse standing lists" view; Options is the ad-hoc board beside it. Most discoverable.                                                           |
| Nav crowding             | **Move Search off the bottom bar**          | Nav is already 6 tabs + avatar (Cinema was added recently). Search becomes a header icon to free a slot. New bar: Tonight · Options · Log · Lists · Cinema · Ask · 👤. |
| One board at a time      | **Yes**                                     | One "current" board; starting a new one archives the old. No multi-board juggling.                                                                                     |
| Seed from a list         | **Optional, not compulsory**                | "Start from Family Movie Night" is offered as a shortcut; a blank board is equally fine.                                                                               |
| Vote device              | **Pass-the-phone, one-phone tally (v1)**    | One person records everyone's votes on a single device — nobody else has to get their phone out.                                                                       |
| Quick vote style         | **Approval 👍 + one veto each**             | Fast, harmonious; tallied on one phone. Head-to-head bracket is a separate on-demand tool.                                                                             |
| History                  | **Keep a light history**                    | See what we shortlisted before, spot patterns. Doesn't clutter Lists.                                                                                                  |
| Old ⭐ "shortlist" star  | **Unchanged**                               | Keeps its name; "Options" is a distinct word, so no collision.                                                                                                         |
| "One person's call" mode | **Light** — label + surface their ratings   | Cheap first cut.                                                                                                                                                       |
| Decision style           | **Board-first, optional tools**             | Don't force a voting algorithm; offer narrowing/voting as opt-in.                                                                                                      |

## 4. How it reuses what exists (this is additive, not a rewrite)

- **Titles** — candidates reference existing title rows. Adding "something on Netflix right
  now" creates a title (via the existing TMDB search / QuickAdd path) so it gets a poster,
  ratings, and age cert — but it is **not** added to any standing list.
- **Viewings + rotation** — when a winner is chosen, we reuse the existing Log Viewing flow,
  pre-filled with tonight's participants. Friday family nights still honour the rotation-tag
  behaviour (and we can finally auto-tag `family_movie_night` here — see §8).
- **Ask assistant** — the "Ask about these options" button feeds candidate title IDs into the
  existing chat tool-loop. The assistant already has `get_title_details` (returns
  `content_rating`, per-person ratings, show status) so "are these OK for Davin?" is answerable
  with no new server tools.
- **People / guests** — participants come from the 4 members + the `guests` list. Adding a
  friend on the fly extends that (see §6).

Nothing about the current Lists, Contexts, or shortlist star has to change.

## 5. Proposed data model (3 small, orthogonal tables)

```sql
-- One board = one night's decision.
CREATE TABLE option_boards (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT,               -- optional label ("Friday with friends")
  created_by    TEXT,               -- person name
  participants  TEXT DEFAULT '[]',  -- JSON array of names (members + guests)
  status        TEXT DEFAULT 'building'
                  CHECK(status IN ('building','deciding','decided','watched','abandoned')),
  decided_title_id INTEGER REFERENCES titles(id),  -- the winner, once chosen
  watched_viewing_id INTEGER REFERENCES viewings(id), -- link to the logged viewing
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Candidates on a board.
CREATE TABLE option_candidates (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id   INTEGER NOT NULL REFERENCES option_boards(id),
  title_id   INTEGER NOT NULL REFERENCES titles(id),
  added_by   TEXT,
  source     TEXT,        -- 'list:arianne_100_family' | 'search' | 'quick-add' | 'suggest'
  note       TEXT,
  position   INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(board_id, title_id)
);

-- Optional votes / head-to-head results. Only written when a tool is used.
CREATE TABLE option_votes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id     INTEGER NOT NULL REFERENCES option_boards(id),
  candidate_id INTEGER NOT NULL REFERENCES option_candidates(id),
  person       TEXT NOT NULL,
  kind         TEXT NOT NULL,   -- 'approve' | 'veto' | 'h2h_win'
  value        INTEGER,         -- e.g. h2h win count, or 1/0
  created_at   DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

This is deliberately separate from `list_items` and `shortlists` — an Options board is a
throwaway-feeling _event_, not a curated list.

## 6. Participants & friends

- Pick tonight's crew from a face-pile of the 4 members + existing guests.
- **"+ Someone else"** adds a friend by name on the fly. Two options for where that name lives
  (open question — see §9): (a) just stored on the board's `participants` JSON, ephemeral; or
  (b) remembered into a lightweight guests list so it autocompletes next time. Leaning (b),
  small.

## 7. "It's \_\_\_'s call" (light, v1)

Not a separate flow — just a toggle on the board: pick whose call it is. When set, the board
reorders to surface that person's ratings and recent history, and the other decision tools dim.
The **Ask** button pairs naturally here ("help Davin pick something funny and short"). A fuller
"assistant interviews the chooser" flow is explicitly _deferred_.

## 8. The happy path (v1 walk-through)

1. Open the **Options** tab → **"Start tonight's options."**
2. Tap **Who's in** → select Gordon + Davin (or whole family + a friend).
3. **Add candidates** from three sources into one board:
   - **From a list** — browse/search your lists, tap to add.
   - **Search the catalog** — existing title search.
   - **Quick-add** — TMDB search for a Netflix-right-now title; creates the title, adds it as a
     candidate, does _not_ touch any standing list.
4. Optionally tap **💬 Ask** → "Are these all OK for Davin?" → assistant replies inline.
5. Optionally tap **🥊 Narrow** (bracket) or **👍 Vote** (approval) — or just talk and agree.
6. Mark the **winner** → **Log it watched** (participants pre-filled; Friday family night
   auto-tags `family_movie_night` and advances rotation).
7. Board moves to **history**.

### Settled (2026-12-24)

- **One board at a time** — starting a new one archives the current.
- **Seed from a list** — offered as a shortcut, never compulsory; blank is fine.
- **Quick vote** — approval 👍 + one veto each, **tallied on one phone** by whoever's holding it.
- **Tonight page stays** — Options is a new surface beside it, not a replacement.
- **Search moves off the bottom nav** — becomes a header search icon on Tonight, Options, Log and Lists.

### Settled placement (2026-12-24) — **Option A**

Options gets its **own bottom tab**, beside Tonight. **Search leaves the bottom bar** and becomes
a header 🔍 icon on Tonight, Options, Log and Lists. New bottom bar:

```
Tonight · Options · Log · Lists · Cinema · Ask · 👤
```

Tonight keeps its current job (browse standing lists by context). Options is the ad-hoc board.

### Lower-stakes opens (locked to these leanings unless Gordon says otherwise)

1. **Countable naming** → refer to a board by date/crew in history ("6 options · Fri 29 Aug"),
   no awkward singular noun.
2. **Friends** → remembered-but-light: a friend added on the fly is kept for autocomplete next
   time (§6b).
3. **Head-to-head ties** → if the bracket near-ties, surface the top 2 for a human call.

## 10. Rough build phases (once design is agreed)

- **Phase 1 — the board. ✅ BUILT 2026-12-24.** Migration `009_option_boards` (3 tables),
  `server/routes/options.js`, `client/src/pages/Options.jsx`, `AddOptionSheet.jsx`, tests in
  `tests/options.test.js`. Everything in §8 except steps 4 and 5 (Ask, Narrow and Vote).
  - "Family movie night" is pre-ticked when it's **Friday and all family members are in**
    (`client/src/lib/movieNight.js`). It can still be switched off in the log form.
  - Only the newest board can be the current one. A board that was decided but never logged
    stays in history.
  - Friends added by name are kept on that board only. Remembering them is Phase 4.
- **Quick vote. ✅ BUILT 2026-12-24**, moved ahead of Phase 2: choosing who's in is pointless
  if you can't vote for them.
  - It lives on the cards, not in a separate step. Everyone who's in has a name button under
    each option: tap for 👍, tap again to undo. **Veto** asks who; using a veto again moves it.
  - Cards are sorted by votes when the board opens, then hold still so the next tap doesn't
    land on the wrong one. **Update order** appears when the order is out of date.
  - Votes never pick the winner, and a vetoed option can still be picked.
  - Only people who are in count. Someone taken off the crew gets their votes back if re-added.
  - Code: `PUT /api/options/:id/votes`, `client/src/lib/votes.js`, `tests/votes.test.js`.
- **After a few nights' use. ✅ BUILT 2026-12-29.**
  - **Add from anywhere:** `OptionsButton` on the title page and on cards in lists, Tonight,
    search and the collection. `OptionsContext` knows what's on the live board, from the small
    `GET /current/titles`, asked for on each page change. It re-checks before every change,
    since another phone may have started a new board. With no board open, adding starts one.
  - **Several lists at once:** `seed_lists` on `POST /api/options`.
  - **Sort menu**, shared with the list pages (`client/src/lib/sortTitles.js`). "Recently
    added" means added to your lists, not to the board.
  - **Start over** moved from the bottom of the board to the header, and keeps the crew.
- **Phase 2 — Ask about these options.** Wire candidates into the chat as context + suggested
  questions. (Small, high value.)
- **Phase 3 — head-to-head bracket.** Waiting until voting has been used for a while.
- **Phase 4 — polish.** "It's \_\_\_'s call" mode, opening past boards from history, friend
  memory.

Multi-device live voting (everyone on their own phone) is a possible **Phase 5**, deferred.
