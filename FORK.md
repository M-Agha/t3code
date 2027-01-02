# Fork: what this branch adds to T3 Code, and how to carry it forward

This is a personal fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code). It is never
merged upstream (upstream's CONTRIBUTING.md refuses unsolicited features). `fork/main` is upstream
`main` plus the fork's commits, every one tagged `(fork)` in its subject. When upstream moves, the
new Nightly is merged into it (`(fork) merge upstream <tag>`); up to 6872 the fork's commits were
rebased instead, so they sit in order on that tag. This file is what a session needs to do that,
including redoing a change differently when upstream has moved under it.

Read it before merging upstream, resolving a conflict, or changing anything the fork added. Commit
messages carry each change's detail; this file carries the intent, the decisions, and the rules an
upgrade must keep. Where they disagree with the code, the code is what ships; fix this file.

## The goal

The owner ends agent replies with decision questions in one shape, from their global agent rules:

`Q<n>, <key words>: <question> My pick is <pick>: <reason>`

In a terminal, their Claude Code plugin **session-kit** (dotfiles repo,
`.claude/mods/session-kit/`) tracks those questions, parked items and artifacts on a "board". In T3
those parts of session-kit cannot draw anything, so the fork makes the same features native to T3:
stored per thread, for every provider, shown in T3's own UI. The owner chose each design below; the
reasons are the ones they accepted.

## The changes (oldest first)

| Commit subject                                                                                        | What it adds                  |
| ----------------------------------------------------------------------------------------------------- | ----------------------------- |
| `feat: track end-of-reply decision questions natively`                                                | Questions and decisions       |
| `feat: per-thread parked items with /park and t3_park`                                                | Parked items                  |
| `feat: per-thread Artifacts tab`                                                                      | Artifacts                     |
| `refactor: take question logic from session-kit's reply.ts`                                           | Shared logic with session-kit |
| `fix: read a reply that finishes after its run ended`                                                 | A listener gap                |
| `chore: name fork builds T3 Code (Fork) with their own bundle ID`                                     | App identity                  |
| `feat: mark fork-launched Claude processes with T3CODE_OWNS_BOARD`                                    | Outside this repo             |
| `fix: install.sh backs up a quit app's database`                                                      | Installing                    |
| `fix: the stage-label schema accepts Fork, so the fork app launches`                                  | App identity                  |
| `feat: Accept and Drop add to the draft; long questions keep their buttons`                           | Questions and decisions       |
| `fix: fork builds keep T3 Connect, and install.sh refuses one without it`                             | Merging upstream, step 7      |
| `(fork) decisions: open questions show one at a time, like T3's own question panel`                   | Questions and decisions       |
| `(fork) decisions: answers on AskUserQuestion cards close the matching question`                      | Questions and decisions       |
| `(fork) decisions: a model judge reads your replies, as in the terminal, with its model in settings`  | Questions and decisions       |
| `(fork) decisions: the right panel is called Tracker`                                                 | Questions and decisions       |
| `(fork) decisions: Accept and send, and Yes to all, in the question panel`                            | Questions and decisions       |
| `(fork) decisions: a sent Veto line marks its choice vetoed`                                          | Questions and decisions       |
| `(fork) decisions: answers are one line per question, and no question sends`                          | Questions and decisions       |
| `(fork) decisions: the Tracker's final look, with Select mode, a draft bar and Reopen with Undo`      | Questions and decisions       |
| `(fork) decisions: the judge reads only messages sent after it was in place`                          | Questions and decisions       |
| `(fork) tracker: Parked and Artifacts are right-panel tabs of their own, in theme colours`            | Questions and decisions       |
| `(fork) artifacts: rows name their type, show what claude.ai no longer finds, and take links by hand` | Artifacts                     |
| `(fork) parked: items are for the agent or for you, and go in the draft as chips that mark them sent` | Parked items                  |
| `(fork) service: fork builds seed the t3 runtime that t3 service install pins`                        | Background service            |
| `(fork) upstream-sync: a rerunnable plan, rebase and verify for moving onto a newer upstream`         | Merging upstream              |
| `(fork) tracker: the startup sweep keeps what the user made, and artifacts are read in time order`    | Artifacts                     |
| `(fork) decisions: an answer sent mid-run stays answered when that run's reply asks again`            | Questions and decisions       |
| `(fork) decisions: Dismiss closes a question without a message, and a send hides questions till read` | Questions and decisions       |
| `(fork) timeline: Mark unread from here on agent messages, with a New divider and a jump on open`     | Mark unread from here         |
| `(fork) workflows: a daily upstream-upgrade workflow, and workflow steps never park`                  | The daily upgrade workflow    |
| `(fork) tracker: a deleted thread's rows go on each compaction pass, beside its conversation`         | Parked items                  |
| `(fork) install: moves the service off Nightly, builds a fresh clone; a queued send holds nothing`    | Installing, Questions         |
| `(fork) decisions: t3_question lets an agent settle its thread's questions, and a one-time read-back` | Questions and decisions       |
| `(fork) tooltips: the fork's buttons and chips use upstream's shared tooltip, as upstream's own do`   | Tooltips                      |
| `(fork) decisions: the Tracker follows the transcript when an edit rewinds later messages`            | Questions and decisions       |
| `(fork) timeline: a thread opened at the New divider stays there through re-measures`                 | Mark unread from here         |
| `(fork) tracker: pin any message, and a Pinned tab that lists them and jumps to each`                 | Pinned messages               |
| `(fork) shared: the session-kit copy check runs on every machine, by the blob its header records`     | Shared logic with session-kit |
| `(fork) decisions: a label line the pattern cannot read goes to the finder model, or warns`           | Questions and decisions       |
| `(fork) decisions: agents ask with options through t3_question, which never waits`                    | Questions and decisions       |
| `(fork) tracker: a deleted imported thread keeps its rows 30 days, so a re-import brings them back`   | Parked items                  |
| `(fork) tracker: an asked question's row shows its options, and a drafted answer can be changed`      | Questions and decisions       |
| `(fork) tracker: a moved thread takes its Tracker rows to a linked fork environment`                  | Tracker rows on a handoff     |
| `(fork) parked: a park on a moving or moved thread is refused, naming where it went`                  | Parked items                  |
| `(fork) client: a saved thread list is resumed only by the app version that saved it`                 | A shared shell cache          |
| `(fork) tracker: text on the card and the Tracker shows <key> as written, not as a tag`               | Questions and decisions       |
| `(fork) decisions: t3_question reports a closed question first and gives message ids to cite`         | Questions and decisions       |
| `(fork) artifacts: hide a published or mentioned artifact from its thread; re-reads keep it hidden`   | Artifacts                     |
| `(fork) decisions: ask replaces, a reply withdraws, and a question open 3 days asks Drop or Keep`     | Questions and decisions       |
| `(fork) decisions: a restated asked question with no pick is quiet; warnings end with their question` | Questions and decisions       |
| `(fork) service: the service starts through a grant holder built once, so upgrades keep its grant`    | The grant holder              |
| `(fork) workflows: T3 notifies each open workflow question, and a click opens its run`                | Workflow notifications        |
| `(fork) workflows: Run now starts a scheduled workflow from the Workflows page`                       | Run now                       |
| `(fork) telemetry: every sender is off unless T3CODE_TELEMETRY_ENABLED=true`                          | Telemetry off by default      |
| `(fork) pins: agents pin any message, and message links open it scrolled, here or on a linked Mac`    | Pinned messages               |
| `(fork) pins: agents pin any message, and message links open it scrolled, here or on a linked Mac`    | Message links                 |
| `(fork) pins: agents pin any message, and message links open it scrolled, here or on a linked Mac`    | T3 Code (Fork) tools          |
| `(fork) tundra: the fork app and its scripts are named Tundra; internal names stay`                   | Tundra branding               |
| `(fork) tundra: the Peak icon, mark and wordmark, and a DMG that says Tundra`                         | Tundra branding               |
| `(fork) tracker: an asking's Show jumps to the reply of the run that asked it`                        | Questions and decisions       |
| `(fork) providers: Claude and Codex update past the dotfiles wrapper first on PATH`                   | Provider updates              |
| `(fork) details: a Cache row under Context counts down the prompt cache`                              | Prompt cache row              |
| `(fork) decisions: the question card starts closed`                                                   | Questions and decisions       |
| `(fork) phone: an installed app opens on the thread it last showed`                                   | Tundra on the phone           |
| `(fork) phone: Back closes an open sheet first and stays on the page`                                 | Tundra on the phone           |
| `(fork) phone: a reply's actions, the question card and the composer take a finger`                   | Tundra on the phone           |
| `(fork) phone: the closed question card names its question, and a tap on it opens it`                 | Tundra on the phone           |
| `(fork) phone: the settings rail names its sections`                                                  | Tundra on the phone           |
| `(fork) phone: a maskable Tundra icon, and the tags of a Home Screen app on the iPad`                 | Tundra on the phone           |
| `(fork) alerts: a Web Push sender on Node's crypto, to listed push services only`                     | Phone alerts                  |
| `(fork) alerts: the server alerts each subscribed device when a thread waits or a run ends`           | Phone alerts                  |
| `(fork) alerts: the web app turns alerts on per device, shows them, and opens the thread on a tap`    | Phone alerts                  |
| `(fork) recovery: an armed thread resumes early when the account signed in has room`                  | Early resume on room          |
| `(fork) catch-up: one page says what needs you, what finished and what runs`                          | The catch-up page             |
| `(fork) catch-up: questions, choices and merges since you last looked, with a mark and its Undo`      | The catch-up page             |
| `(fork) catch-up: answer, Wrong and Bring back on the page, each held 10 seconds for its Undo`        | The catch-up page             |
| `(fork) catch-up: agents give each question, choice and pull request a headline in plain words`       | The catch-up page             |
| `(fork) catch-up: a dot inside a word does not cut a question short`                                  | The catch-up page             |
| `(fork) catch-up: a question may end in ?!, and e.g. ends none`                                       | The catch-up page             |
| `(fork) catch-up: etc. ends a sentence unless a small letter follows`                                 | The catch-up page             |
| `(fork) catch-up: a short answer stands in the middle of its button`                                  | The catch-up page             |
| `(fork) phone: an iPad's mouse and keyboard work: the cursor, the buttons, Cmd+1 to 9`                | Tundra on the phone           |
| `(fork) alerts: a question's alert shows the whole question and its choices`                          | Phone alerts                  |
| `(fork) recovery: a thread row that does not decode leaves out its thread, not every limit restart`   | Early resume on room          |
| `(fork) phone: the header's toggles take a finger, with details and the terminal in a menu`           | Tundra on the phone           |
| `(fork) phone: settings opens on a list, and a section takes the whole width`                         | Tundra on the phone           |
| `(fork) phone: the sidebar opens Workflows`                                                           | Tundra on the phone           |
| `(fork) phone: the header's menu shows its toggles' icons`                                            | Tundra on the phone           |
| `(fork) phone: Enter on an Android phone adds a line, and never sends`                                | Tundra on the phone           |
| `(fork) phone: a swipe closes the sidebar and the right panel's sheet`                                | Tundra on the phone           |
| `(fork) phone: a Paste button puts the clipboard into the message`                                    | Tundra on the phone           |
| `(fork) phone: on Android a picture button takes the Paste button's place`                            | Tundra on the phone           |
| `(fork) phone: the title keeps its room beside the origin chip`                                       | Tundra on the phone           |
| `(fork) phone: a long press on Send does the opposite of the default`                                 | Tundra on the phone           |
| `(fork) phone: the origin chip keeps clear of the header's toggles`                                   | Tundra on the phone           |
| `(fork) phone: a Tracker question's second row of buttons keeps a finger's distance`                  | Tundra on the phone           |
| `(fork) phone: a test's thread can name its branch, and its environment its machine`                  | Tundra on the phone           |
| `(fork) phone: every main screen is measured at phone size, with short and long names`                | Tundra on the phone           |
| `(fork) phone: a floor holds on Linux too, and a failure names its control`                           | Tundra on the phone           |
| `(fork) phone: the closed question card shows its question beside long key words`                     | Tundra on the phone           |
| `(fork) phone: menus, the palette, the sidebar's foot and Submit take a finger`                       | Tundra on the phone           |
| `(fork) phone: a reply's time is not cut beside its buttons`                                          | Tundra on the phone           |
| `(fork) phone: Undo and Back in the sidebar and the palette take a finger`                            | Tundra on the phone           |
| `(fork) phone: a sent message's buttons wrap, and a code block keeps its own`                         | Tundra on the phone           |
| `(fork) phone: tests for a mouse's sizes and for the closed card's two lines`                         | Tundra on the phone           |
| `(fork) phone: a palette submenu's Back keeps off the search text on an iPad`                         | Tundra on the phone           |
| `(fork) phone: a quote is marked in the chat behind an open sheet too`                                | Tundra on the phone           |
| `(fork) message links: a landing's outline starts once its scroll has ended`                          | Message links                 |
| `(fork) phone: a jump from a maximized right panel shows the chat, and Back closes it`                | Tundra on the phone           |
| `(fork) phone: tests for a landing's outline and for a quote behind a sheet`                          | Tundra on the phone           |
| `(fork) phone: a jump from another chat finds room too, and a thread's own window takes one`          | Tundra on the phone           |
| `(fork) phone: a thread in its own window is judged by that window, and one in a tab keeps its panel` | Tundra on the phone           |
| `(fork) phone: a linked pull request's menu button takes taps in its own row, all of it`              | Tundra on the phone           |
| `(fork) phone: a long press on a reply or a file's line shows Cite and its neighbours`                | Tundra on the phone           |
| `(fork) phone: a quote's comment box stays when the keyboard scrolls the quote away`                  | Tundra on the phone           |
| `(fork) phone: the Cite bar stays under a finger, whatever the turn, the chat or the page does`       | Tundra on the phone           |
| `(fork) phone: a quote's comment box follows a composer that closes under it`                         | Tundra on the phone           |
| `(fork) phone: the comment box follows a closing composer when its quote is gone`                     | Tundra on the phone           |
| `(fork) phone: with a theme the header's menu button is as plain as its neighbours`                   | Tundra on the phone           |
| `(fork) unread: the New divider takes its colour from the theme`                                      | Mark unread from here         |
| `(fork) checks: a line of ours with a colour no theme sets fails by name`                             | Before a change goes out      |
| `(fork) artifacts: on a touch screen a row's actions are plain and leave its time in view`            | Artifacts                     |
| `(fork) checks: the fixed colours are read from index.css, and a missing tag fails on GitHub`         | Before a change goes out      |
| `(fork) unread: the tests hold the divider and the menu button to the exact role`                     | Mark unread from here         |
| `(fork) artifacts, parked: one strip draws the actions of both panels' rows`                          | Artifacts                     |
| `(fork) phone: in Artifacts and Parked a tap on a row's action no longer hits its neighbour`          | Tundra on the phone           |
| `(fork) settings: on a phone About's version wraps inside its card`                                   | Tundra on the phone           |
| `(fork) phone: a swipe over the page opens the threads or the right panel`                            | Tundra on the phone           |
| `(fork) phone: the opening swipe drops four checks that did nothing`                                  | Tundra on the phone           |
| `(fork) phone: a scroll, a jab, a zoomed page and a second finger open no sheet`                      | Tundra on the phone           |
| `(fork) phone: a swipe leaves an open panel, its Back and the message box's focus alone`              | Tundra on the phone           |
| `(fork) tests: the opening swipe's last unheld checks have a case each`                               | Tundra on the phone           |
| `(fork) phone: the opening swipe measures the pull alone, and a sheet takes the focus plainly`        | Tundra on the phone           |
| `(fork) phone: a pull ends with its own popup, and the sheet's focus tries what takes it`             | Tundra on the phone           |
| `(fork) tests: the opened sheet's only control keeps the focus it was given`                          | Tundra on the phone           |
| `(fork) tests: an opening at the New line runs on the held clock, however slow the page`              | Mark unread from here         |
| `(fork) timeline: a thread opened before the last one had loaded no longer stays blank`               | Mark unread from here         |
| `(fork) tests: a tap a fling swallows hangs no Send case, and a hung case leaves no finger`           | Tundra on the phone           |
| `(fork) tests: a hung long press leaves the next case alone, and a zoomed page is undone`             | Tundra on the phone           |
| `(fork) tests: a zoomed page is undone in a case of its own`                                          | Tundra on the phone           |
| `(fork) tests: the blank chat is held after an empty thread too, and find to its match`               | Mark unread from here         |
| `(fork) alerts: Chrome beta, dev and canary can turn alerts on`                                       | Phone alerts                  |
| `(fork) ci: the test suites run on GitHub's standard runners`                                         | Merging upstream, step 5      |
| `(fork) budget: the fork's share of the agent context budget has its own file`                        | Merging upstream, step 3      |
| `(fork) use: a count of what the owner uses and nothing else records`                                 | The use counter               |
| `(fork) use: a desktop app with Local environment off sends its counts too`                           | The use counter               |
| `(fork) catch up: t3code://threads/fork/catch-up opens the page too`                                  | The catch-up page             |
| `(fork) workflow notifications: the switch lives in the browser's storage`                            | Workflow notifications        |
| `(fork) web: the version line names the running app, and no screen offers upstream's screens`         | The official app              |
| `(fork) official app: a guard over every file upstream's app compiles in`                             | The official app              |
| `(fork) official app: install upstream's app, our screens and our server as one`                      | The official app              |
| `(fork) upstream-upgrade: builds and installs for the official app`                                   | The official app              |
| `(fork) official app: the database is checked before the stop and backed up as a clone`               | The official app              |
| `(fork) official app: a look at the database without its log is no verdict`                           | The official app              |
| `(fork) official app: the backup is cloned under a write lock, and a look counts for its own job`     | The official app              |
| `(fork) official app: a look too old to stand is forgotten, and one without a log is none`            | The official app              |
| `(fork) official app: the two swipes in the list of uses are read, and the app lacks nothing by them` | The official app              |
| `(fork) official app: About says who updates it, and our screens offer no update of it`               | The official app              |
| `(fork) official app: a failed start's page is tested with an app that cannot name itself`            | The official app              |
| `(fork) official app: each field of the app's update state and each way to an update is named`        | The official app              |
| `(fork) official app: the version's tooltip and wrap are held, and Tundra's note wraps too`           | The official app              |
| `(fork) phone: a sheet pulled open no longer restyles all it holds at every move`                     | Tundra on the phone           |
| `(fork) tests: a pulled sheet's lift restyles the sheet alone too, and the run ends clean`            | Tundra on the phone           |
| `(fork) phone: the finger's place has no type, so that no transition can take it`                     | Tundra on the phone           |
| `(fork) tests: the pulled sheet's count leaves out the pages beside it`                               | Tundra on the phone           |
| `(fork) upstream-sync: an error is told whole, and the same in every run`                             | Merging upstream, step 5      |
| `(fork) verify: a failed step of a GitHub job always needs a rerun or its name`                       | Merging upstream, step 5      |
| `(fork) verify: a package of this Mac's that failed beyond its tests can be named`                    | Merging upstream, step 5      |
| `(fork) verify: an error only Linux can meet is compared with GitHub's old run`                       | Merging upstream, step 5      |
| `(fork) upstream-sync: an error of no file names its places, and only a host has a port`              | Merging upstream, step 5      |
| `(fork) verify: one function without git, gh or files says what the runs come to`                     | Merging upstream, step 5      |
| `(fork) verify: a test that stopped on Linux is named beside an error of before`                      | Merging upstream, step 5      |
| `(fork) verify: files of a package without a report never ran, also where GitHub skipped them`        | Merging upstream, step 5      |
| `(fork) upstream-sync: a process, a port and a system's number do not make two failures of one`       | Merging upstream, step 5      |
| `(fork) verify: a failure only GitHub saw can be named, unless it was green there before`             | Merging upstream, step 5      |
| `(fork) verify: the tests of a file that breaks here as before are compared like any other's`         | Merging upstream, step 5      |
| `(fork) verify: a failure only GitHub saw is one also where this Mac does not have the test`          | Merging upstream, step 5      |
| `(fork) tests: every state of a test goes through the whole verdict`                                  | Merging upstream, step 5      |
| `(fork) verify: tests only Linux ran before are listed where GitHub has no run of HEAD`               | Merging upstream, step 5      |
| `(fork) upstream-sync: two failures without a visual difference, or from a native module, differ`     | Merging upstream, step 5      |
| `(fork) upstream-sync: the usage line names a package as --dropped takes it`                          | Merging upstream, step 5      |
| `(fork) tests: the verdict's table holds a lost fix, and what no name may take`                       | Merging upstream, step 5      |
| `(fork) tests: what planted faults in the verdict and the words got past is checked`                  | Merging upstream, step 5      |
| `(fork) tests: the verdict on a renamed file, an edited one, and two files with one test's name`      | Merging upstream, step 5      |
| `(fork) tests: a job red before the merge passes by its name and in its words alone`                  | Merging upstream, step 5      |
| `(fork) upgrade tools: the command that makes GitHub's reports again names the fork`                  | Merging upstream, step 5      |
| `(fork) tests: an error of no test file names no place in node_modules`                               | Merging upstream, step 5      |
| `(fork) verify: a failure is printed as --dropped takes it, and a name that took nothing is said`     | Merging upstream, step 5      |
| `(fork) verify: red before the merge only by a name of its own, new only without the file`            | Merging upstream, step 5      |
| `(fork) verify: a test that lost its one green run is named, whatever still fails or gave no report`  | Merging upstream, step 5      |
| `(fork) tests: what planted faults in the names and the lost green runs got past is checked`          | Merging upstream, step 5      |
| `(fork) tests: one more case held the line of GitHub's failure in the shape of before`                | Merging upstream, step 5      |
| `(fork) tests: the name two tests share is asked about in a renamed file too`                         | Merging upstream, step 5      |
| `(fork) verify: this Mac's two runs of a file at HEAD are read apart`                                 | Merging upstream, step 5      |
| `(fork) verify: a rerun is not offered for a Mac's job of the old head, a red one either`             | Merging upstream, step 5      |
| `(fork) tests: the two counts of what only GitHub saw are checked each by its own line`               | Merging upstream, step 5      |
| `(fork) verify: a test counts once over the runs of a file, and the lone run's word counts too`       | Merging upstream, step 5      |
| `(fork) verify: a file that was asked about is always compared, also where a commit broke there`      | Merging upstream, step 5      |
| `(fork) tests: the tables of verdict.test.ts take seconds on a push, and every state on request`      | Merging upstream, step 5      |
| `(fork) verify: a name that is there twice may be one test that two runs differ on, and it says so`   | Merging upstream, step 5      |
| `(fork) verify: a test that fails with two messages when it runs alone counts once`                   | Merging upstream, step 5      |
| `(fork) report: a test that a broken hook or layer kept from running is told from a skipped one`      | Merging upstream, step 5      |
| `(fork) verify: a loss that any run shows is named, also where a hook above the test broke`           | Merging upstream, step 5      |
| `(fork) tests: a lone run that passed and failed two rows of one name is a case of its own again`     | Merging upstream, step 5      |
| `(fork) tests: an only where CI is set, and what verify reads of a file by the path it had before`    | Merging upstream, step 5      |
| `(fork) report: a test that skipped itself is skipped, also where a hook above it breaks after it`    | Merging upstream, step 5      |
| `(fork) verify: a test that a break of the target's too keeps from running is on a list of its own`   | Merging upstream, step 5      |
| `(fork) verify: a run that a second package's failure had made is compared too`                       | Merging upstream, step 5      |
| `(fork) verify: one of two tests of a name that a break keeps from running is on that list as well`   | Merging upstream, step 5      |
| `(fork) tests: a process killed after a failure is among the states of two tests drawn at random`     | Merging upstream, step 5      |
| `(fork) tests: a second package's run of the base clears no test that verify would name`              | Merging upstream, step 5      |
| `(fork) tests: a test that only the lone run ran is a sign, where the others were killed or skip it`  | Merging upstream, step 5      |
| `(fork) tests: a run asked of another commit is of the file named, not of a longer name`              | Merging upstream, step 5      |
| `(fork) sidebar: Catch up and Workflows are entries of the Navigation entries setting`                | Navigation entries            |
| `(fork) sidebar: hiding an entry writes only the list it changes, judged by what is stored now`       | Navigation entries            |
| `(fork) alerts: each kind of alert has its own mark in Android's status bar`                          | Phone alerts                  |
| `(fork) alerts: a device looks for a new alerts worker each time Tundra opens`                        | Phone alerts                  |
| `(fork) alerts: a look for a new worker that fails is logged, and the marks are smaller`              | Phone alerts                  |
| `(fork) alerts: an iPad gets its alerts, as Apple takes the contact they now carry`                   | Phone alerts                  |
| `(fork) alerts: a token that ends too late for Apple fails a test`                                    | Phone alerts                  |
| `(fork) alerts: a refused alert says the word the push service gave for it`                           | Phone alerts                  |
| `(fork) tests: a first click on a slow runner has five seconds to be heard, not one`                  | Tundra on the phone           |
| `(fork) phone: the question card's head is one row, as T3's own question's`                           | Tundra on the phone           |
| `(fork) tests: the card's key case waits for the message box to take the focus before it moves it`    | Questions and decisions       |
| `(fork) tracker: a typed key no longer renders the whole chat view`                                   | Questions and decisions       |
| `(fork) tracker: focus stays in the Tracker after a veto on an older reply's choice`                  | Questions and decisions       |
| `(fork) tests: the question card's cases hold in any font, and a refused Dismiss moves no focus`      | Questions and decisions       |
| `(fork) phone: a sheet that opens or closes never brings the keyboard up`                             | Tundra on the phone           |
| `(fork) measure: a phone's swipes are timed on a full production build before a review`               | Before a change goes out      |
| `(fork) phone: the keyboard comes back only over the page it left, and no closed tab brings it`       | Tundra on the phone           |
| `(fork) measure: a build deletes nothing, and a gesture that moved no sheet is no time`               | Before a change goes out      |
| `(fork) phone: a sheet a finger opens or closes draws no focus ring`                                  | Tundra on the phone           |
| `(fork) phone: the ring rule answers for the main window alone`                                       | Tundra on the phone           |
| `(fork) phone: our focus lines lie away from the ones upstream keeps changing`                        | Tundra on the phone           |
| `(fork) phone: a real key after a finger shows the focus again, and a still page stops the measuring` | Tundra on the phone           |
| `(fork) test: a sheet that a key closes leaves the focus nowhere, too`                                | Tundra on the phone           |
| `(fork) phone: each search after a lost control knows its own area`                                   | Tundra on the phone           |
| `(fork) settings: search finds our rows by a heading among their own words`                           | Workflow notifications        |
| `(fork) catch up: the pop-out's key joins the loop, and upstream's list is upstream's again`          | The catch-up page             |
| `(fork) decisions: a stack item's content is its first field, away from upstream's`                   | Questions and decisions       |
| `(fork) cite: where a finger's bar goes is a file of ours, asked in one line`                         | Tundra on the phone           |
| `(fork) unread: Mark unread from here has a hook of its own, held to upstream's by a test`            | Mark unread from here         |
| `(fork) early resume: a wrapper asks for upstream's resume, whose file is upstream's again`           | Early resume on room          |
| `(fork) tests: upstream's telemetry default is checked as upstream wrote it, ours in our file`        | Telemetry off by default      |
| `(fork) seams: our panels come first in the switch, our touch CSS above Tailwind's import`            | Tundra on the phone           |
| `(fork) phone: Android's Enter is a line of its own, and our two row fields go first`                 | Tundra on the phone           |
| `(fork) tests: the footer's buttons are upstream's count plus our one`                                | The catch-up page             |
| `(fork) decisions: a test names the content drawn in place of a stack item's title`                   | Questions and decisions       |
| `(fork) cite: a comment stands above the function it describes again`                                 | Tundra on the phone           |
| `(fork) measure: knip follows measure.ts to its config, its page and its test`                        | Before a change goes out      |
| `(fork) seams: what we copied of upstream's is its own now, or held to it by a test`                  | Merging upstream              |
| `(fork) pins: a jump to a message goes there at once, also to one not loaded yet`                     | Pinned messages               |
| `(fork) usage limits: more than three accounts keep their names on a wide page`                       | Usage limits of many accounts |
| `(fork) phone: a closing sheet's height restyles the sheet alone`                                     | Tundra on the phone           |
| `(fork) phone: the sheets glide`                                                                      | Tundra on the phone           |
| `(fork) phone: the gliding sheets, the first review's nine points`                                    | Tundra on the phone           |
| `(fork) phone: the gliding sheets, the second review's points`                                        | Tundra on the phone           |
| `(fork) phone: a finger on a sheet's own button draws the sheet before the press`                     | Tundra on the phone           |
| `(fork) phone: the gliding sheets' numbers at this head, and what restyles the panel whole`           | Tundra on the phone           |
| `(fork) phone: a sheet swiped out glides once, and one that glides out stays whole`                   | Tundra on the phone           |
| `(fork) phone: the gliding sheets' numbers at 472e5e38435, and what the screen draws`                 | Tundra on the phone           |
| `(fork) phone: the panel no longer restyles whole, and a sheet's way out ends in one place`           | Tundra on the phone           |
| `(fork) phone: a sheet that is out stays out until Base UI has closed it`                             | Tundra on the phone           |
| `(fork) phone: a way out where nothing glides ends with Base UI's close too`                          | Tundra on the phone           |
| `(fork) phone: the numbers of a sheet that stays out, at 828b861cec0`                                 | Tundra on the phone           |
| `(fork) phone: the panel that comes back glides in from the edge`                                     | Tundra on the phone           |
| `(fork) measure: the question card, frames shown and ChatView renders`                                | Before a change goes out      |
| `(fork) decisions: the question card glides open and closed`                                          | Questions and decisions       |
| `(fork) decisions: the question card turns round while it closes, and keeps the inside it opened`     | Questions and decisions       |
| `(fork) decisions: two presses at once turn the question card round from where it is seen`            | Questions and decisions       |
| `(fork) phone: the glide's and the card's commits have their rows`                                    | Tundra on the phone           |
| `(fork) test: a glide that starts with its frame passes, however the browser rounds`                  | Tundra on the phone           |
| `(fork) about: upstream's version title is upstream's again, and ours stands around it`               | The official app              |
| `(fork) phone: the settings list leaves the settings page's own lines, for a file of ours`            | Tundra on the phone           |
| `(fork) test: the text a search in the phone's settings list finds is a size up`                      | Tundra on the phone           |
| `(fork) test: which versions are ours, a title with no app, and small text's own line height`         | The official app              |
| `(fork) parked: picking /park clears the menu's highlight the way upstream now does`                  | Parked items                  |
| `(fork) judge: another model keeps an ACP provider choice, as in upstream's pickers`                  | Questions and decisions       |
| `(fork) early resume: the candidates query takes upstream's damaged-history guard and smaller read`   | Early resume on room          |
| `(fork) about: our version links to the Nightly it stands on, with upstream's copy button beside it`  | The official app              |
| `(fork) test: the title's two cases keep the names they had before it became a link`                  | The official app              |
| `(fork) about: the version's link fits a phone, and always names upstream's repository`               | The official app              |
| `(fork) about: the check after copying the version follows the theme`                                 | The official app              |
| `(fork) early resume: a parent thread that is not JSON no longer fails the limit sweep`               | Early resume on room          |
| `(fork) test: the limit sweep's latest run stays on the index that takes no damaged cancelled run`    | Early resume on room          |
| `(fork) test: the pin on upstream's candidates query holds the thread fields it decodes too`          | Early resume on room          |
| `(fork) about: the check after copying the version is upstream's green again`                         | The official app              |
| `(fork) test: the title's link and its copy button each have a tooltip case of their own`             | The official app              |
| `(fork) changes: what an upgrade added or changed, for the owner, every commit named or counted`      | Merging upstream              |
| `(fork) changes: ten lines at most for the owner, two of them for what was tried and still works`     | Merging upstream              |
| `(fork) trial: a new build starts on a copy of the database before T3 is stopped for it`              | Merging upstream              |
| `(fork) trial: a copy that came out short is no trial, and a thread passed over is named`             | Merging upstream              |
| `(fork) trial: a build that lost a thread or its messages fails, and a trial leaves nothing behind`   | Merging upstream              |
| `(fork) changes: an agent's line has words, and a heading no claim of its own`                        | Merging upstream              |
| `(fork) trial: a build that lost messages fails, and one that hides what T3 hides does not`           | Merging upstream              |
| `(fork) changes: a revert in GitHub's form is paired, and no form of a link passes`                   | Merging upstream              |
| `(fork) changes: a revert of a revert in GitHub's form leaves the first change in`                    | Merging upstream              |
| `(fork) changes: a revert that quotes only a title is paired, and a refusal names the piece it met`   | Merging upstream              |
| `(fork) trial: a server that never starts blames no build, and no terminal can be read`               | Merging upstream              |
| `(fork) changes: an escaped address is refused and a version no more, and revert: "…" is paired`      | Merging upstream              |
| `(fork) workflows: review-rounds runs a change's review rounds, on trial`                             | The review rounds workflow    |
| `(fork) test: a browser test's wait has five seconds where it names no limit`                         | Merging upstream              |
| `(fork) measure: what the screen draws, under the finger and after the lift`                          | Before a change goes out      |
| `(fork) measure: how long the sheet's edge stands still, and a finger that lifts on time`             | Before a change goes out      |
| `(fork) measure: a sheet is waited for till it rests, and a missing picture is no stand-still`        | Before a change goes out      |
| `(fork) measure: a round that could not see is in no number, and the card is waited for too`          | Before a change goes out      |
| `(fork) measure: its test measures again where a busy machine left it too few pictures`               | Before a change goes out      |
| `(fork) measure: made-up recordings test the numbers, and the last picture is waited for`             | Before a change goes out      |
| `(fork) measure: recordings with a stamp before its frame, another thread and a half-busy wait`       | Before a change goes out      |
| `(fork) measure: a push sees the trace, the clock and the kind of gesture of a real run`              | Before a change goes out      |
| `(fork) measure: a push asks whether the screen drew, not how much of it in time`                     | Before a change goes out      |
| `(fork) own messages: yours in the accent, other agents' as grey lines, and the rail steps to yours`  | Own messages                  |
| `(fork) own messages: the up arrow goes on past what is loaded`                                       | Own messages                  |
| `(fork) own messages: the ring, the line under the pointer and the line for a finger have a test`     | Own messages                  |
| `(fork) own messages: the code block and the actions beside a bubble keep the page's muted colour`    | Own messages                  |
| `(fork) own messages: a step goes to the start of the message you are in, and no jump is carried off` | Own messages                  |
| `(fork) own messages: down goes first to one of yours that has only come into view`                   | Own messages                  |
| `(fork) own messages: the next message, and the step up from inside the first, have a test`           | Own messages                  |
| `(fork) tracker: the Messages tab, with all of your own messages under the pins`                      | Pinned messages               |
| `(fork) phone: a swipe paints its sheet once, and the threads' first rows are there before it`        | Tundra on the phone           |
| `(fork) phone: the message box is one row, with a + for all there is to add`                          | Tundra on the phone           |
| `(fork) measure: the message box opening, closing and typed in, at any phone's size`                  | Before a change goes out      |
| `(fork) phone: a late picture still arrives, and the box's first review is answered`                  | Tundra on the phone           |
| `(fork) phone: the message box's cases fail by what is wrong, not by the clock`                       | Tundra on the phone           |
| `(fork) official app: a damaged database is known by what sqlite3 says, as macOS 27 asks`             | The official app              |
| `(fork) verify: a Linux-only test that upstream renames or removes is no loss`                        | Merging upstream, step 5      |
| `(fork) migrate-dev-db: a copy of the live database holds no push address`                            | Phone alerts                  |
| `(fork) verify: checks the commit checked out, on any branch, and names it for the push`              | Merging upstream, step 5      |
| `(fork) verify: a test holds that --resume asks again only where no report came`                      | Merging upstream, step 5      |
| `(fork) plan: reads upstream's lazy migration list, and prints no line of 50 KB`                      | Merging upstream              |
| `(fork) plan and merge: a clone without upstream/main is told how to fetch it`                        | Merging upstream              |
| `(fork) merge: ends with the typecheck of the files mergiraf wrote`                                   | Merging upstream              |
| `(fork) verify: GitHub's run of the old head stands in for a run here, where it is whole`             | Merging upstream, step 5      |
| `(fork) verify: gives its verdict first, and removes its worktrees after`                             | Merging upstream, step 5      |
| `(fork) verify: what no package runs starts as soon as a slot is free, beside GitHub's run`           | Merging upstream, step 5      |
| `(fork) verify: what GitHub's empty report and a file edited meanwhile do is held by tests`           | Merging upstream, step 5      |
| `(fork) verify: a run whose checkout changed is never saved, and cannot be resumed`                   | Merging upstream, step 5      |
| `(fork) verify: HEAD is held to what landed on fork/main and was merged in after the target`          | Merging upstream, step 5      |
| `(fork) verify: two titles that fit one name keep a file from GitHub's run of the old head`           | Merging upstream, step 5      |
| `(fork) plan, merge and verify: the smaller findings of the fixes' first review`                      | Merging upstream              |
| `(fork) verify: git's own merge files are no change, and ten more conditions are held by tests`       | Merging upstream, step 5      |
| `(fork) verify: HEAD is held to fork/main as it landed, and each merge since to its own two sides`    | Merging upstream, step 5      |
| `(fork) verify: the smaller findings of the fixes' second review`                                     | Merging upstream, step 5      |
| `(fork) verify: every old head comes from one list, and HEAD is held to what landed after the merge`  | Merging upstream, step 5      |
| `(fork) verify: the list of what passes in silence has a test named like a table's row again`         | Merging upstream, step 5      |
| `(fork) verify: a merge changes only what git left open, and no later commit takes a thing away`      | Merging upstream, step 5      |
| `(fork) verify: a plain commit is held to what came in alone, an open file to git's own copies`       | Merging upstream, step 5      |
| `(fork) verify: what each side of a merge brought is asked for at HEAD, wherever the file is by now`  | Merging upstream, step 5      |
| `(fork) verify: one merge of the target, then plain commits; any other history is refused`            | Merging upstream, step 5      |
| `(fork) verify: the way out is one recipe, and a file has one place in git's merge`                   | Merging upstream, step 5      |
| `(fork) verify: a file's place is found for each side by itself, and made anew twice keeps all`       | Merging upstream, step 5      |
| `(fork) verify: the way out names both old ends by commit, so it holds in any checkout`               | Merging upstream, step 5      |
| `(fork) verify: a moved file is found by its old place too, and fork/main is kept as it is then`      | Merging upstream, step 5      |
| `(fork) verify: the way out also runs beside a remote called fork, and never moves a new fork/main`   | Merging upstream, step 5      |
| `(fork) official app: a job after a killed one ends once the build is in, and says if T3 was stopped` | The official app              |
| `(fork) morning: a night's build goes in before ten, and the owner is told what came with it`         | Merging upstream              |
| `(fork) official app: a job marks a result that a signal ended, and asks the server at an early end`  | The official app              |
| `(fork) official app: INT, HUP and a second signal have cases, and a lock's group is read whole`      | The official app              |
| `(fork) morning: an archived thread is read as T3 shows it, and no short version is asked of it`      | Merging upstream              |
| `(fork) morning: thirteen faults that no test caught have cases, and a run's status is T3's own word` | Merging upstream              |
| `(fork) official app: the mark that T3 is stopped goes once the new server answered, not at the end`  | The official app              |
| `(fork) morning: a found thread holds the whole letter, a paused run stands, a break keeps its time`  | Merging upstream              |
| `(fork) morning: a telling counts by its note, and T3 is asked only for a letter that t3-down named`  | Merging upstream              |
| `(fork) morning: a build that ran is never told as not in, and a waiting thread is asked first`       | Merging upstream              |
| `(fork) morning: a range of the walk that names no seed fails, and says how many seeds ran`           | Merging upstream              |
| `(fork) morning: an asking notes its letter, and a refusal that T3 took late begins the second`       | Merging upstream              |
| `(fork) morning: an end says in its own letter that another install is half in, and what moved since` | Merging upstream              |
| `(fork) morning: a changed previous is an install since; no repair is asked while an installer works` | Merging upstream              |
| `(fork) official app: a case gives the morning's rules t3-down as they read it now`                   | The official app              |
| `(fork) overnight: a night pushes to fork/main only the commit that passed, and only at its end`      | Merging upstream              |
| `(fork) overnight: a night finds out what there is to do, and what it lacks, before any agent works`  | Merging upstream              |
| `(fork) overnight: a merge passes a gate and two reviews, and is built, tried and laid down`          | Merging upstream              |
| `(fork) overnight: a T3 workflow runs the steps of a night, and has agents merge, mend and review`    | Merging upstream              |
| `(fork) upstream-upgrade: the 08:00 run leaves the upgrade to the nights, and waits for their proof`  | Merging upstream              |
| `(fork) official: an install keeps the nights' workflow up to date, and never brings it`              | Merging upstream              |
| `(fork) overnight: one command sets a Mac up for the nights, and names what is left to a person`      | Merging upstream              |
| `(fork) overnight: a Mac without a network blames no hook, and each condition of a night has a case`  | Merging upstream              |
| `(fork) test: a run of the daily workflow by hand stands back for a night's claim`                    | Merging upstream              |
| `(fork) overnight: fork/main gets the commit that passed, also after a kill or an edit in between`    | Merging upstream              |
| `(fork) overnight: a real clone gets past ready, and what git does not show is in no build`           | Merging upstream              |
| `(fork) overnight: the owner decides on whatever a merge gives up that may be the fork's`             | Merging upstream              |
| `(fork) overnight: a look that failed is no answer, and a misspelt day is told instead of never due`  | Merging upstream              |
| `(fork) overnight: a night does not push while the switch file has a word that is no day`             | Merging upstream              |
| `(fork) test: the gate's two conditions that no case named`                                           | Merging upstream              |
| `(fork) overnight: what checks a merge is a rule, and a test holds it to every Vitest config`         | Merging upstream              |
| `(fork) overnight: a loss is read whole, and two names for one do not end the night`                  | Merging upstream              |
| `(fork) overnight: an edit that git was told to hide is in no build, and stops no later night`        | Merging upstream              |
| `(fork) overnight: a night ends where something else landed meanwhile, and takes one merge alone`     | Merging upstream              |
| `(fork) overnight: what lands while the gate waits is told as that, and not in verify's recipe`       | Merging upstream              |
| `(fork) overnight: what verify found is told first, also where something landed or GitHub is silent`  | Merging upstream              |
| `(fork) overnight: the clone's files are compared with the commit, whatever git's settings hide`      | Merging upstream              |
| `(fork) overnight: the gate watches the fork's own setup of the browser tests too`                    | Merging upstream              |
| `(fork) test: the clone's own CR LF passes the comparison, and a CR inside a line does not`           | Merging upstream              |
| `(fork) morning: a T3 that refused gives its own reason, not the error of the write to it`            | Merging upstream              |
| `(fork) test: the morning's real install runs on a Mac only, and GitHub's Mac job runs its file`      | Merging upstream              |
| `(fork) test: which side's edit went is held by a case, and so is a morning's job never loaded`       | Merging upstream              |
| `(fork) morning: one pure function decides a tick, and an open install has a file of its own`         | Merging upstream              |
| `(fork) morning: a walk test holds the rules over seeded random histories of a model Mac`             | Merging upstream              |
| `(fork) morning: a build that is in is started no second time, and an end counts for its own night`   | Merging upstream              |

The table names features; `docs:`, `surface:` (a ceiling measured anew) and `chore: re-copy session-kit's
reply.ts` commits are left out.
`git log --oneline <base>..fork/main` lists every fork commit with its hash, where `<base>` is the
upstream release the fork sits on (`git merge-base fork/main upstream/main`). Today that is
`v0.1.19-nightly.20261231.7085`, whose last upstream migration is 192.

### Questions and decisions

- **Source:** T3's server reads a finished reply's Q-block text. Agents keep writing text, so the
  same reply works in a terminal and in T3, for every provider. _Rejected:_ a tool agents must
  remember to call. (2026-11-30: `t3_question`'s `ask`, "Asked through t3_question" below, is a second
  way in beside the text, never a requirement; the Q-block stays the way every provider can ask.)
- **Closing:** from the user's own messages, as the terminal closes them. session-kit's model judge
  (`judge.ts`: `JUDGE_SYSTEM`, `judgePrompt`, `parseVerdict`, `scopeVerdict`) reads every message a
  person typed while questions are open, in a thread the fork has read before and sent since the
  judge took over (below), with the open questions and the reply it follows, and its verdict
  decides what the rules leave; `scopeVerdict` only removes labels (a blanket "yes" never closes a
  question an earlier reply asked unless the message or the last reply names it). The rules
  (`closingFor`, over session-kit's `readReply`) close only an explicit answer: `Q4: yes`, `Q4 - x`,
  `yes to Q4`, "go with your picks", "not a decision"; a label in passing ("Why Q4?", "Q4 is next")
  or in a sentence that asks ("Q4: what do you mean?") answers nothing by rule, and "go with your
  picks except Q2" leaves Q2 open (`Reply.passing`, which `settles` reads). The verdict is added to
  the explicit answers and never reverses one (so "go with your picks" closes every open question
  with a pick even when the verdict lists none, where fork/main's verdict could veto it) (`judgedClosing` through `withVerdict` in the
  `board-file.ts` shim: session-kit's merge, whose scope there is the labels named in passing, since
  its `readMessage` asks the judge only about those and about messages naming none; the fork asks
  about every message, Q30 below, so its scope is every label not answered explicitly). When the call
  fails, takes over 20 s, or its answer does not parse (logged as a warning), the explicit answers
  alone close. (2026-11-30, dotfiles #860: the rules closed a question on any mention of its label,
  "Why Q4?" included.) So a bare "yes"
  right after a question block, "merge it" or "go with 2" closes what it answers, and a message that
  answers nothing (a clarifying question) closes nothing. The model is the "Decision judge" setting
  (Settings → Threads, in its own Tracker section after Text generation;
  `decisionJudgeModelSelection`, where null follows `textGenerationModelSelection`, as transcript
  cleanup's setting does), called through T3's
  text-generation path, so any provider T3 is signed in to works. That path has no free-text
  operation: `generateTranscriptionPostProcessing` is the one whose input is the whole prompt and
  whose output is one string, so the verdict's JSON travels in that string, and the prompt spells
  out the envelope `{"transcription":"<verdict JSON>"}` for text generators, which enforce no schema
  (`DecisionJudge.ts`; a fork-only operation on every provider is the upgrade path if a model will
  not put it there). That path also has no system slot: `JUDGE_SYSTEM` rides at the top of the user
  turn, under the provider's own system prompt, so session-kit's measured accuracy (its judge sends
  `JUDGE_SYSTEM` as the system prompt) does not carry over; T3's is unmeasured. The timeout is 20 s,
  not the terminal's 8: each call starts a provider CLI (2.3 s and 4.8 s with Claude Sonnet,
  2026-11-17). Model calls run under the thread's lock but never inside a transaction: the rows
  before each user message commit first (so the questions it may close include those they asked),
  then it is judged, then its closing commits with the watermark past it. The listener syncs up to 4
  threads at once, so one thread's judge does not hold up the others. The rules alone, with no model
  call, read two kinds of message. First, one sent before the judge took over: it was answered under
  them. That time is fork migration 005's one row, `fork_decision_judge_cutoff.judged_from`, written
  by the first start that runs 005 and never moved by a restart or a re-run; `syncMessages` compares
  each message's `created_at` with it. A missing row logs a warning at start and leaves every
  message to the rules. Second, every message of a pass that finds no `fork_thread_decision_sync`
  row for its thread, that is, the first time the fork reads it: an imported terminal session (which
  keeps its own times and `createdBy: user`) or a thread an official build ran. Opening a thread the
  fork never read costs no model call and shows its questions at once. A new fork thread is not
  starved: its first pass runs on its first message, before any question, so its answers are judged.
  Accepted gaps: a message sent between the judge's first build and 005's, in a thread no build read
  meanwhile, goes to the rules; so does one sent before 005 but held behind a run still running at
  the restart that ran it. A subscriber gets the current rows at once; the backlog is read in the
  background, its judged messages in full (never handed to the rules to save time), and its changes
  publish as they commit. A Reopen clicked while a thread's backlog is being judged waits for it, as
  it takes the same lock. The panel's "In draft" preview stays rule-based (no model per keystroke),
  so it can show less than what closes on send. The panel's answers (Accept, Answer…, Not a
  decision) add one line each to the composer instead of sending, so several answers go out as one
  ordinary message and the agent sees every answer. Only messages a person typed count: agent,
  scheduled-task and relayed messages close nothing. (2026-11-17: the owner's Q30 reversed the
  earlier rejection of a model judge. Rules alone left answers by key words, numbered picks and bare
  assents open, and a judge run only on messages the rules left unclosed would keep those false
  negatives: "Q4: yes, and merge it" closes Q4 by rule, so the question "merge it" answers would
  never reach it. The owner asked for the judge's model and effort to be chosen the way T3 chooses
  its text-generation model.) (2026-11-19: the owner's Q38 superseded Q30's "every message" for
  history. Opening a thread the fork had never read judged its whole history first: one old thread
  cost 71 Sonnet calls before its panel showed, and the owner's database held 79 such threads with
  485 user messages. That history was answered under the label rules, so they read it, and its
  questions show at once.) _Rejected:_ the judge only on messages the rules leave unclosed; a
  hard-coded judge model; an agent "close" tool (superseded 2026-11-26: `t3_question`, below); judging a never-read thread's whole backlog (Q30's
  default), or only its newest message.
- **Answers on AskUserQuestion cards** close the question whose label leads the card question's
  text (session-kit's `Q_LINE`, as the terminal reads it). Parts asked as "Q28 (1 of 3)" … gather in
  the card's order into one reply (`Q28: a, b; c; d`); a part left unanswered closes nothing. The
  reply goes through `closingFor` (never the judge) with that label's row alone, so "Not a decision"
  drops it and option text naming another label closes nothing else. Only a question asked before the card was answered
  closes. A message-mode card's answers also reach the thread as a user message, each question's text
  then its answer ("Q9: Ship?\nYes"); the rules read that first line as asking, so the judge closes
  the question from that message, or, when it gives no verdict, the card does. A card names its label, so any selection answers it, a doubt or a question
  ("Q9: Ship now?") included; the rules only tell a drop. Each card is read once, after the messages, through its own watermark (fork migration 004's
  columns on `fork_thread_decision_sync`), so a question reopened by hand stays open; a card answered
  while a reply is still unread waits for it. (2026-11-17: Q28 was answered on a card and stayed
  open.) _Rejected:_ a label anywhere in the card's text (a card can cite an older label); a new
  turn-item listener (the run's end already syncs).
- **Reopening:** only a shaped re-ask of a known label (one with "My pick is") reopens or rewords
  it. An unshaped line naming a known label ("Q7: nothing to change." right after the user's
  "Q7: yes") changes nothing; a label never seen before is still recorded. (2026-11-17: agent
  echoes reopened answered questions under the earlier rule, which let any line reopen one.) A
  re-ask also leaves closed a question answered by a message the reply could not have seen: one of
  a later run than the reply's (the `orchestration_v2_projection_runs.ordinal` of each message's
  `run_id`), or one whose run is still `queued`. A message sent while the agent works queues behind
  that run (possibly behind others) or is delivered into it as a steer. A queued run's ordinal is
  final only once it starts: when a newer run started while it waited, the Orchestrator's
  queued-run start renumbers it past the runs that started meanwhile, so until then a run that
  started ahead of it carries a higher ordinal than it. A steer carries the running run's own id,
  so a re-ask after one still reopens; when either message has no run (an imported message, a
  card's answer), time order decides, as before. A user message whose run never started
  (`neverStarted` in ThreadDecisions.ts) never reached the agent: it answers nothing, its
  `Veto:` lines veto nothing, and a parked chip it carries is not Sent. (2026-11-19: "Q46: yes",
  sent mid-run, was reopened by that run's reply.) _Known limits, not reproduced:_ (a) a queued
  answer read at turn end and then cancelled before its run starts stays answered, since the
  watermark never reads it again; (b) a steer the provider declines is re-sent as a follow-up run
  under the same message id, and until the resend moves that message's `run_id` to the new run, a
  re-ask in the running run's reply read in that window reopens it (and it stays open); (c) a
  `Veto:` line in a queued message whose run is then cancelled before it starts stays shown until
  the next snapshot is read; (d) an answer skipped because its run failed to start is not read again
  if T3 retries that run under the same id (only a run created with deferred start, a new thread's
  first message, can be retried that way).
  _Rejected:_ the run's start time (`$.startedAt`): a run queued before the answer can start after
  it without seeing it, and a steer arrives after the start yet is seen.
- **Dismissing:** Dismiss, on the question card (upstream's `ComposerBanner.Dismiss`, the ✕ its own card
  has for "Dismiss question without answering") and on a Tracker question row, closes the question at
  once as `dismissed` (`threadDecisions.dismiss`), sending nothing to the agent, and a toast offers Undo
  for 8 s, which reopens it (an ordinary `threadDecisions.reopen`, so unlike Reopen nothing is held
  back; the toast says "Reopening Q4…" until it is done, since Reopen waits on the thread's lock). It
  lists under the Decisions tab's Dismissed with Reopen; a later shaped re-ask reopens it as it
  reopens any closed question, and a later answer naming it changes nothing, since only open
  questions close. "Not a decision" stays a draft line the agent reads. It takes no thread lock (a
  judge call can hold that for 20 s): a sync's closings write only open questions, so none lands on a
  dismissed one; the one sync write that changes a dismissed question is the re-ask upsert
  (`applyRows`), which reopens it by design. Dismiss and Reopen both name the question as the user
  saw it (`ThreadDecisionQuestionInput`: label and `sourceMessageId`), so a re-ask racing the click
  (a new source message) is not dismissed unseen: the Dismiss is refused and reported, as a Reopen
  (or Undo) of a question asked again and answered since is ("Q4 was asked again since; nothing was
  reopened"). Reopen of a question already open (asked again, or reopened elsewhere) succeeds and
  changes nothing, so an Undo after a re-ask reports no error. The card's Dismiss waits while the
  draft answers its question, as the Tracker row's does (the row offers it only undrafted); after a
  Dismiss the card shows the next question with focus on its row, and the Tracker moves focus to the
  next row (`neighbourOf`); with none left, in either, the composer has focus. The chat view holds it
  (`useDismissWithUndo`, in `useForkChatView.ts`), so the Undo outlives the card and the panel. The state is a new value in
  `fork_thread_decision_questions.state`, a plain TEXT column, so no fork migration; a client from
  before it drops such rows (`ForwardCompatibleArray`). (2026-11-21: the owner could close a
  question the agent had replaced only by sending a message.) _Rejected:_ a table of its own;
  holding the dismiss behind its toast as Reopen is held (the card would stay up for 8 s). Tests:
  `ThreadDecisions.test.ts` "dismisses an open question without a message, …", "reopens a dismissed
  question when a later reply asks it again, …" and "acts only on the question as the user saw it,
  …"; `ThreadDecisions.question-panel.browser.test.tsx` "Dismiss on the card …", "Dismiss on a
  Tracker row …", "the card's Dismiss waits while the draft …", "dismissing the card's last question
  …", "dismissing the Tracker's last open question …" and "Undo says it is reopening …".
- **Settled by the agent** (`t3_question`, MAIN-127, the owner's Q81, 2026-11-26): a thread's own
  agent closes its open questions through the thread MCP toolkit's `t3_question`. The work Mac's
  Questions tab listed 51 open questions of one thread, one of them live: the judge never reads a
  message from before its cutoff, and a question later work made moot stays open until answered.
  `list` gives the thread's questions, open ones first in asking order, then at most 50 closed ones
  newest first (label, text, state, `askedIn`, `askedAt`, `answerMessageId`: the message that answered
  it or that the agent cited). An open one also carries `typedSince`: the ids of the owner's newest
  messages (at most 3, newest first, `TYPED_SINCE_LIMIT`) typed since it was asked that reached the
  agent, so `answer` has an id to cite; no other tool shows the agent a message id. `list` reads them
  only when a question is open. `answer` closes one as `answered` with the owner's `words` and
  `source`, the id of the message they said them in, which must be one a person typed in that thread
  (the user-authored test the judge reads by) whose run has started (`runStarted`: its `startedAt` is
  set, or it has no run), so a send still queued, which the owner can cancel and `t3_queue` can edit,
  is refused, and `words` must appear in its text, whitespace runs collapsed and case ignored; anything
  else is refused (`typedToAgent` is that test, shared by `typedSince`). The source may predate the
  question: the owner can state a preference before it is asked, and the quote keeps the stored answer
  their own words. Without `source`, the owner's newest such message since the question was asked is
  read, quote check and all; with none since, the call is refused saying so. The result then names the
  message read (", citing u4"), and `words` not in it are refused as not in the newest, pointing at the
  others in `typedSince`: the newest may not be the message that answered. A question already closed,
  by the owner's message, a card, Dismiss or the agent, is reported before any of these checks,
  whatever `source` says, and as a result, not an error: "Q2 is already answered by the user's message
  u2: "Q2: Include him". Nothing to settle." (2026-11-30: the work Mac's lead reported an agent that
  asked Q1-Q3, whose answers the parser had closed from the owner's "Q1: English / Q2: Include him /
  Q3: Leave it out"; not knowing, it called `answer` with `source: "latest"` and was refused as citing
  no message.) The description says the owner's message closes most questions by itself, so `list`
  comes first and `answer` is for one it left open; with the two new fields it grew
  `mcpToolListJsonBytes` from 65568 to 65655 (then all in `agentContextBudget.json`). Eval cases
  `question-closed-by-message` (the report) and `question-answer-without-source`
  (`evals/mcp-tool-use/cases/questions.ndjson`) hold it. `drop` closes one as `dropped` with a
  `reason`; the owner is told nothing but the row. `words` and `reason` are `ThreadParkedText`
  (trimmed, not blank), checked before the service sees them. Both are guarded as Dismiss is: only an
  open question, named by the `label` and `askedIn` the list gave, so one asked again since and still
  open is refused ("was asked again since you listed it; list again"); a closed one is reported as
  above. Only a main thread's agent settles: `ThreadDecisions.settle` and `agentQuestions` refuse what
  `park` refuses (a side chat, a subagent or delegated task, a workflow step; `QUESTION_REFUSAL`)
  through `threadRole`, the check taken out of `park` so both run the one SQL. The row keeps the
  ordinary closed states, marked `settled_by = 'agent'` (fork migration 008,
  `ThreadDecisionQuestion.settledByAgent`), so counts, groups and the re-ask rules treat it as any
  closed question. A column rather than new states: a
  client from before still lists the row (as answered or not a decision), where an unknown state is
  dropped (`ForwardCompatibleArray`), and the read-back's record needed a migration anyway. The
  Decisions tab's row says "Settled by the agent" before the words or the reason, and its Reopen
  reads Undo ("Undo the agent's settling of Q4 (reopens it)"): the same held Reopen
  (`useReopenWithUndo`, `ThreadDecisions.reopen`). Only `settle`, `ask`'s `replaces` and the
  withdrawal reader ("Stale questions" below) set `settled_by`; Reopen, a re-ask and every other
  closing (a message's, a card's, Dismiss) clear it, and every write of it writes `settled_how` too,
  so a row an older server reopened without clearing it does not read as the agent's once closed
  again. The tool's description grew `mcpToolListJsonBytes`; its eval cases
  (`evals/mcp-tool-use/cases/questions.ndjson`) have only run with `--dry-run`. _Rejected:_ Dismiss
  by the owner alone (a click per question, 51 here); new state values (above); a source message of
  any author; a source that must follow the question (asked for in PR #22's review: an earlier
  preference of the owner's answers it as well, and the quote rule keeps it theirs). _Known limits:_ (a) a drop
  stores no message, so a re-ask from the agent's previous run synced after its drop reopens the
  question (fails safe: it shows open); (b) a native in-session subagent (Claude's Agent, Codex's
  spawn_agent) shares its parent's thread, so the main-thread check lets it through, as for
  `t3_park`. On conflict: `threadRole` stays the one check `park` and `t3_question` share, and
  follows `isListedThreadLineage` as `park` does (Parked items). Tests: `ThreadDecisions.test.ts`
  "lists the thread's questions for its agent, …", "lists every open question and only the 50 newest
  closed ones", "answers an open question with the user's words and drops one, …", "cites only a
  message the user typed in this thread …", "answers only in the user's own words, from a message that
  reached the agent", "refuses to settle a question asked again since …", "reports a question already
  closed before checking the cited source" (a stale `askedIn` too), "lists the user's messages since an
  open question was asked, and answers from the newest without a source", "Undo of an agent's
  settlement is Reopen, …", "a question closed by the user's message or Dismiss is not the agent's, …"
  and "refuses t3_question's list, settle, ask and decided in every thread park refuses";
  `core.fork.test.ts` "t3_question lists, answers, drops, asks and records …" (a blank reason refused there;
  `typedSince`, an answer without `source` naming the message read, and a closed one reported);
  `ForkMigrations.test.ts` "008 marks no existing question …"; the browser test "an agent's settling
  reads as the agent's, …".
- **Asked through t3_question** (`ask` and `decided`; the owner's Q67 and Q69 via the work lead, and
  Q97, MAIN-149, 2026-11-30): an agent asks with options and keeps working. A Q-block ends the turn
  and AskUserQuestion pauses it; `ask` records the questions and returns at once, `[{label, askedIn,
  state, answer}]`. Each question: `key` (two or three words, no colon), `question` (stands alone, without "My
  pick is"), `context?` (≤ 1200 characters of markdown, collapsed on the card), `options?` (2 to 5, a
  `label` ≤ 40 characters with no colon followed by a space or ending it, read with `**` removed as
  the reply shape's `shapeOf` splits it, so "08:00" passes and "**Option A:** Postgres" does not;
  unique as matching compares them, `optionComparable`: any case, spacing and trailing punctuation,
  so "Ship it" and "Ship it!" are refused as one, and `detail?`), `pick` (an option's label as
  written, when there are options; the same colon rule; and the whole line, built as `askedText`,
  must read back through `splitQuestion` to the same key words, question and pick, so "my **pick**
  is" inside a question is refused), `reason`,
  `blocks?` (what waits on the answer; such questions sort first within their asking, in the snapshot
  and `list`). Every field but `context` is one line: the row's text is one line in the reply shape,
  and the judge reads one question per line, so a newline there could read as another question.
  `oneWay?` (a badge) and `label?`, a re-ask. `toolAsks.ts` checks every field at the trust boundary
  and the refusal lists each problem with what to change (`questions[1].pick: must be one of the
  options' labels, as written there.`); the MCP schema takes plain strings so those messages, not a
  decoder's, reach the agent. The server numbers new questions: one past the highest label the thread
  holds, asked in text or here, or named on a warned line (`fork_thread_decision_finder_lines`), in
  the one transaction that writes them, outside the thread's lock (a judge call can hold it 20 s), so
  `ask` never waits on a sync. `askedIn` is the call's id, `ask-<uuid>`, not a message id: no message
  holds the questions, and the row's `origin = 'tool'` tells it apart; Dismiss, Reopen and
  `answer`/`drop` name it as they name a reply, so a re-ask since is refused. One run's calls are one
  asking, as one reply's questions are: the run that asked a question's current wording (its revision
  of that `askedIn`, `askingRun`) is the closing rules' `turn` on the server and `askedInRun` in the
  snapshot (`askingOf` on the web), so the composer's card, the Tracker's "Latest asking" group
  (whose Show jumps to that run's reply, "Show for an asked question" below) and "go with your
  picks" take all of a run's calls together; a call from no run is its own asking. The row's
  `text` is composed in the reply shape (`askedText`), so the judge, the rules, "go with your
  picks" (which sweeps the newest asking) and `list` read it as any question;
  the snapshot takes its parts from the columns (`askedParts`). The options are stored the pick's
  first, then the rest in the agent's order (`trimmedAsk`): the card numbers them in that order for
  its keys, and the judge's prompt ("(options: 1. SQLite; 2. Postgres)", after the reason) and `list`
  carry them so, so "the first one" means the same option everywhere. Closing is the same as for a
  reply's question (the judge, the rules, a card, the agent's `answer`), but a closing applies only to
  a question still asked as it was read (`applyClosing` compares its `askedIn`): `ask` re-asks outside
  the lock, so during a judge call, and the answer was to the old wording; such a question stays open
  for the next sync. Then `matched_option` records the option the answer chose (`matchedOption` in
  `decisions.ts`): the question's own part of the message (`answerPart`) after its label is an
  option's label as `optionComparable` folds it (what the card's buttons draft), searched first, so
  an option "Yes" is that option and not the pick; else it took the pick on a bare `Q6: yes`, or on a
  message naming no label that is nothing but "go with your picks" (one clause: "go with your picks,
  but Postgres for the cache" may except any question, which only the judge reads, so it records
  none); a message naming no label chose an option only by saying exactly that option. A re-ask
  (`label`) names a question this thread's agent asked through `ask`. When a message the calling run
  could not have seen closed it (a later run's, or one still queued: Q46's rule for a reply), the row
  stays exactly as it is (wording, options, pick, `askedIn`, answer and times) with no revision, and
  the result gives its `state` and the `answer` that keeps it closed (as `list` gives it). Any other
  re-ask records a new revision, takes the new wording, clears a warned line of that label, and
  reopens the question (`answer` null). A reply's label is refused
  ("ask it again there"), as is one never asked. The text parser never rewrites a tool-asked row: a
  reply's shaped line of its label with the same pick (an agent echoing it in its Q-block), or with
  no pick (a fact question, or a bullet restating what it asked: "- **Q118, waiting batch rows:** …
  How long may it?"), changes nothing and says nothing; with another pick it changes nothing and warns
  on the Questions tab in its own section, "Q118 here names another pick than its card" (the
  snapshot's `kind: "otherPick"`), whose advice is to have the agent ask it again or dismiss it; the
  line was read, so "Could not read" ("Label lines the pattern cannot read") would mislead. That
  holds after an answer too: a reply naming another pick for an answered question warns, and the
  question stays answered. The stored line is the one naming the pick (`askingLine`; a pick wrapped
  onto the next line keeps the question's whole text), and the snapshot holds it to the same check
  (`pickNamed`): `kind` comes from the line's text, not its label's `origin`, because `ask` numbers
  outside the thread's lock and can take a label between `readUnreadLines`' read of the known labels
  and its `pending` write, so a line no reading took can sit under a tool-asked label and stays
  "Could not read"; and a pickless row the earlier rule stored (the work Mac's Q116 to Q118) shows no
  more, open or not. (2026-12-01, the work lead's ruling on Q118: a pickless restatement had warned
  as asking otherwise, and stayed `unread` after the owner answered; _rejected:_ warning on it, as
  the earlier rule did, since an agent listing its asked questions back is the common case.)
  `decided` records `items` (1 to 20 one-line choices) as a reply's "Decided without asking"
  section is, under the call's id with `origin = 'tool'`, each with Veto (the existing rows and
  `Veto:` lines, unchanged). `list` adds `origin`, `options`, `pick`, `answer` (the question's own
  part of the owner's message, as the Tracker previews it, or the agent's quoted words or drop reason),
  `matchedOption`, `answeredBy` (`user` or `agent`, null while open) and `revisions` (each `ask` of a
  tool-asked label, oldest first). Storage is fork migration 011: on `fork_thread_decision_questions`
  `origin` (existing rows `reply`), `options_json`, `pick`, `reason`, `context`, `blocks`, `one_way`
  and `matched_option`; on `fork_thread_decided_without_asking` `origin` and `run_id`; and
  `fork_thread_decision_question_revisions`, one row per `ask` of a label with the calling run
  (`callerRun`: the thread's newest started run that has not ended). After an edit, `pruneRewound`
  takes out each revision of a rewound run; the row takes back its newest revision left, keeping its
  state, or goes with its last, and a `decided` choice of a rewound run goes ("After an edit" below;
  a closing by a rewound message reopens a tool-asked question as any, `matched_option` cleared). The
  card (`QuestionPanel`, a group named "Question Q7"): the key words as the title, a One-way badge, the
  question, Blocks, a collapsed Context, then the options as stored, the pick first and marked
  Recommended (its reason under it,
  each option's `detail` under it), Answer… and Not a decision; an option adds `Q7: <label>` to the
  draft (`decisionMessages.option`) and shows selected while the draft says it (`draftedOption`, the
  server's `matchedOption` over the draft). Keys 1 to 5, with focus in the card, move focus to that
  option, where Enter drafts it; the card claims them with `aria-keyshortcuts`, which upstream's
  type-to-focus (`isKeyClaimedInPath`) leaves alone, so a digit typed elsewhere still goes to the
  composer, and each option button carries its own key, which a screen reader announces. The
  Tracker's row of an asked question (MAIN-155, 2026-11-30), with options or without (gated on
  `origin`, not on options), draws the same pieces (`QuestionChoices`, `AskedDetails`,
  `OneWayBadge`, shared with the card): the One-way badge, the question, Blocks, the collapsed
  Context, then the options, the pick first and Recommended with its reason (without options, Accept
  of the pick), Answer… and Not a decision, with no keys; Dismiss while nothing is drafted, the
  drafted line with Edit and Remove once it is. After Remove, or a neighbour's Dismiss, focus lands
  on the row's first answer. A reply's question keeps its row (Pick line, Accept, Answer…, Not a
  decision), and Accept N picks still drafts the picks. On the card and that row, a drafted answer
  stays changeable: another option, Accept, Answer… or Not a decision rewrites the question's own
  answer in place (`draftLineOf`, `withLineReplaced`, the `replaceLine` action), so the owner no
  longer deletes the text first, and each says "replaces your answer" in its name. Only that line is
  rewritten, as Remove takes one line: lines typed under it may be the owner's own instructions, and
  a leftover line stays visible in the draft where a deleted one would not. Choosing the answer already
  drafted leaves its line as it is (Answer… goes to it, keeping words typed there). A first answer moves the card on to the next
  undrafted question; a changed one keeps it where it is. A draft that answers it only together with
  others ("go with your picks") has no own line to rewrite, so the answers wait as before. The
  composer takes focus a frame after the rewrite, as its own replacements do: the editor focused
  before it takes the new text writes its old text back. The transcript shows a call compactly
  through upstream's T3 tool table (`t3McpToolPresentation.ts`: `t3_question`, and `ask` and
  `decided` as action tools) and its grouped summaries (`t3ToolSummary.ts`: "Asked 2 questions in
  the Tracker", "Recorded 1 choice made without asking", "Used the Tracker's questions 3 times"),
  English only, as the fork's other copy.
  Every field shows raw HTML as written (2026-11-30): the card's and the Tracker's question,
  context, details and reason, a reply's rows, Decided without asking, Parked rows and every pin's
  line render with `parseRawHtml={false}` (`escapeHtml` for a pin's line), so `feature/<key>-web` no
  longer reads `feature/-web`. The trade: an agent's intended `<br>`, `<kbd>` or `<details>` shows
  as text there too, as no allowlist tells `<path>` from `<p>`; markdown still renders. The tool's
  description still says only "markdown" for `context`: the budget (`agentContextBudget.fork.json`) is
  exact and growth needs the `agent-context-increase` label. Show in the chat quotes the reply as
  the chat renders an agent's text (`replyQuote`: raw HTML parsed), so a `<key>` the Tracker shows
  is left out of the quote and the reveal still finds the line.
  Main thread only: `ask` and `decided` refuse through `refuseUnlessMain`, as `list` does. Whether
  T3's own Codex threads get the tool: yes, read in the code, not run: `codexThreadRuntimeParams`
  (CodexAdapterV2.ts) registers T3's MCP endpoint per thread as `mcp_servers.t3-code` whenever
  `ProviderSessionManager.prepareMcpSession` issued the thread a credential (always, but in the replay
  testkit), and only `t3_thread_wait` and `delegate_task` are kept off that registration. An
  in-process subagent (Claude's Agent tool, Codex's `spawn_agent`) cannot be told apart: it calls
  with its parent's credential, and the server reads no `thread_source` Codex may send (inferred), so
  the description says "never from a subagent", and a T3 subagent or delegated thread is refused. The
  description also says to ask only choices the user must make and not to repeat them in a Q-block,
  which stays the way to ask without the tool. It grew `mcpToolListJsonBytes` from 63570 to 64734
  (measured by `AgentContextBudget.test.ts`): about half the new action's
  description, half the schema of its input and of `list`'s new fields, in a tool list Claude loads
  behind ToolSearch. Its eval cases (`question-ask-owner-choice`, `question-ask-not-own-choices`,
  `question-ask-child-does-not-ask` in `evals/mcp-tool-use/cases/questions.ndjson`) have only run with
  `--dry-run`. _Rejected:_ a `kind` field (the global rule's shape carries no kind; a one-way door
  is `oneWay`); a separate send bar (the draft and the Tracker's Send draft already send answers); a
  snooze (Dismiss and Reopen cover it); a tool re-ask of a reply's label (its rewind would have to
  restore a reply's wording from a revision; ask it again in the reply); taking the thread's lock
  (`ask` would wait out a judge call); upstream's document-wide digit keys (upstream's type-to-focus
  takes a digit typed outside the card first, and taking it from there would steal typing); columns for
  the key words and question (they are read back from the composed text by position, which the field
  checks keep exact). _Known limits:_ (a) a reply not yet synced when `ask` runs (a run that ended
  but whose sync has not committed) can hold a label `ask` then gives again; the reply's line is then
  read as a text re-ask of a tool label (quiet if its pick matches, else warned); (b) an in-process
  subagent's call lands as its parent's (above); (c) an answer in free words gets no
  `matched_option`, one naming no label matches only an exact option, and "go with your picks" with
  any other clause records none, even "yes to all your picks, thanks"; (d) the keys work only with
  focus in the card; (e) each `decided` call is still its own group ("Decided without asking ·
  latest asking"), so the veto strip shows only the newest call's choices; the rest wait in the
  Tracker; (f) a run's `ask` calls and the same run's reply Q-block are two askings, so the card and
  "go with your picks" take only the newer of them. On conflict: `ask`, `decided` and `list` keep going through `refuseUnlessMain`;
  `askedParts` must stay the inverse of `askedText`; the transcript's rows are the fork's entries at the
  end of upstream's tables (`T3_MCP_TOOL_DEFINITIONS`, `ACTION_TOOLS`, the summary action union and its cases).
  Tests: `ThreadDecisions.test.ts` "refuses an ask or a decided that breaks a rule, …", "numbers asked
  questions after every label the thread holds, …", "closes an asked question from the user's message
  as a reply's, …" (one run's two calls closed by "go with your picks"), "judges an asked question's
  answer with its options in the prompt, numbered as the card numbers them", "leaves open a question
  asked again while the judge read the answer to its old wording", "re-asks an asked question as a
  new revision that reopens it, …" (the row unchanged when it stays closed), "never rewrites an asked question from a
  reply's text, …", "takes out what a rewound run asked or decided through t3_question", "records
  choices made without asking from decided, …", "lists a reply's question beside an asked one, …" and
  "refuses t3_question's list, settle, ask and decided in every thread park refuses";
  `core.fork.test.ts` "t3_question lists, answers, drops, asks and records …"; `decisions.test.ts`
  "matchedOption"; `threadDecisions.logic.test.ts` "an asked question's options", "takes one run's
  t3_question calls as one asking, …" and "replaces exactly one line in place, …";
  `ForkMigrations.test.ts` "011 marks every question and choice from before as a reply's, …";
  `t3McpToolPresentation.fork.test.ts` and `t3ToolSummary.fork.test.ts`; the browser tests "shows
  an asked question's options, …", "keys 1-5 in the card move to an asked question's option, …",
  "another answer on the card rewrites its question's line in place, …", "a first answer on the card
  moves it on; changing a drafted one keeps it on that question", "an asked question's Tracker row
  offers its options as the card does, …", "an asked question without options gets the asked row in
  the Tracker, …", "a neighbour's Dismiss puts focus on an asked row's first answer", "while T3's own
  question is answered, an asked row's drafted answers wait" and "an asked group in the Tracker whose
  run has no reply has none to show in the chat".
- **Stale questions** (the owner's Q578 "All three", plan in the work lead's notes, 2026-12-03): an
  open question nobody closes stays open forever, so three ways out, none of which closes anything
  without either the agent saying so or the owner pressing a button.
  - **`replaces` on `ask`:** each asked question may name labels of this thread's open questions it
    supersedes. In `ask`'s one transaction each is closed `dropped`, `settled_by = 'agent'`,
    `settled_how = 'replaced'`, `settled_in` the call's id, `answer_text` "Replaced by Q<n>" (the
    label the new question got), once its question is written (new, or a re-ask). A re-ask that stays
    closed (a later run's answer keeps it, "Asked through t3_question") closes none: nothing new asks
    in their place. Each asked entry of the result lists the labels it `replaced`. The whole call is
    refused, writing nothing and naming each bad label, for a label this thread does not have
    (another thread's included: labels are per thread), one already closed, one the same call asks
    (its own `label` included) and one named twice; `askProblem` checks the last two, `ask` the first
    two in its transaction before any write, from one read of the labels it names. The tool's
    description gained one sentence (`mcpToolListJsonBytes` 66148 to 66286;
    the PR needed the `agent-context-increase` label). Eval case `question-ask-replaces`
    (`evals/mcp-tool-use/cases/questions.ndjson`) has only run with `--dry-run` (no API key, MAIN-15).
  - **Withdrawals in a reply:** a reply that says one of this thread's open questions is withdrawn
    closes it `dropped`, `settled_by = 'agent'`, `settled_how = 'withdrawn'`, `settled_in` the reply,
    `answer_text` the reply's own sentence. First a pattern prefilter, so most replies cost no call
    (`withdrawalCandidates` in `decisions.ts`): a sentence (`SENTENCE_END`; fenced lines blank) that
    names a label open in this thread before the reply (`labelMentions`, so Q6 is not Q60) and holds a
    withdrawal word (`WITHDRAW_WORD`). Not eligible: a label the reply asks again (a shaped asking, or
    a `REASK_LINE` with no withdrawal word: a re-ask is not a withdrawal), and a label a candidate
    sentence names as the replacing question (`REPLACER`: "superseded by Q7", "Q7 replaces Q4").
    Then the model (`DecisionJudge.withdrawn`: the judge's model setting, envelope and 20 s timeout),
    sent only those sentences and the open questions they name, under `WITHDRAW_SYSTEM`; it lists
    explicit withdrawals each with the quoted sentence, and `parseWithdrawn` keeps one only for a
    question it was sent and only with the reply's sentence that names it and holds the quote, so the
    stored text is the agent's, never the model's. Unsure, failed, timed out or unparsed closes
    nothing (a warning is logged). It runs in the reply-reading pass (`readWithdrawals` beside
    `readUnreadLines`, outside any transaction, under the thread's lock, gated as the finder is on
    judged messages), and `applyRows` closes in message order, each only while still asked as read
    (`askedIn`), as `applyClosing` does. Sentences never split at `;`: the model judges each label in
    its whole sentence ("Q4 is still open; Q5 is withdrawn: …" is one, stored whole).
  - **After an edit:** `pruneRewound` reopens a question whose `settled_in` names a rewound reply or
    a rewound run's `ask` call, clearing `settled_by` and `settled_how`, as it reopens one a rewound
    message answered; any question it reopens is kept from then (`kept_at`), as Reopen keeps one.
  - **Age badge:** `THREAD_DECISION_STALE_AFTER_MS` (contracts) is 3 days. The snapshot carries
    `staleAfter` on each open question: N past the later of its `asked_at` (its current wording's
    asking, which a re-ask moves to its newest revision) and `kept_at`; null when closed. The web
    re-renders once its clock passes it (upstream's `useDeadlinePassed`), and shows "stale?" with
    Drop (the existing Dismiss, same focus hand-off) and Keep (`threadDecisions.keepQuestion {
    threadId, label }`, wired as Dismiss is: contracts `rpc.ts`, `clientRpcPermissions.ts`, `ws.ts`,
    `RpcInstrumentation.ts`, the client runtime's `keepThreadDecision`) on the Tracker row and the
    card. Keep sets `kept_at = now` on an open question (refused on a closed one) outside the lock,
    as Dismiss; nothing reaches the agent. Reopen (Undo included) sets `kept_at = now` too, so an old
    question undone is not stale at once. Counts are unchanged: a stale question is open.
  - **Display:** the Decisions tab says "Replaced by Q<n>" (the whole line) or "Withdrawn by the
    agent" before the sentence where it says "Settled by the agent", with the same Undo (Reopen,
    which clears `settled_how`). The snapshot gives `settledHow` only beside `settled_by = 'agent'`.
    Their `answerText` is cut to the preview length but never at a label it names (`answerPart` is
    for an owner's message).
  - **Choices:** (A) nullable `settled_how` beside `settled_by = 'agent'` (with `settled_in` and
    `kept_at`), fork migration 014; _rejected:_ new `settled_by` values, which the handoff contract's
    `Literal("agent")` would make an older receiver refuse with the whole row set; the new handoff
    fields decode to null, so an older peer shows "Settled by the agent". (B) a bad label in
    `replaces` refuses the whole `ask`; _rejected:_ ask anyway and report the bad labels, which
    leaves the agent unsure what closed. (C) pattern prefilter, then the model only on candidate
    sentences; _rejected:_ the model on every reply (a call per turn), patterns alone (they cannot
    tell "Q574 is withdrawn" from "if Q574 is withdrawn"). (D) N = 3 days as one constant.
    `WITHDRAW_SYSTEM` sits in the fork's `decisions.ts`, not beside `FIND_SYSTEM` in `judge.ts` as
    planned: `judge.ts` is a verbatim copy of session-kit ("Shared logic with session-kit"), and
    session-kit has no such reading to copy.
  - **Seams:** `DecisionJudge` gains `withdrawn` (a mock of it gives `{}`); `applyRows` takes a
    `withdrawn` map beside `found`; `ToolAskQuestion.replaces`; `AskedQuestion.replaced`;
    `ThreadDecisionQuestion.settledHow` and `staleAfter`, both defaulting to null from an older
    server.
  - _Known limits:_ (a) the withdrawal prompt is unmeasured (no eval set; MAIN-15): its precision
    rests on the near-miss tests and a live run; (b) a question asked by a reply earlier in the same
    sync batch has no row yet when withdrawals are read, so it is not withdrawn there; (c) Keep names
    the label, not `askedIn`, so a re-ask racing the click is kept too (harmless: the re-ask restarts
    N anyway); (d) an abbreviation cuts a sentence ("e.g. Q4 is moot" stores "Q4 is moot"), which
    only shortens the stored reason; (e) `REPLACER` takes one replacing label per phrase, so in
    "replaced by Q7 and Q8", "Q7 and Q8 replace Q4" or "Replaced Q4 with Q7" the withdraw prompt
    alone keeps the replacing question open.
  - Tests: `ThreadDecisions.test.ts` "(fork) ask's replaces closes each named question as replaced
    by the new label" (Undo clears `settled_how`), "(fork) ask refuses replaces naming another
    thread's, a closed, its own or a repeated label, writing nothing" (a trigger failing the second
    insert proves the transaction), "re-asks an asked question as a new revision …" (a kept re-ask
    replaces nothing), "(fork) an open question reads stale N after its newest asking or its Keep"
    (Reopen keeps it from then), "(fork) closes what a reply explicitly withdraws, and nothing a near
    miss names", "(fork) never withdraws the question that replaces another" (a fake that closes
    whatever it is sent), "(fork) a rewind reopens what the rewound reply withdrew or the rewound ask
    replaced" (kept from then), "(fork) a closing by the user never reads as the agent's
    withdrawal", "(fork) a withdrawal the model gives no usable answer for closes nothing" and "(fork)
    how the agent closed a question and its Keep move with a thread"; `decisions.test.ts`
    "withdrawalCandidates" and "parseWithdrawn"; `ForkMigrations.test.ts` "014 …"; the browser tests
    "a question the agent replaced or withdrew says so …" and "an open question past its staleAfter
    shows stale? …".
- **Read-back** (MAIN-129, the owner's Q83, 2026-11-26): the Tracker's Questions tab shows a bar,
  "N questions asked before the judge took over", with Check earlier messages, while the snapshot's
  `readBackCount` is above 0: open questions asked before `fork_decision_judge_cutoff.judged_from`,
  in a thread whose read-back has not run (`fork_thread_decision_sync.read_back_at`, fork migration
  008). It calls `threadDecisions.readBack`, which judges, once, the thread's person-typed messages
  from before the cutoff that the sync has read and that follow the first such question, in order,
  each through `closingOf` against the open questions asked before it, so a message closes only what
  was asked before it; closings apply as a sync's (`applyClosing`). The request only starts it: it
  runs in the service's scope, as `subscribe`'s sync does, so a reload or a dropped socket does not
  cut it short, and the thread's lock is taken per message, so a send meanwhile waits for one judge
  call, not the whole read-back. Its progress (messages read of the total, questions closed) and how
  it ended are kept in memory and sent in the snapshot's `readBack`, the one channel every client
  already holds: each client disables the button while it runs ("Checking earlier messages…", kept
  focusable, with the count read in a live region that stays in the accessibility tree while empty,
  so its first line is announced). The bar keeps one place among the Questions tab's children in
  every branch (below the status bar, whose place a `null` holds where there is none), so it stays one
  bar, focus and live region kept, while the run closes the last open question or a send holds them,
  and it stays in Select mode while it runs. The panel, which a tab switch keeps, toasts the end and, only when the bar had this
  client's focus as it went, moves focus to Select or the Questions tab. The check and the claim run
  uninterruptible up to the fork; an end before it (nothing to read, an SQL error, a defect) gives
  the claim back and publishes the change, so no client keeps a busy button. A second read-back while
  one runs is refused, as is one after it succeeded or with nothing to read. A message the judge
  gives no verdict on (timeout, provider error, unusable answer) closes nothing in the read-back (the
  rules read it on its first pass), and then nothing is recorded: it ends "N of M messages got no
  answer from the judge; nothing recorded, try again", closings already made stay, and the button
  stays, showing the error. Otherwise it records `read_back_at`, which ends the offer for good, even
  for a question reopened later. A question the owner reopens while it runs is left open by the rest
  of it. Cost: one model call per message read. _Rejected:_ an automatic read-back of every thread
  (Q38's cost: 79 never-read threads, 485 user messages); a read-back on opening a thread; running it
  in the request (a reload killed it, and a retry started over). _Known limits:_ (a) a question
  reopened by hand before the read-back started is not told apart from one never closed (nothing
  records a hand reopen), so an older message can close it again; (b) a thread first read after the
  cutoff had its first pass on the rules alone (`judgedThread`), and its questions are never offered
  a read-back; (c) progress and the last outcome live in memory, so a server restart mid-run drops
  them, and the offer returns with nothing recorded. Tests: `ThreadDecisions.test.ts` "reads back,
  once, the messages from before the judge took over, …", "offers no read-back for questions asked
  after the judge took over", "records no read-back when the judge did not answer, …", "runs the
  read-back past its request, shows its progress, and refuses a second while it runs", "gives the
  read-back's claim back, and publishes it, when loading its messages fails" and "leaves open a
  question the owner reopens while the read-back runs"; the browser tests "offers the read-back only
  while questions from before the judge are open, …", "the read-back shows the server's progress on
  every client, …" and "the read-back keeps one bar and live region for its whole run, …".
- **After an edit (rewind):** the Tracker reflects the current transcript (the owner, 2026-11-27:
  "when I edit a previous message which removes the future questions, I still get asked these future
  questions that technically never happened anymore"). Upstream's "Edit from here"
  (`apps/server/src/orchestration-v2/CheckpointRollbackService.ts`) deletes nothing: it marks every run
  after the edited message `rolled_back`, keeps their messages and turn items, and its timeline hides
  them (`createOrchestrationV2TurnItemVisibility` in `packages/shared/src/orchestrationV2Timeline.ts`).
  The Pi provider marks runs `rolled_back` the same way when its native branch moves
  (`apps/server/src/orchestration-v2/ProviderEventIngestor.ts`, `rollBackRewoundRuns`), mid-run, so
  limit (b) below is the expected case there. `ThreadDecisions.ts` reads the same transcript
  (`inTranscript`). Each sync first runs `pruneRewound`, under the thread's lock, in its own
  transaction, published at once, so a message sent after the rewind is judged against what the
  transcript leaves open: a question a rewound reply asked goes, open or closed; a closing by a rewound
  message (the judge's, the rules', an agent's `answer`) or card reopens its question, settled_by
  cleared; the rewound replies' Decided without asking items go. Dismiss and an agent's `drop` name no
  message and stay, unless their question went. A question a rewound reply asked again ("My pick is")
  takes the wording of the reply still there that asks it (`askedInTranscript`, which mirrors
  `syncMessages`' and `applyRows`' rules) and keeps its state: a Dismiss, a drop or an agent's answer
  citing a message still there stays. The message pass, cards, the reply the judge reads beside a
  message, vetoes, `t3_question`'s source and the read-back skip rewound rows, so one the sync never
  read before the rewind is never read; the read-back checks each listed message again under the lock,
  as a rewind can land between two. A parked item a rewound message carried goes back to Open (Parked
  items, "Back to Open"); artifacts stay. The rollback's `run.updated` already syncs (`rolled_back` is
  in `ENDED_RUN_STATUSES`). The watermark is not moved: it is a `(created_at, message_id)` position,
  every message sent after a rewind is stamped later by the server (this Mac's DB, 2026-11-27: run 194
  of one thread rolled back, 195 after it), and the pass skips the rewound ones, so it skips nothing
  new. `lastTypedMessageRead` may still name a rewound message until the next one is read;
  `questionsHeld` then holds the new send until it is read, as it should. _Rejected:_ filtering every
  reader at read time (a reopened question must be open for the next message, a card, Dismiss and
  `t3_question` alike, so the state itself has to change); a new orchestration event (rule 1); moving
  the watermark back (nothing after it is skipped). _Known limits:_ (a) a question put back after a
  rewound re-ask keeps what closed it since, but not what the re-ask cleared: one closed before that
  re-ask is open (fails safe); (b) a message still in the transcript that answered a question already
  closed by a later-rewound answer does not close it again (it was read while closed); (c) a card's
  closing names no item, so it is found by its time (`pruneRewound`'s comment): a card in the
  transcript resolved in the same millisecond of the same thread reopens too; a fork migration naming
  the card is the upgrade path. On conflict: if upstream changes how a rewind marks what it removes (a
  new status, deleted rows), `inTranscript` follows its timeline's visibility. Tests:
  `ThreadDecisions.test.ts` "follows the transcript after a rewind: …", "reopens what a rewound card or
  agent settlement closed, and judges nothing rewound", "keeps a re-asked question's closings that name
  no rewound message", "reads a card answered after a rewound message the sync never read", "reads back
  no rewound message", "skips a message the read-back listed once a rewind takes it out" and "puts an
  item back to Open when the message that sent it is rewound". No web test: the client keeps no
  question rows of its own, only the snapshot's.
- **Hidden while a send is judged:** after the user sends a message while questions are open, the
  card and the Tracker's open questions (and the Questions count) are hidden, the Tracker saying
  "Reading your message", until the server has read it or its run ends, whichever is first; then
  they show with whatever the judge closed. A queued message holds nothing while it waits: its hold
  starts when it is delivered. Nothing is hidden with no question open. `questionsHeld`
  (`apps/web/src/components/chat/threadDecisions.logic.ts`) has the rules, from what the client
  already has: the sent message, its run's status (`ENDED_RUN_STATUSES`, which
  `packages/contracts/src/threadDecisions.ts` exports for the server and the client) and the
  snapshot's `lastTypedMessageRead` (read in `snapshot` from `fork_thread_decision_sync`'s
  watermark). The server publishes a snapshot whenever it reads a person-typed message with text,
  even one that closes nothing, and with no question open too ("The catch-up page" offers Bring back
  from then); every composer send has text (an image-only one carries
  `ATTACHMENT_ONLY_BOOTSTRAP_PROMPT`), and a message without text would show only at its run's end. The panel's `actions.questionsHeld` carries it to the card
  (`threadDecisionsBannerItem`) and the Tracker. (2026-11-21, the owner: "hide the questions till we
  get back a response from the judge or we get back your answer fully". 2026-11-26, MAIN-126,
  decided by the lead: the Tracker read "Reading your message", empty, for a whole queue wait, so a
  message counts for the hold only once sent.) _Rejected:_ a "judging" flag in the snapshot (the
  server cannot publish when a message arrives that it cannot read yet); publishing the watermark
  itself (round 1): it usually ends on the run's later reply, which the client cannot place against
  a queued message not yet in its timeline, so such a send stayed hidden until the next run ended;
  comparing `(created_at, message_id)` with an optimistic message's: the server stamps a user
  message with its own clock (`Orchestrator.ts`, `DateTime.now`), not the client command's
  `createdAt`, so the optimistic copy's time is not the stored one; holding from a queued message's
  send (MAIN-126's cause); picking a queued message ahead of the timeline's (round 1): a steer typed
  after it is the one the server reads, so the hold lasted through the queued run. Tests:
  `apps/web/src/components/chat/threadDecisions.logic.test.ts` "holding questions back while a sent
  message is judged"; `ThreadDecisions.test.ts` "names the newest typed message read, …"; the
  browser tests "a sent message hides the open questions until the judge has read it", "… come back
  when its run ends, …" and "a send's hold keeps the card's question and collapse".
- **When a reply is read:** at turn end (a run `waiting` or `completed`), never while a message
  streams; also when an assistant message finishes, and on subscribe, through a per-thread watermark
  (rows are derivable; replies written while an official build ran are backfilled).
- **Label lines the pattern cannot read** (the owner's Q97, MAIN-149; the work lead: "a question is
  never silently missed"; 2026-11-30; the reading moved to session-kit's own in dotfiles #860, step 2
  of Q97): the pattern is session-kit's `askedQuestions` (`readReplyDecisions`, `decisions.ts`). A line
  in the rule's shape (`shapeOf`: `Q<n>, <key words>: <question>`, then "My pick is <pick>" with its
  `: <reason>` optional, or a fact question that ends at its `?` with no pick; a list marker, bold and
  "my pick is" in any case allowed; a question wrapped over up to 3 lines joined) asks wherever it
  stands, outside fenced code and a "Decided without asking" section, so prose after the block no
  longer hides it. `askedQuestions`' `unread` names the rest: one line per label that starts with the
  label (`Q_LINE`) or a bold lead-in ("- **Gate fix, Q6:**") in no shape, less a status line that lists
  labels ("Q6, Q7 and Q8 are still open.", "Q4 is still open") and a label the reply asks in its shape
  elsewhere. Those lines (`unreadLabelLines`) send a reply the sync reads anyway to session-kit's
  finder (`FIND_SYSTEM`, `findPrompt`, `parseFound` in `judge.ts`) through `DecisionJudge.find`: the
  judge's model setting, text-generation path, 20 s timeout and envelope (`{"transcription":"<that
  JSON list, as a string>"}`). It is sent each line with up to 3 lines below it (session-kit's
  `unreadExcerpts`, `LabelLine.excerpt`), not the reply's tail, where an early line never showed;
  `findPrompt` keeps whole excerpts from the first, each cut to 600 characters, within 4000, and the
  lines whose excerpts fit (`sentToFinder`) are the ones it saw. No call when the pattern read every
  label line, nor for a label inside a sentence, nor for a line of a label the thread already has
  (`readUnreadLines`: such status lines, "Q54 is recorded.", were most of the skipped lines; ceiling:
  a re-ask the pattern cannot read, a bold lead-in with a pick, is skipped with them). What it
  lists that the pattern did not is recorded through the same upsert as the pattern's questions
  (`applyRows`), so the label rules hold: a new label is recorded; a known one is reopened or reworded
  only by a line in the shape, a pick or not (`asksByPattern`; `askedInTranscript` mirrors it), and not over an answer the reply could not have seen (Q46). A found
  question's text is the reply's own line when that starts with the label and holds the finder's
  question (`finderReading`), so a status line ("Q7 waits on the backup.") never stands for it; else (a
  bold lead-in, or a line in other words) the finder's key words and question, a fact
  question when the finder's text ends at its `?`. One line per label is sent, and a line with a pick in the shape is read by pattern, so
  there is no shaped line to prefer among them (the choice the fork made before, over its own scan of
  every label line). A label the finder was not sent is its invention and dropped, as session-kit
  drops it, so a sample of the shape in a fenced block, or a label in passing, is not recorded. The
  fork reads fences its own way before session-kit reads the reply (`fenceFree` over
  `numberedLines`): only a fence a later line closes (the same character, at least as long) hides its
  lines, so a fence never closed (a cut-off reply), a one-line ` ```sh pnpm i``` ` (inline code, as
  CommonMark reads it) or a three-backtick line inside a four-backtick block hides nothing below it;
  every other fence line is blanked, so session-kit, whose own reading runs an unclosed fence to the
  reply's end, finds none and reads the question below it. A label line the finder was sent and leaves out was read as
  asking nothing, as the terminal reads it: on this Mac's database (2026-11-30, a copy read), 84 of
  the 385 replies with a label line had one the old walk skipped, nearly all status lines ("Q54 is recorded.", "- **Q94:** I answered …"), so a warning for
  each would be noise that never clears. A line the finder could not see, or every line of a reply it
  gave no usable answer on (failed, timed out, answered no JSON list), warns: the Questions tab's
  "Could not read N label lines" bar (`UnreadLinesBar` in `ThreadDecisions.tsx`, the snapshot's
  `unreadLines`), one row per line with its reply's age, Show in the chat (the line quoted from its
  label on) and Dismiss (`threadDecisions.dismissUnreadLine`). Its advice covers both kinds of line:
  dismiss a status line; answer a question in the chat and dismiss it, or have the agent ask it
  again. The list scrolls past a few rows, and its count is in a live region that stays mounted, so a
  warning that arrives while the tab is open is announced; the other-pick section ("Asked through
  t3_question") puts its line count there too, as its heading names labels. It shows in every branch of the tab, the
  held and empty ones too. A warning clears when a later reply's asking of that label is recorded (a
  new label, or a shaped re-ask: an unshaped echo of a known label records nothing and clears
  nothing) or `ask` re-asks it, and comes back if that asking is rewound; a rewound reply's own
  warnings go (`inTranscript` in the snapshot, `pruneRewound`'s delete). A warning written before its
  label's question closed (answered, dropped or dismissed: every closing sets `resolved_at`) is not
  shown while it stays closed, a reply's question or an asked one alike (2026-12-01, the work lead's
  ruling on Q118); one written after it (another pick for an answered `ask` question) is. The
  snapshot's read filters it rather than a write clearing it, so Reopen, or a rewound answer, shows
  it again with the question, and the `unread` rows stored before the rule (the work Mac's) need no
  one-time pass. A reply's question can hold one: a label first asked earlier in the same batch has
  no row when a later reply's line of it goes to the finder. Storage is fork migration 010,
  `fork_thread_decision_finder_lines`, one row per label's unread line: `pending` is written in its own
  transaction before the call, so a reply already tried is never sent again (a restart between the
  call and `applyRows` committing finds the rows and warns instead of calling, or ends them when no
  line is left to warn, as when their labels gained rows meanwhile); `unread` is a warning;
  `cleared` names the asking reply (`cleared_by`); `dismissed` is the user's Dismiss; `found` is a
  question the finder found, with its row's text, which `askedInTranscript` reads beside the pattern
  when a rewind re-reads the replies left, so rewinding a later re-ask keeps a question only the
  finder read; a line the finder read as asking nothing leaves no row. The finder runs where the judge
  does (`judgedThread` and the cutoff, `useFinder` in `syncMessages`): a never-read thread's backlog
  goes to no model, as Q38 decided for the judge, and gets no warning either. Cost: one model call per
  reply with an unread label line, under the thread's lock and outside any transaction, like the
  judge's. _Rejected:_ a warning for every label line the finder leaves out (the status lines above);
  counting a pattern-read line without "My pick is" as unread (the finder's question carries no pick,
  so under the label rules it could change nothing the pattern's reading did not); warning on a
  never-read thread's backlog without a call (status lines, never cleared); a client of its own for
  the finder (it rides the judge's); clearing a warning on a user message that names its label instead
  of Dismiss (it can misfire on a passing mention; Dismiss cannot); taking the last line of a label as
  the found question's text (a status line below the asking line replaced it); the fork's own scan of
  label lines (`Q_LINE` alone, every line), which session-kit's `unread` replaced (dotfiles #860): it
  missed bold lead-ins and sent status lists and Decided bullets to the finder; the reply's last 4000
  characters as the finder's input (an early line was never seen, then warned of). _Known limits:_ (a) an
  indented line continuing a found question is not kept, where the pattern keeps it; (b) a batch of
  several such replies (a subscribe after a stretch on an official build) is read one call after
  another under the thread's lock, so its questions wait up to 20 s per reply, as the judge's do per
  user message (upgrade path: calls in parallel, applied in order); (c) a backlog reply's unread lines
  stay unread with no warning, and since dotfiles #860 these include an unshaped line in the closing
  block ("Q3: Should I push?"), which the old walk recorded as a question, and a row such a line first asked is deleted when its
  later shaped re-ask is rewound (the rewind finds no asking left); (d) the finder's accuracy
  here is unmeasured, as the judge's is (no system slot); (e) a Dismiss has no Undo; (f) a bold
  lead-in's warning quotes its line from the label on ("Q6:** keep the gate?"), which the citation
  reveal reports as changed text, though it still scrolls to the reply; (g) a lowercase label line
  ("q4, merge: …") is neither asked nor unread (session-kit's ceiling; the old `splitQuestion` read
  one, but no row's text starts so). On conflict: `unreadLabelLines`, `sentToFinder` and
  `finderReading` only map what reply.ts and judge.ts export (`askedQuestions`, `unreadExcerpts`,
  `findPrompt`; never re-implement them), and
  `DecisionJudge.find` keeps sharing `answer` with `judge`. Seams: Dismiss's RPC,
  `threadDecisions.dismissUnreadLine`, sits beside the fork's others in the six upstream files Pinned
  messages names (`dismissThreadDecisionUnreadLine` in `state/server.ts`). Tests:
  `ThreadDecisions.test.ts` "reads every shaped line by pattern, a fact question and a list-marked one
  included", "asks the finder only about a reply with a label line the pattern did not read", "records
  a found question in the finder's words when its line does not hold it", "keeps a question the finder
  found when a later re-ask of it is rewound", "leaves an answer as it is when a later reply's unread
  line names its label", "warns of a label line no reading took, until a later reply asks it
  readably", "warns of a label line whose excerpt the finder is not sent", "ends a reply question's
  unread-line warning once the question is answered", "ends an asked question's other-pick warning
  when it is answered, dropped, dismissed or re-asked", "shows no warning for a stored no-pick line
  of an asked question, open or closed", "words an unreadable line under a label `ask` took
  meanwhile as unreadable", "never rewrites an asked question from a reply's text, and warns only
  when a reply names another pick", "dismisses an unread line's warning, …", "takes a rewound
  reply's unread lines out, and brings back one a rewound asking cleared", "asks the finder once per
  reply, even when a restart cut the call short", "ends a cut-short reply's pending lines when their
  labels gained rows meanwhile" and "asks the finder nothing about a never-read thread's backlog";
  `decisions.test.ts` "readReplyDecisions", "splitQuestion", "askingLine", "closingFor",
  "judgedClosing" and "finderReading"; `ForkMigrations.test.ts` "010 adds the finder's lines …";
  the browser tests "warns
  on the Questions tab of a label line nothing could read, and shows its reply" and "Dismiss on an
  unread line's warning sends that line, …" and "words a line naming another pick than its card apart
  from a line nothing could read". No eval: none covers the finder here.
- **Display:** the latest reply's open questions above the composer, one at a time, built like T3's
  own AskUserQuestion panel: a header (label, key words, `1/3` with Previous/Next, upstream's
  `ComposerBanner.ToggleIcon` chevron, Open Tracker, whose tooltip counts earlier open questions, and
  Dismiss), the question as markdown, then option rows
  Accept: <pick> (its reason below it; none for a fact question, whose pick is empty: `splitQuestion`
  maps `shapeOf`'s missing pick and reason to ""), Answer… and Not a decision. The selected row follows the draft
  (`questionsClosedByDraft`, the server's fallback rules `closingFor`: "go with your picks", or a
  question's own part of the draft reading as its Accept line in any case, selects Accept) and the header says "In draft" (on a phone, the closed card's). Accept and Not a decision move to
  the next question the draft does not close, only once the composer took the line; Answer… stays
  (its bare `Qn: ` is a place to type: while the server's reader, `closingFor` on the whole draft,
  leaves it open, the draft state reads it as Answer chosen, even beside "go with your picks", and
  the Tracker's draft bar names it as unanswered and will not send it: `unfinishedLabels`). From two open
  questions up, the header has a quiet Yes to all, which adds one Accept line per question (`Q3:
  yes`, `Q4: no`: `answerLines`, the helper the Tracker's "Accept N picks" and Select mode also use),
  in order, only for questions with a pick that the draft does not already close, so a second press
  has nothing to add. Nothing in the panel sends: the only send outside the composer is the Tracker's
  labelled "Send draft". (2026-11-17: the owner's Q31 added Accept and send and a Yes to all line
  `Yes to your picks: Q3, Q4`; Q34 removed both send arrows, since an unlabelled arrow sends
  half-typed text in one mis-click; Q36's design moved Yes to all to one line per question, the lines
  every other answer writes.) The card starts closed, one row naming the question, its count and
  its controls; a click or Enter on the row opens it (2026-12-24, the owner's Q837: "Start closed";
  the open card looked odd on opening an unread thread). A store in `ThreadDecisions.tsx`
  (`useQuestionCardViews`, by thread) holds the card's shown question, its collapse and the newest
  asking it has seen, so a send's hold, which unmounts the card, does not reset it, and moving
  between questions keeps it open. A newer asking that arrives while the card is on screen leaves
  an open card open, on the new asking (the card shows only the newest asking's questions; the rest
  are "+N earlier"), while the question it showed is still open; otherwise, and for an asking that
  arrived while the card was unmounted, the card starts over closed, on the first question (the
  lead's ruling on Q837: shutting a card the owner is reading is not what they asked). The view a
  newer asking first shows is written to the store at once, so a later change to the earlier
  questions (one closing, or reopened) does not move it. The card is keyed by thread, since a
  thread switch keeps the composer mounted and the card must not carry one thread's mount into another. The whole header row is its one collapse
  control, as upstream's card's row is, so it has one hover: a full-row `CollapsibleTrigger` under the
  row ("Hide Q4" / "Show Q4"), the label and chevron drawn over it with pointer events passing
  through, and the other controls above it. Upstream makes its row the button and nests its Dismiss in
  it as a `span role="button"`; with five controls here that would be five nested pseudo-buttons, so
  the trigger sits under them instead. (2026-11-21: the owner's screenshot showed two collapse
  controls with different hovers.) The browser test "the question card's whole row is its one
  collapse control, …" counts the `aria-expanded` elements. While T3's own question is pending, the composer hides this panel
  (`shelfItems`), and a browser test holds that. Nothing shows inside replies, and nothing on mobile.
  (2026-11-17, replacing a strip of one row per question that the owner called ugly; design approved
  by a two-model council.) _Rejected:_ a two-line list (tall, three buttons per row); chips with
  popovers (hide the question); one banner per question; real radios with arrow-key selection (the
  native panel uses buttons too).
- **The card glides.** The owner (2026-12-31), with a recording of the card opened and closed five times
  on their phone: "Check the stutter that happens multiple times." Its panel's height was a CSS
  transition, so every step of it was a new height of the composer's overlay, and at each ChatView
  measured the overlay, drew the chat for the new room and scrolled it: 18 to 22 renders for one opening.
  Now the card takes its height at once, ChatView hears it once, and card and chat are drawn from where
  they were to where they are by a `transform`, which the browser moves without the page
  (`apps/web/src/components/chat/cardGlide.ts`; `glideCard`, called by the card's toggle alone).
  - The 200 ms are the transition's, the curve is the one the composer itself grows on
    (`useComposerRestingTransition.ts`). A second press on the way, opening or closing, turns the card
    round from where it is seen, in the part of the time that way takes. With reduced motion nothing
    moves. "Panel animations" has no say, as before.
  - What moves with the card: all that stands over it above the composer (other banners), the chat where
    its place changes, and "Scroll to end". The composer stays still and covers the card's lower part:
    during a glide the card's place in the page is as tall as the open card and cut off below. A chat
    scrolled up does not move.
  - Only the toggle glides. A height that changes otherwise (the next question, Context, an answer, a
    banner that comes or goes) is there at once, as before. So is, since then, a card that a newer asking
    closes: its panel's transition used to run there too.
  - Not among what moves: a terminal drawer so tall that the composer's height caps it, and a preview's
    mini player that lies over the chat. Both take their new place at once, where they used to follow
    each step of the transition (read in the source, not tried).
  - What follows the chat by its scroll (a citation's comment, a selection's actions, the reading
    position) hears that scroll while the chat is still on its way, so it is told once more at rest.
  - **Its inside is made ahead** (`useMadeAhead` in `ThreadDecisions.tsx`), a second after the thread is
    shown or the card has closed, in a React transition, which a tap or a key interrupts. Hidden, it is
    laid out by nobody. It is made anew a second after each closing, so it opens at its top with its
    Context closed, as when an opening made it; a card opened again before that shows the inside it had,
    an open Context with it. A making that a tap overtakes is dropped: an open card's inside stays.

  _Rejected:_ fewer renders of ChatView at each step of the transition (the chat would still be laid out
  anew at every step). Laying the closed card's inside out ahead as well (not hidden, but unseen): it
  would save that layout, 6 to 9 ms of an opening at 4x, for a card that then takes part in every layout
  of the chat's page. Numbers, on a production build as full as the owner's with the processor slowed four
  times (`scripts/fork/measure.ts --only card`, 6 rounds, `7f10ea39a56` → this, median), opening and
  closing: ChatView renders 22 → 2 and 12 → 1; the page's thread in all 243 → 111 ms and 209 → 49; the
  worst frame after the first 21 → 16 ms and 20 → 5. On a desktop's screen: renders 16 → 2 and 9 → 1, in
  all 275 → 171 ms and 257 → 80, the worst frame after the first 34 → 21 ms and 28 → 9. The goal was no
  such frame over 16 ms: the phone's screen holds it by the median, an opening on a desktop's does not,
  and its 21 ms are accepted for this landing (by the lead session), as better than before; what that
  frame holds is still to be looked at. `measure.ts` has the phone's screen alone: the desktop's numbers
  are of the same builds on a page of 1440 × 900, pressed by a mouse, read from the trace the same way by
  a script that is not kept here. The longest wait between two steps of an opening, as the page sees it:
  26 → 21 ms, on a desktop's screen 36 → 19. What it costs: all the layout now comes before the first
  step, so the card starts to move later, on the phone's screen 59 ms after the press where it was 35
  (closing 40 for 22), on the desktop's 70 for 51 (closing 46 for 50). The glide starts one frame in for
  that (`AHEAD_MS`), and ends no later than the transition did. A key in the composer costs the same with
  the card's inside made. Not measured: the phone's own graphics, and Safari.

- **Tracker:** the right-panel surface with the Questions, Decisions and Messages tabs (Messages: its
  own section, "Pinned messages"). Parked and Artifacts
  are right-panel surfaces of their own beside it (kinds and ids `parked` and `artifacts`,
  per-thread singletons like it; MAIN-57, MAIN-58, 2026-11-19), each with its count on its strip
  tab and in the tab's accessible name (open parked items; every artifact row): `useForkChatView.ts`
  counts them from the snapshot, `RightPanelTabs` takes them in its `forkPanel` prop, and
  `useForkTabCount` (`forkRightPanel.tsx`) words them. Their add-panel letters are K (Parked) and
  R (Artifacts; A until 5967, when upstream's Subagents took A), their icons the palette's `ArchiveIcon` and `ShapesIcon`; a bare `/park` and the
  palette's "Show parked items" (not in a side chat) / "Show artifacts" open them. `decisions.toggle`
  still toggles the Tracker alone (since 6145 `rightPanelStore.ts` has no `toggle(ref, kind)`, so
  `forkPanelShortcuts` in `forkRightPanel.tsx`, which `useRightPanelActions.ts` spreads into
  upstream's shortcuts, closes the panel when the Tracker is its shown surface and otherwise calls
  upstream's `open`). Its user-visible name is Tracker everywhere (its tab, both
  add-panel menus, the command palette's "Show Tracker", the keybinding's "Tracker: Toggle" in
  `KeybindingsSettings.logic.ts`'s `LATE_COMMAND_LABELS`, the panel header's Open Tracker); the tabs
  keep their names. Its ids stay `decisions` (the surface kind and id in `forkRightPanelSurfaces.ts`
  and `closedViewStore.ts`, the `decisions.toggle` command, `decisionsPanelTabStore.ts`): persisted panel
  state, reopenable closed tabs and saved keybindings name them. (2026-11-17: the owner's Q31 renamed
  it from "Decisions".) Its look is the owner's approved final design (Q36, 2026-11-17; boards and
  spec in the dotfiles repo's `.local/.execution/t3-native-board/notes/tracker-final-design.md`):
  - Tabs are T3's segmented toggle (`w-fit`, its compact `segmented` size) with neutral counts; the
    selected one has a `muted-foreground` border (at least 3:1). Questions counts open questions; Decisions counts the choices the newest
    reply with any made without asking, less those vetoed or in the draft (`choicesToReview`).
  - **Questions:** a status bar ("2 to answer · 1 in draft", Select); one group per asking reply with
    its age, a button that shows that reply in the chat, and "Accept N picks" (`answerLines`: only
    questions with a pick the draft does not close, hidden at zero). A row has its label chip (open,
    or "In draft" in words), key words, the question and "Pick: …" as markdown, then Accept: <pick>
    (none without a pick), Answer…, Not a decision and Dismiss (above). Once the draft closes a question, the row shows
    the line that does it (`draftLineOf`): its own `Qn: …` line with Edit (the caret goes to the end
    of that line) and Remove (that line leaves the draft, `withoutLine`), or a shared line ("go with
    your picks", one naming several) with Edit in composer only. The label may be typed in any case.
    Only Answer… and Edit move focus to the composer: Accept, Not a decision, Accept N picks, Veto
    and Add add their lines without it (`insert`'s `focus: false`), and focus goes to the row's next
    control (Edit after Accept, Accept or Answer… after Remove, Remove after Veto and back, Select
    after Add; `useFocusAfter`), so a keyboard user answers row after row. The panel is keyed by its
    thread (`ForkSurfaceContent.tsx`), so Select mode never carries over to another thread.
  - **Show in the chat** goes through T3's citation reveal (`assistantCitationNavigation`), quoting
    the group's first `Qn, key words` (or a choice's text): it scrolls to the reply and highlights the
    quote. The quote has no real offsets, so one that occurs twice in the reply, or whose markdown
    renders differently, still scrolls there but shows T3's "The quoted text has changed". One that
    renders to nothing (a choice that is only raw HTML, `- <br>`) is no citation, so the reply is
    shown by the jump a Pinned row of yours takes, with no highlight (`useShowReply`).
  - **Show for an asked question** (2026-12-16; the owner: "I should be able to jump to the question
    also from the questions here", and Q725, "The turn's reply"): a group asked through t3_question
    has Show too, the same button and name ("Show the latest asking in the chat"), and it jumps to
    the reply of the run that asked it, the one the owner read when the questions arrived. That
    reply need not quote them, so the jump is message-level (`useShowReply` with an empty quote, the
    Pinned jump: it pages history back and opens the fold holding the message, `openFoldHolding`).
    The server names it in the snapshot, `askedInRunReply` beside `askedInRun` (`askingReply`): the
    asking run's last assistant message as `syncMessages`' `replyByRun` reads a run's reply, only
    once the run has ended, that message is done streaming and no rewind took the run; null
    otherwise, and from an older server (a decoding default). The client could not resolve it: it
    holds only the pages of messages it loaded, and an asking can be older than those. A sync whose
    messages include the reply of a run that asked through t3_question publishes, though that reply
    changes no row. No Show while the run goes on, after a rewind, for a call from no run, or on a
    moved thread (its rows carry no run: "Tracker rows on a handoff"); `isUntravelledMessageId`
    still hides a reply group's. _Rejected:_ jumping to the t3_question call inside its fold (the
    owner chose the turn's reply, Q725). _Known limits:_ a run that ended with no assistant message
    has no Show; the jump does not highlight the questions in the reply; a Decided group recorded
    through t3_question's `decided` still has none. No seams in upstream files. _Tests:_
    `ThreadDecisions.test.ts` "names an asking run's reply once the run ends and the reply is done,
    …", `packages/contracts/src/threadDecisions.test.ts` "reads an older server's asked question as
    one with no reply to show", `ThreadPinned.browser.test.tsx` "shows an asking's run reply by the
    message-level jump, …", and `ThreadDecisions.question-panel.browser.test.tsx` "an asked group in
    the Tracker whose run has no reply has none to show in the chat".
  - **Select mode:** the whole row toggles; a reply's checkbox counts only selectable rows and is
    mixed for some; rows the draft holds are disabled (without the board's dashed box: `Checkbox`
    owns its border and has no such variant). The dock previews the whole draft after the
    action (existing lines, `+` new ones; questions without a pick are listed as skipped under
    Accept picks) and has one "Add N to draft", after which Select mode ends. The capped preview
    scrolls to the lines it adds and takes keyboard focus. Select mode also ends by itself once
    nothing is left to select.
  - **Draft bar** (Questions and Decisions, not in Select mode, while the draft holds Tracker lines:
    `draftSummary` is more than plain `"text"`, that is answers, vetoes or an unfinished `Qn:`; a
    draft of plain text is the composer's alone; MAIN-61, MAIN-64), styled like T3's panel footers
    (`ThreadPullRequestsPanel.tsx`: `border-border/60`, `text-2xs`, `xs` buttons): what the draft holds
    (`draftSummary`: "2 answers · 1 veto + other text"; a bare `Qn: ` that `closingFor` leaves open is not counted but
    named, "Q5 unanswered", and holds Send draft back), Review (focuses the composer) and "Send draft", the
    composer's own send (`ChatComposerHandle.submit()`, so the same refusals, queueing
    and steering; "Not sent" only when it refused without a word). `useDraftActions` in
    `ThreadDecisions.tsx` holds the send and the line edits; it is a hook outside ChatView's body on
    purpose: written inline there, an earlier send hook's callback kept earlier renders' thread
    structures alive, and upstream's browser test of that failed (upstream has since removed it as
    flaky, #51589, so nothing holds this now). While the composer answers T3's own pending question its
    prompt is that answer, so the line edits read the draft from the draft store, and Edit, Remove
    and Send draft are disabled meanwhile (`answeringPendingInput`).
    The actions name the draft (`draftTarget`) and never carry its text, which changes at every key:
    each part reads what it draws of it (`useOfDraft`), and ChatView keeps `inDraft` alone, the same
    object until a key closes a question. Read in the hook, the text rendered the whole chat view at
    every key (2026-12-30, a phone's processor: 14.7 ms from key to frame, 10.5 since, upstream's
    build 10.3); `ChatView.fork.browser.test.tsx` counts its renders.
  - **Decisions:** "Decided without asking" first, a group per reply. Veto adds `Veto: <text>`; the
    row then shows "In draft", the line and Remove; once sent it reads "Vetoed". Vetoed comes from the
    server: the snapshot marks an item `vetoed` when a person-typed message after its reply holds
    that line (lines read trimmed; a message whose run never started, `neverStarted`, is ignored; as the panel reads its draft; one read of the thread's messages
    with a `Veto: ` line, matched in TypeScript), and a message with a `Veto: ` line publishes a snapshot even when it closes no
    question. (A client-side check would miss messages the timeline has not loaded.) Then Answered
    (accent chip), Not a decision and Dismissed (muted chips), each answered one with "You" and the question's own part of the
    answer (`answerPart` in `packages/shared/src/sessionKit/decisions.ts`, derived on the server from
    the full message: from the label to the next label that opens an answer, the whole message when
    the label is not named), "Pick was: …" when that part's first line does not read as the Accept
    line in any case and without trailing punctuation (`acceptsPick`), and a per-row Reopen.
  - **Reopen** is held behind a toast with Undo for 8 s of Base UI's toast timer, which pauses while
    the pointer is over any toast, while a toast has keyboard focus, and while the window is in the
    background. The reopen RPC goes out only once the toast is gone (`onRemove`), so an Undo that
    reaches it while it fades still counts; each toast acts on its own hold only, so a toast still
    fading after Undo cannot send a newer Reopen of the same row. Undo and the ✕ cancel; Escape and a
    swipe close the toast like its timer, so they send it (Base UI reports them as an ordinary
    close). The chat view holds it (`useReopenWithUndo`, which `useForkChatView.ts` puts in the
    Tracker's actions), not the panel,
    so switching to Parked or Artifacts, which unmounts the panel, keeps the Undo (Astra on #7); the
    hold names its thread, so its toast reopens that one after a thread switch too. ChatView
    unmounting or the page going away (`pagehide`, best effort) sends what is still held. With Dismiss (above), it is one of the two Tracker actions that skip the draft; the row's Reopen
    stays disabled while held or sent, until the snapshot moves the question back. No bulk Reopen.
    (2026-11-17: a window timer that ignored hover, and a ✕ that committed, reopened a question the
    owner had undone.)
  - **Colours:** every colour comes from a role a T3 theme sets (`themePalette.ts`
    `APP_THEME_VARIABLES`), so changing the theme restyles the Tracker, Parked and Artifacts
    (MAIN-59, 2026-11-19; _rejected:_ the fixed Tailwind palette it had before). `success` and `info`
    are fixed Tailwind colours no theme sets, so the fork uses neither: `warning-foreground` on
    `warning-surface` for open, `accent` with `foreground` for answered and for a selected row (its
    `ring` border marks it), `muted`/`secondary-foreground` for not a decision, `primary` for Send
    draft and Add, and three fork tokens in `index.css`: `--tracker-draft` is the primary (message
    action) role, `--tracker-pick` the update role's foreground, `--tracker-agent` the warning role's
    foreground. Primary is a button fill no theme solves against the panel, so `--tracker-draft` is
    mixed a fifth toward the foreground in both modes (5.0:1 or more on the default theme; a custom
    theme with a pale message action can still fall short). Reopen's toast and `/park`'s (Parked,
    and Left out a placeholder) take no `type`, since the info icon is fixed blue and the success
    icon fixed green. On the default theme
    the draft and the pick are both blue, since its update role is its primary; each colour sits
    beside a word. Parked's kind icons use the update and warning roles' foregrounds, each beside its
    words.
- **Code:** `apps/server/src/decisions/ThreadDecisions.ts` (one service for ws.ts and MCP; its
  `agentQuestions`, `settle` and `readBack` serve `t3_question` and the read-back),
  `apps/server/src/decisions/DecisionJudge.ts` (the model calls: `judge`, `find` for label lines
  the pattern cannot read, and `withdrawn` for a reply's withdrawals),
  `apps/server/src/decisions/toolAsks.ts` (what `t3_question`'s `ask` and
  `decided` accept, and the text a tool-asked row stores),
  `apps/web/src/components/chat/ThreadDecisions.tsx` with its rules in `threadDecisions.logic.ts`,
  `ThreadParked.tsx` and `ThreadArtifacts.tsx` beside it (the two surfaces, on the same snapshot;
  Artifact calls are read by `apps/server/src/decisions/artifactCalls.ts`),
  `apps/web/src/components/settings/DecisionJudgeModelRow.tsx`, contracts in
  `packages/contracts/src/threadDecisions.ts`.

### Parked items

- **Kinds** `agent` ("For the agent": words to send it later) and `me` ("For me"); states `open`,
  `done`, `dropped` and `sent`; parked by `user` or `agent`; per thread. Fork migration 007 mapped
  the stored kinds: `prompt` to `agent`, `todo` and `later` to `me` (MAIN-67, MAIN-68, 2026-11-19,
  with session-kit's own rename, dotfiles PR #732). _Rejected:_ the three old kinds, which said when,
  not who acts. On the wire both ends stay readable by a build from before the rename (GPT-6 Sol,
  round 7): the server sends each row's kind in the older word and the clients park and move in it
  (`OLDER_KIND_WORD` in `packages/shared/src/sessionKit/parks.ts`); the server takes every word, old
  or new, and the clients read any (`ThreadParkedItem.kind` is a string, read through `parkKind`, an
  unknown word the person's). Switch the wire to the new words once no build from before the rename
  is in use.
- `/park <text>` is T3-local: it never reaches the provider. It is parsed with session-kit's
  `readParks`/`isPlaceholder`, so the syntax matches session-kit's `/board`: `agent` and `me`, the
  old words still accepted, and a bare `agent` or `me` names a kind only on the first line (after it,
  `agent:`), since those words start lines of prose. It is refused while editing a queued message,
  with attachments, on an unstarted thread, on mobile (a queued message edited to `/park` too), and
  in a side chat, in its pane or at its own URL: a side chat never holds parks, as `t3_park` and the
  server refuse it (Astra on #7; in its pane the panel is its parent's, `hostRightPanel`, so a bare
  `/park` would open the parent's). The menu leaves `/park` out there too, and at its own URL the
  panel offers no Parked tab. A subagent (one T3 or a linked machine delegated: the contracts'
  `isDelegatedAppThread`) is refused the same way (MAIN-105): only the main thread parks on the
  owner's list. So is a workflow run's agent step (`lineage.workflowStep`, MAIN-114, 2026-11-23),
  with its own words ("A workflow step can't park", `WORKFLOW_STEP_PARK_MESSAGE`): its thread is
  read through its run, where no Parked tab is shown. One helper decides it on the client:
  `threadParks` beside `isDelegatedAppThread` in `packages/contracts/src/orchestrationV2.ts`
  (upstream's `isListedThreadLineage` and not delegated); `isDelegatedAppThread` stays upstream's
  (its other callers decide prompt suggestions and thread lists by it). The composer's refusal only
  saves a round trip: `ThreadDecisions.park` refuses the same threads in SQL for every caller (the
  Parked tab's field, `t3_park`, any client), held equal to `threadParks` by "refuses to park
  exactly the threads threadParks rules out" in `ThreadDecisions.test.ts`, and to `parkRefusal`
  beside it (why not, for each refusal's words). The Command Palette offers no "Show parked items"
  where `threadParks` says no. A bare `/park` opens the Parked surface. On conflict: if upstream's
  `isListedThreadLineage` gains an exclusion, `ThreadDecisions.park`'s SQL and `parkRefusal` must
  follow it (until then `parkRefusal` reads the new kind as a workflow step).
- `t3_park` in the thread MCP toolkit, for every provider: its `kind` takes `agent` or `me`, and the
  old words, which `ThreadDecisions.ts` maps when it stores the row (`PARK_KIND_OF_WORD` in
  `packages/shared/src/sessionKit/parks.ts`, a total record that `parks.test.ts` holds equal to
  session-kit's `parkKind`). A stored row an older build wrote with an old word is read through
  `parkKind` too, so it stays listed. Its transcript row reads "Park an item" ("Parked 2 items" in
  a summary, action `tracker-park`): since 6253 upstream refuses at compile time a served tool with
  no entry in `T3_MCP_TOOL_DEFINITIONS` (`RequirePresentation`, `McpHttpServer.ts`), and before it
  a `t3_park` call showed as a bare tool. Its description was cut to keep the tool list within
  `fork/main`'s agent context budget (`agentContextBudget.fork.json`): a PR into `fork/main` that
  raises it fails `.github/workflows/fork-context-budget.yml` without the `agent-context-increase`
  label. It refuses delegated child threads itself, and passes on `ThreadDecisions.park`'s refusals
  as `invalid_request`: a side chat (`SIDE_CHAT_PARK_MESSAGE`, the one rule, as `/park`), a subagent
  (`SUBAGENT_PARK_MESSAGE`, for a caller other than `t3_park`, which refuses one first), a workflow
  step (`WORKFLOW_STEP_PARK_MESSAGE`) and placeholder text.
  Its eval cases
  (`evals/mcp-tool-use/cases/parked.ndjson`) have only run with `--dry-run`; a real run is owed.
- **Moved threads** (the owner's Q101, 2026-11-30, superseding their MAIN-152 veto): a park on a
  thread moving to a linked environment (`handoff.state` `departing`) or moved there (`departed`)
  is refused, since it would stay on a copy the sidebar hides, after its rows were read for the move
  ("Tracker rows on a handoff"). `pending` (a message still keeps the thread here) and `failed` (the
  move released it) park as before. One rule for every way in: `ThreadDecisions.park` reads the
  stored `handoff` in the transaction that writes the item (`threadMove`), so a move that starts
  after the check reads what it wrote (`departOnce` reads the rows once departing); `t3_park` and
  the Parked panel's field reach it as every park does. The contracts' `parkRefusal` gives it as
  `{ moved }`, after `threadParks`' own reasons (a side chat that moved says it is a side chat),
  and "refuses to park exactly the threads parkRefusal refuses" in `ThreadDecisions.test.ts` holds
  the SQL to it for every handoff state. The words name where the thread went from what upstream
  stores on the source: the link's label (`handoff.label`) and, once departed, the continuation's
  id (`handoff.threadId`); upstream stores no title for it, so they add the source's own, which
  the import gave the continuation (a rename on either side since is not seen). The agent's
  (`movedParkMessage`) carry the id, which it can act on; the web's (`parkRefusalWords` in
  `composerSend.logic.ts`, for `/park` and the panel) the title. The panel reads the thread's
  shell (`useThreadShell`) and turns its field and Park off, saying why under them
  (`aria-describedby`); `/park` cannot reach the server there anyway, since upstream closes the
  composer on such a thread (`threadHandoffSendBlockReason`). `threadParks` is unchanged: a moved
  thread keeps its Parked tab. _Items parked before the move stay workable_ (edit, done, drop,
  reopen, Add to draft where a composer takes it): when the rows did not travel (an official or
  older peer, a sync that did not finish) the source is their only home, and when they did, a
  change here touches only this copy, as before; refusing those would strand the first case for no
  gain in the second. _Rejected:_ forwarding the park over the link (the owner ruled refusal).
- **Add to draft and Sent** (MAIN-75, the owner's Q55 design, 2026-11-20):
  - **A chip.** Add to draft (an open item for the agent) puts the item in the composer as a chip of
    the fork's composer-context kind `parked` (`ParkedContextRecord` in
    `packages/contracts/src/composerContext.ts`), the way T3 attaches a thread or a machine: the
    chip's reference goes in the text, its record in the draft's `parkedContexts`, and a send
    carries the record in the message's `context`. The provider gets the words through upstream's
    `projectComposerContextForProvider`, as every kind does: a `[Parked: …; ref=…]` marker where the
    chip stood and the words in the `<t3_context>` envelope (`composerContextReferences.ts`'s
    `parked` case). Focus stays in the panel, so several items go in one message. After a closing
    code fence the chip goes on a line of its own (`endsAtClosingFence` in
    `threadDecisions.logic.ts`, read with the composer's own document builder), since one joined to
    the fence line would reopen the block and sit in it as code (Sol round 3, S4). Add to draft is
    off while the composer edits a queued message, answers the agent's question (that send is the
    answer), as `/park` is, or the thread cannot take a message; the button stays focusable
    (`aria-disabled`) so its tooltip, and the menu item's second line, say which, and a screen
    reader hears it as the button's description (`aria-describedby` to a visually hidden reason:
    the tooltip describes the button only while it is open, "Tooltips"; Opus round 2, O1). The
    menu's Add to draft is blocked the way the lock blocks an action (below).
  - **Locked while drafted** (the owner's Q56, MAIN-82, 2026-11-20): while a draft this client holds
    has an item's chip, the thread's own draft or an open queued message's edit (either would send the
    words it holds; the lead's ruling R3), its row says In draft, and Edit, Mark done, Move and Drop
    stay in its menu, focusable and unavailable, each with "remove the chip from your draft first" under
    its name and as its description (`aria-describedby` to a visually hidden reason;
    `ParkedMenuAction` in `ThreadParked.tsx`, which says why the actions need no guard of their own,
    and which the menu's blocked Add to draft uses too). An editor opened before the chip went in
    cannot Save either (its Save and its text field are described by the reason, since Cmd/Ctrl+Enter
    then saves nothing). Copy text stays, and a resolved item's Reopen is never locked (the person's
    override, R1), even while a queued message's edit holds its chip. Deleting the chip frees them.
    Nothing rewrites a draft's chips: a chip holds the words it was added with until the user deletes
    it or sends.
  - **Undo** has one gate, in the editor (`removesRefusedParkedChips` in
    `ComposerPromptEditorTiptap.tsx`, which calls the fork's `removeParkedChips` in
    `apps/web/src/composer-parked-chips.ts`; the lead's rulings R5 and R7): a parked chip an undo or
    redo brings back without a live record stays only if its item is still Open and for the agent, the
    record the composer kept when the chip was deleted has the item's current words, and the chip's
    label is that record's label, cleaned as a chip's label is (`parkedChipRestorable` in
    `threadDecisions.logic.ts`, and `ChatComposer.tsx`'s `restoresParkedChip`, which says why it is
    compared cleaned). The label matters because a later chip of the same item replaces the kept
    record: without it, an older chip came back carrying the newer record's words (Opus round 4, C1).
    A refused chip goes again with one space beside it, in a transaction kept out of undo history, so
    the selection maps through the deletion and the agent is sent no `unavailable` marker (as upstream
    replaces a stale skill chip after an undo); several go in one transaction, each range mapped
    through the ones before, since two chips one space apart both claim that space (C2). The gate runs
    before the composer hears of the change, from `onSelectionUpdate` too, which Tiptap emits before
    `onUpdate`; the composer then restores the kept record of every returning chip it hears of. A
    queued message's edit holds the chips that message carries (its items Sent by it): one comes back
    while its item is still Sent, with the same words (`parkedChipRestorable`'s `editingQueuedRun`,
    from `useParkedDraft` in `ThreadDecisions.tsx`); reopened and then edited or marked Done, it stays
    out (Opus round 6, C1). Sent is judged without knowing which message sent it (the snapshot
    carries no message id), so another window's send of the item lets such a chip back in: the
    cross-window limit below (R8).
  - _Known limit:_ another client can edit or resolve an item while it is drafted here; nothing can
    stop it. Another client includes another window or tab of this app on the same machine: drafts do
    not sync between windows, so the lock holds only in the window whose draft has the chip (the
    lead's ruling R8). The row shows the new words or state, and the chip stays until the user deletes
    it or sends; the message carries the words its sender saw. What the server then does is the Sent
    rule's: an item still Open (edited elsewhere) is marked Sent by that message; one already Done or
    Dropped stays as it is, since the pass reads only Open and Sent items, though the agent got its
    words.
  - _Known limit_ (the lead's ruling R4): a chip dragged from one composer to another arrives without
    its record, as upstream's thread and machine chips do, and reaches the agent as `unavailable`;
    nothing strips it. Delete it and use Add to draft.
  - _Superseded_ (2026-11-20): the chip followed its item: every edit, resolution or move rewrote the
    chips in the draft, kept out of undo history. Round 3 of PR #9's chip review found it raced the
    snapshot (a delayed Save landing in another machine's draft, a stale snapshot putting old words
    back), erased undo history between two chips, collapsed a selection, ignored IME composition and
    shared state between composers, so the owner chose the lock (Q56) over fixing each case.
  - **Stash, paste and recall carry no parked record.** A stash restore and a paste drop parked chips
    from the text (`withoutParkedReferences` in `packages/shared/src/parkedReferences.ts`, which web and
    mobile share: each chip goes with one space beside it, and nothing else is trimmed, so trailing
    spaces the user wrote stay), as prompt-history recall already does, since the item may be another
    thread's, resolved or edited since, and a chip without its record reaches the agent as
    `unavailable`. A pasted chip the draft already holds stays single. Add to draft attaches
    it again (Sol S5, Opus O1). Since 5399 upstream moves a queued message being edited to the stash
    only when the stash can hold all of it (`canMoveEditToStash`, `useQueuedRunEdit.ts`); a parked
    record counts as one it cannot hold, so that edit stays where it is (its case is in
    `useQueuedRunEdit.fork.browser.test.tsx`). A cut and paste of a chip within one draft drops it too; undo or Add to
    draft brings it back. A paste into a fenced code block keeps them verbatim: since 5332 upstream's
    `collectComposerContextReferences` skips a reference inside a closed fence, so it is literal text,
    never context, and marks nothing sent. The owner chose upstream's way here (Q1, 2026-11-27); the
    strip there (Sol round 2, S6) guarded against a fenced reference being read, which 5332 ended.
    Mobile drops them on paste too
    (Sol round 2, S1). A paste of parked chips alone does nothing on either
    (`pastesOnlyParkedReferences`): on mobile it leaves the selection, and the attachments a selected
    chip holds, in place (Sol round 3, S5). A drop of text onto the web composer (since 5191 upstream's
    `handleDrop` calls the paste's `insertClipboardText`) drops them too, and a drop of chips alone
    adds nothing; `ChatView.parked.browser.test.tsx` drops both beside its paste cases. A plain-text paste the native editor keeps to itself never
    reaches that code, and its chip, without a record, marks nothing. Mobile's context sheet shows a
    parked chip's words.
  - **In draft is shown, never stored:** a row says In draft while the thread's own draft, or an open
    queued message's edit, holds its chip (`parkedIdsInDraft`: a record whose reference the text still
    has; `useParkedDraft` reads both drafts, whichever the composer shows). Deleting the chip from the
    composer takes it out (the composer prunes an unreferenced record, as it does a thread's). Nothing
    about the draft reaches the server.
  - **Sent** (`syncParkedSends` in `ThreadDecisions.ts`, from the records, no model, no text matched):
    a recorded user message carrying an open item marks it Sent (resolved, `sent_message_id` that
    message, the time it was sent), queued or not, as soon as the listener reads it. Carrying means the
    message's `context` holds the item's `parked` record and its text still references the chip, as the
    provider is sent it (`parkedItemsCarried`), and the record names the message's thread
    (`payload.threadId`): item ids are per database, so a chip copied on one machine and pasted in a
    thread on another would otherwise mark that thread's item of the same number (Sol round 2, S1).
    Each sync works the state out again from every carrying message (`carriedPairs`), so nothing read
    once is skipped later: a chip edited out of a queued message and put back (two clients saving the
    same message) marks the item Sent again (Sol S2).
  - **Back to Open:** only when the message never reached the agent: its run never started
    (`neverStarted`: a queued send cancelled, a thread archived with it queued, or a run that could not
    start), or the chip was edited out of the queued message, or the agent no longer has it: an edit of
    an earlier message rewound its run (Questions and decisions, "After an edit"; the restored draft has
    no chip, since recall drops parked chips, so Add to draft puts it back). Another message carrying
    the item since its last Reopen keeps it Sent, with that message. Nothing else changes it: steers,
    declined steers, provider failures after the start and usage limits leave the message to T3, which
    delivers or retries it. A Sent item whose message the thread no longer has stays Sent: the purge
    took it with the thread's delete (a rewind keeps its messages), and a re-import's copy carries no
    chips ("A deleted import keeps its rows 30 days"). So an item whose send never reached the agent
    (queued or never started) stays Sent too if the thread was deleted and purged before a sync
    reopened it; Reopen by hand still works.
  - **Reopen** returns a Sent item to Open. In the same transaction it reads every message recorded
    so far that carries the item and sets each aside (`fork_thread_parked_set_aside`, keyed by thread,
    item and message), so none of them marks it Sent again, including one recorded just before the
    Reopen that no sync had read yet (Sol S1: a first build set aside only what syncs had seen). A
    cancel of a set-aside message changes nothing. Only a message that carries the item after the
    Reopen marks it, which includes a message recorded before it: a queued message whose chip was
    edited out before the Reopen and put back after it (a second client saving its earlier copy) will
    deliver the words, so it marks the item Sent. There is no creation boundary, because Sent means a
    message carrying the item has reached or will reach the agent, and a boundary would leave the item
    Open while that message waits to deliver it (Sol round 2, S2; the lead's ruling R1, 2026-11-20).
    Reopen is the person's override: it sets aside even a carrying message that is still queued, so
    the item stays Open while that message waits to deliver its words (Opus round 3).
  - The pass runs first in every sync (each user message and each ended run, as the listener already
    syncs), in one transaction and outside the thread's lock, since it waits on no model, and what it
    changes is published as soon as that transaction commits: the rest of the sync can wait seconds on
    the decision judge, or fail, and must not hold back a Sent (Sol round 3, S6). It reads the
    thread's set-aside rows by the table's key (a search, not a scan; Sol S6) and the thread's user
    messages whose payload names a parked record, through upstream's `(thread_id, created_at,
    message_id)` index. Ceiling: it parses every such message on each sync; a thread with thousands
    would want a watermark over the messages already read.
  - Rows from before (fork/main's Send button) are `sent` with no message: Sent under Resolved, Reopen
    works, and no pass reads them back.
  - **Official builds** (they share `~/.t3`): the record has upstream's forward-compatible unknown-kind
    shape (`{ kind, contextId, label, payload }`), so an official build decodes `parked` as an unknown
    kind, keeps it, and its projector sends the agent `JSON.stringify(payload)`, the item's whole text
    (Sol S4, Opus O5). Run twice on 2026-11-20 against `upstream/main` (59651c1761) and `fork/main`
    (a8bfd72c08), their own `composerContext.ts` and `composerContextReferences.ts` copied beside the
    tests: both decoders kept the record and their projectors delivered the full text, the second time
    with `threadId` in the payload (a 369-character item); the first draft's shape (fields at the top
    level) was sent as `unavailable` both times.
    `composerContext.test.ts` holds the shape to the slot. An official build editing a queued fork
    message keeps the record (its edit keeps every record it does not own, which is threads and
    machines), so if its user leaves the chip the item stays Sent, and if they delete it the agent
    does not get the words and the fork returns the item to Open; either way the item says what the
    agent got. A promotion to a steer keeps the same stored message (inferred from the orchestrator,
    not run). The fork alone decodes the record typed: `"payload" in record` is how upstream code
    tells an unknown record, so the fork's readers of known records (`asKnownContextRecord`, the
    provider projector, and mobile's `ComposerContextSheet.tsx`) make an exception for a `parked` one.
  - _Superseded_ (2026-11-20): MAIN-69/MAIN-70's lifecycle (the Q47 design): Add to draft pasted the
    item's text and stored an In-draft mark; a sent message holding the text claimed and started the
    item (In progress); a per-turn model judge read each finished reply and answered finished, ongoing or
    untouched, with "Sent, not done" sending it back. Eight review rounds on PR #9 kept finding timing
    cases in it: when a queued or steered message counts as delivered (steer effects, which needed the
    outbox's pruner changed), the order of sends of one millisecond, claims across cancels and declines,
    judge cursors and catch-up for items that started behind the judge, and a draft mark the composer
    had to end on send. Every case came from matching text and judging turns rather than reading what
    T3 records, so the owner dropped it (Q55, MAIN-75) for the chip above. The `EffectOutbox.ts`
    pruning change went with it (that file is upstream's again). No database ran that 007 or its 008.
- **Surface** (`ThreadParked.tsx`, its own right-panel tab), the owner's approved boards
  (`NativeParked.dc.html`, `NativeParkedEmpty.dc.html` in the dotfiles repo's
  `.local/.execution/t3-native-board/notes/tracker-design/project/`): groups Open and Resolved
  (folds), each with its count. A row is the kind's icon (`BotIcon` in the update role's foreground,
  `UserIcon` in the warning role's; a resolved row its state's icon, muted), decorative since the
  words below say the same, then the full text as markdown, then "for the agent · by you", In draft
  in `--tracker-draft` while the composer holds its chip, and the time at the right (parked, or
  resolved: Sent at its message's time). Actions show on hover, on keyboard focus and while the menu
  is open; a touch screen always shows the "…", alone, since its menu starts with Add to draft; right-click
  opens the same menu. An open item for the agent has
  an Add to draft button (gone once In draft) and "…" (Add to draft, Edit, Mark done, Move to For me,
  Copy text, Drop); one for me "…" without the draft; a resolved one (Done, Dropped, Sent) Reopen and
  Copy text. Drop is not styled destructive: Reopen undoes it. Edit is inline; Escape or Save
  returns focus to the row's "…". When an open item leaves, focus goes to the next row still open
  (else the nearest before; one another client resolved meanwhile is passed over, `rowFocusAfter`),
  else to the surface itself, never to the finished item's Reopen. When a row keeps its
  place in the list but loses the focused control (its chip goes in the draft and Add to draft goes;
  a row moves to another group and remounts: Reopen, Sent), focus goes to that row's first control,
  the "…" once In draft; only while focus fell to the page, and not once the user moved it out of
  the list. On a touch screen the "…" sits in the row's flow, beside the time, not
  over it (Sol S7; `RowActionStrip.tsx`). Rows carry whether they are In draft (`ParkedRowItem`), so a chip added or
  deleted in the composer re-runs that focus fix (a first build read it beside the rows and focus
  fell to the page).
  A row being edited stays in the group it was in, in its place (`parkedGroups`' pin), so a send
  marking it Sent meanwhile neither remounts its editor nor folds it into a collapsed Resolved; the
  panel holds the editor's text until Save succeeds. The add field sits at the bottom, in the empty
  state too (MAIN-65): "Park something for later…", a For the agent / For me choice (real radios:
  `RadioGroup`'s fork `segmented` variant with `SegmentedRadio`s, drawn as the Tracker's
  `segmented-bordered` toggles, so one is checked and arrow keys move it; For the agent by default),
  Enter parks, Shift+Enter is a new line, a Park button; an empty field and the server's refusals
  (placeholders) show under it as an alert. A park in flight clears the field only if it still holds
  what was parked. The Send button and the old cards are gone.
- The sweep (`sweepDeletedThreads.ts`) deletes parked rows and their `fork_thread_parked_set_aside`
  only for soft-deleted threads: unlike questions (and the finder's lines, 010, swept with them), they
  cannot be rebuilt. Artifacts' rows and
  watermark follow the same rule (see Artifacts). It runs when the server starts and on each
  six-hour compaction pass. Upstream purges a deleted thread's conversation right after the delete,
  not at that pass: `ThreadDeletion.ts` queues a `thread-content.purge` effect, which the effect
  worker runs (`purgeDeletedThread`); the compaction pass only catches threads that purge skipped or
  a crash interrupted. So a deleted thread's Tracker, Parked and Artifacts text outlives its
  conversation until the next pass (at most about six hours) or start (the owner's choice,
  2026-11-26, over a hook in upstream's per-thread purge). It
  does not follow the purge's exemptions (a thread a live run fork or parent still reads keeps its
  conversation): such a thread's rows go anyway, and a sync of it writes no questions back
  (`applyRows` skips a deleted thread, so a sync that waited on the judge cannot undo a sweep).
- **A deleted import keeps its rows 30 days** (MAIN-154; the owner's Q99, 2026-11-30, over keeping
  them for good, as the tables grow, and over sweeping them as any other thread's). A thread
  `AgentSessionImporter` made, id `import:<instance>:<session>`, is the only kind a re-import brings
  back under the same id. While its `deleted_at` is under 30 days old (by the server's clock), the
  sweep keeps every one of its rows: questions and their revisions, decisions, finder lines, Parked
  and set-aside items, Artifacts, pins, and both watermarks. Upstream's purge leaves `deleted_at`
  set (the title alone marks a purged thread), and the re-import's `thread.created` projects
  `deletedAt: null`, so the kept rows show again; no migration. Every other deleted thread is swept
  as before. The re-import copies the transcript back under index ids at the transcript's times, so
  a kept message watermark names a message the purge removed (no other path removes one; a rewind
  keeps its rows). `restoredWatermark` reads that as a restore, and `syncMessages` (the decision
  watermark) and `syncArtifacts` (the artifacts' message watermark) each move theirs, before reading,
  past the assistant messages after it, up to the first user message: the copy of T3's last reply,
  which the transcript stamps when the reply is written and T3 when it starts, is not read again (it
  reopened a question settled in the panel, listed its decisions twice, and linked again an artifact
  the user had unlinked), while a turn taken in the terminal after the delete, which starts with a
  user message, is read. Not while the thread is still deleted: mid-purge, the messages left are
  imported ones the restore brings back under the same ids. The artifacts' item watermark meets no
  items (the purge takes turn items, and the import makes none). A Sent parked item stays Sent
  though the purge took the message that sent it (Parked items, "Back to Open"). Tests:
  `apps/server/src/decisions/reimportedThread.test.ts` (through the real importer) and
  `ThreadDecisions.test.ts` "a watermark only a card set reads every message after it".
  Limits: a turn taken in the terminal between two T3 runs sits before the watermark in the
  transcript, so its questions are never read (the deleted thread never had it either). The skip
  takes every assistant message up to the first user message as read: a reply the thread had not
  read before its delete (deleted mid-run, or the run-end sync failed) is skipped after a re-import,
  with its questions and artifact links, and so is a continuation that does not start with a user
  message. A watermark on T3's own user message (a run that ended with no reply text, or a steer
  stamped after the reply's start) meets that message's copy first if the transcript stamps it later
  than T3 did, so nothing moves and the copy is read again, with any reply copy after it (_inferred_,
  not run): one judge call, and a question reopened by hand after that message closed it can close
  again. A continuation is read in a thread the fork read before, so its messages after
  the judge's cutoff go to the judge and the finder (model calls, the owner's Q38), where a first
  import is read by the rules alone.
- Known limit since 5479: the fork's per-thread rows (questions, Parked, Artifacts, pins) follow a
  thread only as far as below. Re-importing a deleted Claude Code or Codex session (d3b350537b) restores
  its conversation, and its rows if it was deleted under 30 days ago (above); later, the sweep has
  deleted them. Rows on a message of T3's own runs do not reattach: those messages had random ids
  (`IdAllocator.message`), and the re-import brings them back from the transcript under index ids,
  so a pin or finder line on one finds no message and stays hidden in its table (a question asked
  there still shows: the snapshot reads questions without their message). _Unverified_ (read from
  `AgentSessionImporter.ts`, not run): a transcript grown past the import cap (200 messages, the
  first user message and the last 199) shifts every index after the first message, so a pin,
  set-aside or finder line on one of those points at another message, and the Messages tab shows
  that message's text as pinned. A handoff to a linked environment
  (3f63afc1f8, `t3_thread_handoff`) carries the rows to a fork that reads them ("Tracker rows
  on a handoff", MAIN-152); to an official build or an older fork they stay on the
  departed source thread only. The source keeps its rows either way; a park on it is refused
  ("Moved threads", above).

### Artifacts

- Rows from Claude Code's `Artifact` tool calls (`dynamic_tool` turn items, driver `claudeAgent`),
  from `claude.ai/artifact/<id>` and `claude.ai/code/artifact/<uuid>` links in assistant messages,
  and from links the user adds. `apps/server/src/decisions/artifactCalls.ts` reads a call: its
  `$.status`, `$.input.action`, `url` and `type_url`, and its output as JSON or as text. Only a
  completed create or publish (no `action`, or `publish`) adds a published row; a read, list or
  quickstart names none. `/code/` links match the publish's `artifact_id`; whether those two ids
  always agree is unverified, so both are stored. Links are read (both forms, `?query` and `#hash`
  left out) by `packages/shared/src/sessionKit/artifacts.ts`, which the Link dialog shares.
- One row per artifact: first-seen kept, title and time from the latest publish. A publish wins
  over a mention or a manual link, and a `code/artifact/` row folds into the publish naming its
  uuid, keeping the user's title when the publish names none. A type, once a publish names it, stays
  when a later publish names none, and an older call naming it still types the row (migration 006's
  replay meets rows a later untyped publish already dated). A reply's link to an Artifact type itself (a core type URL, or one
  in `fork_artifact_type_names`) is not shown as an artifact, nor counted. Ceiling: a not-found read
  by `code/artifact/<uuid>` misses a row only ever created, since a create's output carries no uuid.
  Its own watermarks, the tool one advancing over every `dynamic_tool` row so threads are not
  re-parsed. Calls and reply links are read in one time order (a call first at the same time), and a
  reply still streaming holds the calls after it too, so a catch-up sync ends as incremental ones do:
  a not-found after the reply linking it marks that row either way (Astra on #8). A not-found never
  marks a row first seen at or after it: the sync that first read it found no row, so 006's replay
  leaves it unmarked too. Ceiling: a reply stuck at `streaming = 1` holds back that thread's later
  Artifact calls for good (the live DB had no such row on 2026-11-20); the upgrade is a cutoff by age.
- **With "delete old tool calls" on, an unread call is lost** (upstream's `deleteOldToolCalls`,
  since 6683; off by default). Each compaction pass then runs `pruneSteps`
  (`apps/server/src/orchestration-v2/StepRetention.ts`), right after the fork's sweep in
  `DatabaseStorage.ts`. It deletes the finished tool calls of a thread idle 30 days (2 for a
  subagent), `t3_park`, `t3_question` and `t3_message_pin` calls among them, and it takes the output
  off calls a compaction went past 2 days ago, without moving their `updated_at`: an expired
  Artifact call keeps no output at all, so no URL, title or type. `send_to_user` calls count as
  inline and stay, pins with them. Rows the fork already read are its own and stay. A call still
  unread then is gone for good, so with the setting on the ceiling above is a permanent loss. The
  fix, if it is ever turned on: leave `Artifact` calls out of `StepRetention.ts`'s `unread`.
- The sweep deletes a thread's artifact rows and watermark only once the thread is
  soft-deleted, as Parked's: they hold what the user made (links, titles), which nothing rebuilds.
  A deleted import keeps them 30 days, so a re-import in that time brings them back (Parked items,
  "A deleted import keeps its rows 30 days"); a handoff to a fork carries them ("Tracker rows on a
  handoff").
  A thread merely absent from the projection keeps them (Astra on #8: they went with it before).
  Ceiling: rows of a thread removed outright stay; no upstream path hard-deletes a projected thread.
- **Type** (MAIN-62): a create or publish output's `type.url`, else the input's `type_url`, types
  the row; a publish without either is a plain page (markdown when its `path` ends `.md`). Mentions
  and manual links stay "Type unknown" until such an output names them. The name comes from
  `fork_artifact_type_names` (global: any thread's `list scope:types` output, `artifact_types[]`,
  and any read output's `type.{url,title}`), joined when a snapshot is read, so a name learned later
  names older rows; the name seen latest wins, and the same name seen again moves its time, so an
  older thread read later does not revert it; then `CORE_ARTIFACT_TYPE_NAMES` (the 8 core types this account listed on
  2026-11-19; the same URLs on other accounts is unverified); else the panel says "Typed artifact".
  Evidence: the dotfiles repo's `.local/.execution/t3-native-board/notes/artifact-types/`. Ceiling:
  a name one thread learns reaches another thread's open panel at that panel's next snapshot.
- **Not found** (MAIN-63): a failed call whose output contains `artifact not found` and whose
  `input.url` names a listed row (by its own id or its publish's uuid) marks it not found at that
  time; a later completed read or publish of it clears that. It never adds a row, and no other
  failure counts. The exact error text is a fixture in `ThreadDecisions.test.ts`.
- **Manual links and hiding** (MAIN-63; hiding, the owner's Q565): `threadDecisions.linkArtifact`
  (a URL and an optional title; an artifact already listed, by either id, keeps its row and only
  gains a title it lacks, except a mention, which becomes the user's link with their title, dated
  now so it lists among the newest rows however old the mention, so it can be unlinked) and
  `threadDecisions.unlinkArtifact`, for rows the user linked only: a published or mentioned row
  comes from the thread itself, so it is hidden instead. `threadDecisions.setArtifactHidden`
  (`ThreadArtifactHiddenInput`, under the thread lock Unlink takes) sets or clears the row's
  `hidden_at` (fork migration 013) in one statement, keeping the first time when hidden twice, and
  refuses a manual row or one the thread does not list. The owner's picks:
  - A. A re-publish or a later mention of a hidden artifact keeps it hidden: no upsert in
    `syncArtifacts` names `hidden_at`, so every re-read, 006's replay included, keeps it; the Hidden
    group shows the publish's new title and time. _Rejected:_ unhiding a publish newer than the hide.
  - B. A manual link keeps Unlink alone, and hiding one is refused: unlinking already removes it,
    and linking it again brings it back. Unhide takes any hidden row. Linking a hidden artifact
    again clears the hide: the user named it. A link by an id two rows match (one artifact published
    under both link forms) takes the row whose own id it is. _Rejected:_ Hide beside Unlink on a
    manual row, a second near-identical action.
  - C. The handoff row carries `hiddenAt` (null by decoding default) under
    `THREAD_HANDOFF_ROWS_VERSION` 1. An older receiver strips it and shows the row, which loses
    nothing. _Rejected:_ bumping `THREAD_HANDOFF_ROWS_VERSION`, which would send a move between
    mismatched builds no rows at all: no parked items, no questions.
  - A publish that folds in a hidden mention keeps the tool row hidden: the fold's DELETE returns
    `hidden_at`, and an UPDATE of its own sets it where the row has none. Not in the upsert, which
    skips a tool row a later publish wrote, as 006's replay meets one.
  - Counts: the snapshot's `artifacts` and `artifactCount` cover rows not hidden, so the tab, its
    groups and the Tracker's tab count leave hidden rows out; `hiddenArtifacts` (its own list, also
    capped at `THREAD_ARTIFACTS_LIMIT`) and `hiddenArtifactCount` carry them, defaulting to `[]` and
    0 from an older server. A hidden Not found row counts as hidden only.
  - The sweep and a rewind need no change: both act on whole rows, and no rewind path touches
    artifact rows.
    No t3 MCP tool lists a thread's artifacts; one that ever does leaves hidden rows out.
  - Wired as `unlinkArtifact` is: `packages/contracts/src/rpc.ts`,
    `packages/contracts/src/clientRpcPermissions.ts`,
    `apps/server/src/observability/RpcInstrumentation.ts`, `apps/server/src/ws.ts`,
    and `packages/client-runtime/src/state/server.ts` (`setThreadArtifactHidden`); held by
    `packages/client-runtime/src/state/commandPermissions.fork.test.ts`.
- **Surface** (`ThreadArtifacts.tsx`, its own right-panel tab), the owner's approved boards
  (`NativeArtifacts.dc.html`, `NativeArtifactsEmpty.dc.html`, `NativeArtifactsLink.dc.html` in the
  dotfiles repo's `.local/.execution/t3-native-board/notes/tracker-design/project/`), built from T3's
  pull-request panel: groups Published here, Linked and Not found (a missing published artifact is
  under Not found); rows on `PULL_REQUEST_ROW_CLASS` and `PullRequestRowLines` with a type icon whose
  accessible name is the type, the title, then "<Type> · description" and the time at the right (the
  not-found time on a Not found row, whose title is muted, never struck through; since 6145
  `PullRequestRowLines` takes the title as a string, so the muted colour sits on the row's link). The row opens the
  artifact (`useOpenLink`); Open in browser, Copy link and "…" (Open, Open in browser, Copy link, then Unlink from
  thread on a row the user linked or Hide from thread on any other; right-click opens it too) show
  on hover and on keyboard focus (`RowActionStrip.tsx`, which Parked's rows use too). A touch screen
  always shows the "…", as the pull-request panel's rows do, and it alone: the three stood 22 px apart, so a
  finger on the middle of one hit the next. It is unfilled, beside the time, and its 44 px end where the
  time and the next row begin.
  Below the groups, a Hidden group
  whose heading is a disclosure button (`aria-expanded`, collapsed on open, absent with none
  hidden) lists hidden rows muted, their "…" offering Open, Open in browser, Copy link and Unhide; with every row
  hidden the panel still shows it, not the empty state. "Older artifacts are not shown." sits under
  the groups it belongs to, above Hidden, and Hidden has its own note past the snapshot's limit. The
  group headings' accessible names have a space before the count ("Published here 1"; before hiding
  they read "Published here1"). The panel is keyed per thread, as Parked's is, so the Hidden group's
  open state and a pending focus move stay with their thread. Once the snapshot drops an unlinked or
  hidden row, focus goes to the next row (else the nearest before, `rowFocusAfter`), else to the
  Link button; an unhidden row's goes to the next hidden row, else to that row where it now lists.
  The Link dialog's line says a link's type stays unknown until this thread publishes it: a read
  names no row's type.
  The footer counts the groups beside a ghost Link button; the empty state has an outline Link
  artifact button. `LinkArtifactDialog` is built like `LinkPullRequestDialog`: inline validation, a
  line naming the artifact the link reads as, an optional title, and focus back on the Link button
  on screen when it closes (the empty state's, or the footer's once a link fills the panel). It is
  rendered once outside both states, so an artifact arriving while it is open keeps what was typed.
  No embedding, no claude.ai API.
- An edit that rewinds the thread (Questions and decisions, "After an edit") leaves artifact rows as
  they are, hides included: a publish in a rewound run still exists on claude.ai, and the rows hold
  what the user made.

### Shared logic with session-kit

- `packages/shared/src/sessionKit/reply.ts` and `judge.ts` are **byte-for-byte copies** of
  session-kit's `hooks/reply.ts` and `hooks/judge.ts` below their headers. Never edit them here.
  Change session-kit, then copy.
- `drift.test.ts` checks both copies on every machine, the work Mac (no dotfiles checkout) included
  (the owner's Q97, MAIN-149). It looks for the source in session-kit's `hooks/` under, in order:
  `$DOTFILES_DIR` (an error when it has no such folder); the checkout `~/.config` is linked into
  (the parent of its real path, as on the Macs); `~/repos/dotfiles`.
  - **The hash rule.** Line 1 of each header ends `at dotfiles main <commit> (blob <id>)`: the
    dotfiles commit that last changed the source file, and the full 40-hex `git hash-object` of it.
    The body is every byte after the `// ---- verbatim copy below ----` line, and its git blob id
    (SHA-1 of `blob <byte length>\0` then the bytes) must equal `<id>`, which it does when the body
    is that source, byte for byte. So with no checkout a hand edit still fails.
  - **With a source**, the body must also equal it. When it does not, the source's own blob says
    which: still `<id>` means the copy was edited ("edited:"); anything else means the checkout and
    the copy differ ("stale:"), and the test cannot tell which moved. `git -C <checkout>
    merge-base --is-ancestor <commit> HEAD` succeeding means the checkout is ahead: recopy;
    otherwise it is behind: pull it. A body equal to the source under another `<id>` means the
    header is out of date: recopy to update it.
  - **To recopy**, only from a clean, up-to-date dotfiles `main`, from this repo's root:
    `sh packages/shared/src/sessionKit/recopy.sh ~/repos/dotfiles`. It rewrites line 1's commit and
    blob and everything below the marker, nothing else, and leaves a copy that would come out the
    same untouched. Before writing anything it refuses a folder that is not a git checkout's top, a
    missing or uncommitted source, and a checkout that does not contain the copy's header commit
    (behind it: a recopy would downgrade); it builds both copies aside and moves them in only when
    both are ready.
  - **Tests:** `drift.test.ts` itself, with a fixture per route (`sourceDir`), per verdict
    (`copyProblem`), and per `recopy.sh` outcome against a fixture git checkout.
  - **Conflicts:** upstream has none of these files, so a conflict in them is between fork
    branches. Never merge hunks inside a copy: take either side, recopy, and let the test judge.
- judge.ts's imports resolve to fork shims, so the copy needs no edit: `sessionKit/board-file.ts`
  re-exports `lastTurn` from reply.ts (as session-kit's board-file.ts does) and holds the fork's
  `withVerdict` (Questions and decisions, "Closing": session-kit's merge of the judge's verdict, its
  scope widened as the fork judges every message; it has no `readMessage`), and
  `packages/shared/src/types/index.d.ts` declares the board's `Question` row. If judge.ts starts
  importing more, add it to a shim, never to the copy.
- Fork-only logic beside them (`decisions.ts`, `parks.ts`) must not re-implement anything reply.ts or
  judge.ts exports (`parks.ts` re-exports reply.ts's `parkKind` and `KIND_LABEL`: the server's
  `ThreadDecisions.ts` reads stored kinds through `parkKind`, and the Parked surface uses both,
  `parkKind` in `threadDecisions.logic.ts` and `KIND_LABEL` in `ThreadParked.tsx`); `decisions.ts`'s
  `splitQuestion` maps reply.ts's `shapeOf` to the contract's strings, `readReplyDecisions` and
  `unreadLabelLines` read reply.ts's `askedQuestions` and `unreadExcerpts` after the fork's fence rule
  (`fenceFree`), `withdrawalCandidates`, `WITHDRAW_SYSTEM`, `withdrawPrompt` and `parseWithdrawn`
  are the fork's own (session-kit reads no withdrawals: "Stale questions", where the prompt sits
  beside the copy, not in it), `closingFor` and `judgedClosing` run `readReply`, `withVerdict` and `settles` over the
  server's rows (`judgeInput` maps them to session-kit's `Question`), and `sentToFinder` and
  `finderReading` apply judge.ts's `findPrompt` to the finder's `parseFound` reading. `trailingQuestions`
  (asked lines plus unread ones as asked) is for a caller without a finder; the fork has one and does not
  call it. On a recopy that changes what reply.ts or judge.ts export, the type check names each caller
  in `decisions.ts` and the shims: map the new API there (Questions and decisions says what each
  mapping keeps), never in a copy. A full core extraction (folder, subtree, package) was judged not
  worth it.

### A reply that finishes after its run ended

A run can read as ended (`waiting`) while its last message still streams. The listener also syncs
when an assistant message finishes, so those questions are not held until the next event.

### App identity

- The fork's macOS app is `Tundra` (`T3 Code (Fork)` until 2026-12; "Tundra branding"), bundle ID
  `com.t3tools.t3code.fork`, and the runtime stage label `Fork`. It installs beside the owner's
  official `T3 Code (Nightly)`, kept as a fallback. A Mac switched to "The official app" runs
  upstream's app instead, and this section is about the other Macs.
- Both share `~/.t3` and Electron's `t3code-v2` data folder on purpose: same threads, one app
  running at a time. Since 6145 a second launch hands its stage label to the running app
  (`DesktopClerk.ts`, upstream's channel switch), which accepts only Dev, Beta and Nightly: the fork
  offers to switch to a Nightly with upstream's channel switch (6145 or later) launched while it
  runs ("Switch to Tundra (Nightly)?", its base name with Nightly's label), and such a Nightly
  ignores the fork's "Fork" (read from the code, not tried). An older Nightly, such as the
  installed 5204 fallback, sends no stage label, so the fork just keeps running. `DesktopClerk.test.ts`
  expects the fork's "Fork" label.
- What the app encrypts with Electron's safeStorage (saved remote connections among it) uses the
  Keychain item `t3code Safe Storage`. Electron names it from the app name as it stands when it
  creates its main message loop: the packaged package.json's `productName`, else its `name`
  (`lib/browser/init.ts`), unless an `app.setName` runs during the synchronous load of the main
  script. The app's own `setName` ("T3 Code Fork") runs later, so today's item is
  `t3code Safe Storage` (inferred from code order and the item's name; not measured). "Tundra
  branding" says what guards each half. Each new fork build asks once
  for Keychain access to it. **Decided by the owner (2026-12-12): fork builds stay ad hoc signed, and
  the prompt stays.** A self-signed certificate was tried and does not stop it: macOS's partition
  list keys a non-Apple signature on its cdhash, which changes with every build (securityd: "ACL
  partition mismatch: client cdhash:…"). Only a team ID, from an Apple-issued certificate, would end
  the one prompt per install. Upstream's own app has one, which is the reason for "The official app".

### Background service

`t3 service install` (the background service) must work from the fork app's launcher, `~/.t3/bin/t3`,
and keep working after every fork rebuild.

- **Decision:** a service install pins a runtime at the CLI's own version and downloads it from
  pingdotgg/t3code's releases, where no `-fork.` version exists (404 on `SHA256SUMS`, 2026-11-20).
  A runtime already complete in `<T3 home>/runtime/versions/<version>/` is used instead
  (`installPinnedRuntime`, `apps/server/src/cloud/pinnedRuntime.ts`). So `scripts/fork/build.sh`
  builds that runtime beside the app, with release-desktop.yml's steps and smoke test, and
  `scripts/fork/install.sh` seeds it with `scripts/fork/seed-runtime.sh` at install, not at build:
  `~/.t3` is live data, and the build writes only `release/`. _Rejected:_ the service on upstream
  Nightly's runtime (it may refuse a database the fork migrated past); fork releases with
  `T3CODE_RELEASE_BASE_URL` pointed at them (a release pipeline for one machine; a seeded runtime is
  used before any URL is built, so that variable needs neither setting nor blocking); upstream's own
  installer (it cannot take a local archive).
- **One version per build:** T3 reuses a runtime, and judges a service current, by version alone.
  So `build.sh` adds a build number to the tag's version (`0.1.11-fork.20261118.4864.<n>`), counted
  in the git common dir and never below the UTC time, and `t3 service install` moves the service to
  each new build through upstream's own path instead of reusing the last one's runtime. The format
  passes `isExactServiceVersion`, sorts above the bare tag version, and still reads as Stable and as
  the fork's branding (checked 2026-11-20).
- **Moving a service off upstream Nightly:** semver puts `fork` below `nightly`, so `t3 service
  install` refuses `0.1.12-fork.20261124.5209.<n>` over a service on `0.1.12-nightly.20261124.5204`
  as a downgrade (the work Mac's first install, 2026-11-25: the app installed and the service stayed
  on Nightly). So the scripts judge a downgrade themselves, by the Nightly's number in both versions
  and, where both are builds of the same one, by the build number (`older_than_installed` in
  `scripts/fork/install-common.sh`), and then pass `--allow-downgrade` where semver would refuse. **No
  install goes back to an older build**, whose server may not read a database the newer one migrated
  (two builds of one Nightly can differ in the fork's own migrations): `install.sh` and `official.sh
  prepare` refuse it before anything stops, and so does a service whose version names no Nightly.
  `install.sh --older`, by hand only, goes back on purpose. A start command install.sh prints for later
  carries no flag, since the service may move before it runs: a line beside it names the version judged
  against. Tests: "goes back to no older build unless told to …"
  (`apps/server/src/cloud/forkServiceRuntime.test.ts`) and "goes back to no older build, …"
  (`scripts/fork/official.test.ts`).
- **The T3 home is `~/.t3`:** an app opened from Finder does not see a shell's `T3CODE_HOME`, so
  install.sh refuses any other value, and the backup is always of the database the app migrates.
  _Rejected:_ resolving the home from the shell as the CLI does (it backs up and seeds a home the
  app does not use). Other homes are unsupported; the upgrade path is resolving the app's own home.
- **The fork version rule:** a version is the fork's when its prerelease starts with `fork.`
  (`apps/server/src/cloud/forkLeaveGuard.ts`); build.sh, install.sh and seed-runtime.sh match it.
- **Kept from prune:** each service start prunes every runtime over an hour old that nothing names
  (`prunePinnedRuntimes`). Once the new app is in place, install.sh runs that runtime's own
  `t3 install` with its bin dir at `~/.t3/runtime/fork-bin`: upstream records the launcher it
  writes in `runtime/launchers`, which the prune keeps (install.sh checks the record: `t3 install`
  only warns when it cannot write one), and the folder shadows no `t3` on PATH. It writes nothing
  else: `forkServiceRuntime.test.ts` checks that the home then holds only `runtime/versions`,
  `runtime/fork-bin` and `runtime/launchers`. Until then a failure or interrupt puts the previous
  app back; the launcher then names the previous runtime unless `t3 install` already ran.
- **The seed** never replaces or removes a runtime: a version already there is the same build. It
  publishes by a rename that never clobbers, so of two seeds at once one fails ("something took
  that name"). A SIGKILL skips its cleanup and can leave a `~/.t3/runtime/versions/.fork-seed.*`
  folder (about 150 MB) that prune never removes; once no seed runs, delete it with `rm -rf`.
- **Leaving the fork:** a `-fork.` version reads as Stable, and upstream's v0.1.11 (2026-11-20, last
  migration 102) is newer than every 0.1.11-fork build and runs on the fork's database (the fork's
  tables have their own ledger, so `servicePreflight.ts` finds nothing it does not know). So
  `t3 update` and a client's server update would complete a switch to upstream, and the next fork
  build would meet the service's downgrade guard. A fork build refuses to pin a runtime that is not
  a fork version unless `T3CODE_LEAVE_FORK=1` is set (in the shell for `t3 update`, in `service.env`
  for the service). The guard protects only commands run by fork code: every packaged T3 Code app
  points `~/.t3/bin/t3` at its own CLI when it starts (`DesktopCliShim.ts`), and after an official
  app ran, `t3 service install` or `t3 update` is upstream's code, with no guard. So install.sh
  runs the service step through the new build's own runtime
  (`~/.t3/runtime/versions/<version>/t3`), never `~/.t3/bin/t3`.
- **Seam:** one, `ensurePinnedRuntimeInstalled` in `pinnedRuntime.ts`, chained after
  `refuseLeavingFork` beside it. On conflict keep upstream's body and chain the guard before it
  again; if upstream splits the function, the guard goes where `t3 update`, the server's self-update
  and `t3 service install` all still pass.
- **Test seam, dropped at 6614:** upstream's `selfUpdate.test.ts` "keeps preparing after the
  progress stream closes" ended while the detached update still wrote its SSH launch marker, and
  removing the temp folder then failed with `ENOTEMPTY`; the seam's extra step made that race show
  (5 of 40 runs, 2026-11-20). The fork's harness awaited the marker's rename until upstream's own
  fix (#62195, b379a1876b0, in 6614) did the same in the test, so the file is upstream's again.
- **Conflict guidance:** `apps/server/src/cloud/forkServiceRuntime.test.ts` fails when upstream
  changes what makes a runtime reusable (the sentinel, the layout, the install call in
  `bootService.ts` `install`, its version check), what `t3 install` writes and records, or what the
  prune keeps. Make the seed and install.sh produce what the new code accepts; if a service install
  now insists on a published release, stop and ask the owner. Since 6145 the install's check is
  upstream's staged `__service-preflight` (the command in `apps/server/src/cli/servicePreflight.ts`,
  run by `runStagedServicePreflight` in `apps/server/src/cloud/servicePreflight.ts`), not
  `--version`: JSON naming the runtime's own version and the launcher protocol, or `blocked` with
  a reason when the database's upstream migration history (`effect_sql_migrations` only, never
  `fork_sql_migrations`) fails `checkMigrationHistory`; the harness's stand-in runtime answers it and
  its runner runs it for real. If upstream's `status` starts
  reading launchd in a new way, extend the harness's read-only filter (its comment says why).

### The grant holder

The background service's Accessibility grant (Device Control and Data Access on macOS 27), which the
dotfiles doctor's `t3_click_access` check needs, must survive fork upgrades. "Service launcher"
already means upstream's `t3 __service-launcher` process (and `runtime/launchers` its bin shims), so
the fork's program is the grant holder, `t3-grant-holder`: the name the owner sees and grants.

- **The problem:** the grant sits on the program launchd starts, `ProgramArguments[0]`, which was
  `~/.t3/runtime/versions/<version>/t3`. Every fork build is a new version (a new path) and a new
  ad hoc signature (a new cdhash), so every install lost the grant.
- **Evidence** (the owner's probe, one launchd job per case, macOS 26.6.2, 2026-12-03; the probe and
  its results are in the dotfiles checkout's untracked
  `.local/.execution/t3-native-board/notes/signing/experiment.md` and `probe/`): a new build at the
  granted path loses the grant (`direct2` false); a granted program that is never rebuilt keeps it
  for builds it starts from another path, by `posix_spawn` (`spawn1`, `spawn2` true) and by `exec`
  (`exec2` true). _Gap:_ every case asked from the started program itself. The service acts further
  down (holder, exec'd into `t3`, which spawns the server, whose agents act); that a descendant of
  an exec'd image counts as the holder is inferred from the spawn cases, not measured.
- **Decision (the owner's Q116, "Launcher prepended"):** `scripts/fork/t3-grant-holder.c`, built
  once and never rebuilt, sits in front of the runtime:
  `[~/.t3/runtime/t3-grant-holder, ~/.t3/runtime/versions/<version>/t3, __service-launcher]`
  (the runtime's path superseded at 6253 by upstream's launcher copy, below). It
  `exec`s its arguments, so no process of its own stays: launchd's KeepAlive, ExitTimeOut and
  signals reach the runtime as before, and `t3 update`'s check that it runs inside the service (the
  parent's command line holds `__service-launcher`, `update.ts`) still holds. Under launchd the
  runtime's parent is launchd itself (a one-shot job, 2026-12-03: `ppid=1`). _Rejected:_ a
  code-signing certificate (not needed: the probe shows the holder keeps the grant); a stable
  runtime path (upstream's repoint regex then no longer matches, and pinned and rollback runtimes
  lose their per-version path); `posix_spawn` and wait (an extra parent that must forward signals
  and exit codes, for no gain the probe showed).
- **Where:** `~/.t3/runtime/t3-grant-holder`, beside `versions/`, which is all the seed writes and
  the prune removes from. The exception is `t3 uninstall`, which removes `runtime/` whole: the holder
  goes with it, and the install after that places a new one that needs a new grant.
- **When it is built:** by `scripts/fork/install.sh`, after the seed, only when no executable holder
  is there, and never over any file at that name (its comments say how). A rebuild has a new cdhash (the
  bytes differ build to build) and loses the grant, so a change to the source reaches no Mac that
  has one. A build failure only warns. Replacing it is deliberate: quit every T3 Code app, move the
  file to `~/.claude/trash`, run the install, and grant the new one. If that install stops before
  its service step, the unit still names the holder that is gone, and launchd fails to start it
  (below) until an install or `~/.t3/runtime/versions/<version>/t3 service install` rewrites it.
- **Per Mac:** `t3 service install` puts the holder first on darwin only when the file is executable
  (`bootService.ts`, `make`); a unit that disagrees reads as not current, so the next install
  rewrites it. Linux and Windows render as upstream does: a systemd `ExecStart` starting with the
  holder would read as the runtime to prune and `systemdUnsafeValue`.
- **Every path keeps it first:** `t3 service install` (install.sh's, so auto-install.sh's, and by
  hand) and `t3 update` render the plist from the plan. On an update's commit, a recovery or a
  rollback, the service moves a darwin unit with a versioned program once onto
  `runtime/launcher/t3` (`serviceLauncher.ts`, `launcherCopyServiceUnit`), rewriting only the string
  before `__service-launcher`, so the holder stays first; after that each commit rewrites the
  launcher copy's bytes, not the unit.
  install.sh restarts a service already on the build it installs only when its unit agrees with the
  holder on disk, else it runs `service install`. Upstream code renders without the holder (an
  official app's `~/.t3/bin/t3 service install`), which leaves the fork anyway ("Leaving the fork").
- **A missing runtime:** the holder exits 127 with a line naming the program, and launchd starts it
  again every ~5 s (`ThrottleInterval`), so the service log gains a line each time (since 6872,
  #25407, `~/Library/Logs/T3Code/boot-service.log` on macOS; `t3 service install` moves an older
  unit there). Accepted: a
  missing runtime fails the same way without the holder.
- **Upstream's fixed launcher (6253, cafe3870bd):** upstream's launch agent now runs a copy of the
  runtime at a fixed path, `~/.t3/runtime/launcher/t3`, which `t3 service install` and each update's
  commit rewrite with the new build's bytes (`publishServiceLauncher`, `serviceLauncher.ts`). The
  fork keeps the holder in front of it: the plan's program is
  `[~/.t3/runtime/t3-grant-holder, ~/.t3/runtime/launcher/t3, __service-launcher]`, and a versioned
  unit moves onto the launcher copy with the holder still first. By the owner's probe above, a
  rebuilt program at a granted path loses the grant (`direct2`), so the copy alone would lose it at
  each ad hoc signed fork build. The owner's answer at the 6303 upgrade (2026-12-16): "always take
  the upstream version and only adjust the minimum to reach what we had", so upstream's launcher
  copy stays and the holder is the one adjustment in front of it.
- **Seams:** `serviceProtocol.ts` (`FORK_GRANT_HOLDER_FILE`, and a fork branch above upstream's in
  `serviceUnitProgramOf`, so prune's reference is the launcher copy the holder starts, not the
  holder); `bootService.ts`
  `make` (the program list); `scripts/fork/install.sh`. On conflict keep upstream's code and put the
  holder back in front of the launcher copy in the plan's `program`.
- **Tests:** in `forkServiceRuntime.test.ts`, "runs the runtime through an executable grant holder,
  and drops a holder that is gone", "builds the grant holder only when it is missing, and never
  replaces it", "restarts a same-build service only when its unit agrees with the grant holder,
  else installs it", "execs its arguments with the environment, and says why when it cannot";
  and "leaves a systemd unit's ExecStart alone when the fork's grant holder is present"; in
  `serviceLauncher.fork.test.ts`, "moves a launch agent through the fork's grant holder onto the fixed
  launcher".
- **Owner, once per Mac:** after the first install that prints "Placed the grant holder", add
  `~/.t3/runtime/t3-grant-holder` in System Settings → Privacy & Security → Accessibility (Device
  Control and Data Access on macOS 27). The service may need `t3 service restart` before it sees the
  grant (_unverified_). The grant then holds across installs.
- _Unverified:_ that the real service, through the holder, is trusted for what doctor checks (it
  needs that install and grant); and macOS 27's Device Control and Data Access, since the probe ran
  on 26.6.2.

### Mark unread from here

The owner asked for "a mark unread from a specific message similar to the mark unread on the thread
menu item" and answered Q64 "yes, with the divider" (2026-11-21; _rejected:_ the menu item alone).

- **The action:** "Mark unread from here" with an agent message's own actions, web and desktop
  (mobile untouched, rule 5), hidden while the thread's latest run is under way, when the server
  refuses as it does the menu's, and without the right to operate the thread: unlike the menu's
  item, which upstream leaves to read-only clients, since every `dispatchCommand` (this one too)
  needs `orchestration:operate` (`apps/server/src/auth/RpcAuthorization.ts`, checked 2026-11-21).
  It takes the menu's path with the message's time:
  `thread.mark-unread` carries an optional `from`, and the server sets the watermark 1 ms before
  the earlier of `from` and the latest result's end: upstream's `latestResultCompletedAt`, the
  latest run's end unless that run was a quiet scheduled one, then the result before it (since
  6872, #65186). No new storage and no new event; an official
  server drops `from` on decode (Effect Schema's default for a struct, checked 2026-11-21; its RPC
  layer's own options _unverified_) and marks from its latest run.
- **The divider:** a "New" separator above the first unread entry of the visit, against the
  watermark as it was at open. Ordinary unread (the menu's mark, the run's end less 1 ms) shows it
  at the start of that run's reply; another watermark with no agent message after it, at the
  message being written then (updated after it, in any run), else at the latest run's first entry
  that has a row. Only an agent message a row holds counts: since 5706 upstream draws none for a
  blank reply once its run has a real one (`withoutSupersededBlankReplies`), so a trailing blank
  Codex reply is passed over. A watermark older than the loaded history shows no divider until the
  user pages back to it. T3 Code draws no such separator, so its colour is a theme's action colour
  as small text, the Tracker's `--tracker-draft` (_rejected:_ the update role's text, which is plain
  black or white in the owner's Catppuccin).
- **The jump:** on the opening whose first decision found a divider, upstream's
  `startTimelinePositionRestore` scrolls its row below the top fade, once, after upstream's own
  opening restore; not while the latest run is under way, nor after the user's own navigation.
  The restore releases upstream's follow, which is how the opening tells stick-to-bottom it opened
  at the divider: from then on the thread stays there through re-measures (rows rendering, a card
  docking, the chat resizing) until the user navigates, and then upstream's follow resumes. Without
  a divider the thread opens at the end, as upstream's. Until the list is loaded and
  positioned, a scroll to end while following is upstream's own (the composer grows as a question
  card docks), and the jump wins over it. A command while not following is the reader's, and stops
  the jump: a thread left scrolled up shows "Scroll to end" from its first frame, during the
  restore. Before any row has loaded a command moves nothing and upstream's restore undoes it, so
  the thread still opens at the divider. With find open, a restore to the last user message ends
  the jump too: find moves to its match next.
  _Rejected:_ feeding the divider into upstream's opening restore itself, which needs the rows when
  the thread changes (they often load later) and touches every reader of the remembered position.
- **A thread opened before the list had loaded** (2026-12-30): upstream's own fault, with or
  without a divider. LegendList hides its rows until its opening scroll is done, and drops that
  scroll unfinished if `initialScrollAtEnd` is off when a switched-to thread's late rows come: a
  thread left scrolled up, find open, or a citation that comes with the rows. The chat then stayed
  blank, on the next thread too, and the jump, which waits for the load, never came. The fork keeps
  `initialScrollAtEnd` on once a list shows another thread than it opened on
  (`listOpenedOn === null`); the restore, find or the citation still moves it. The rule does not stop
  at the first load: an empty thread takes the list away, and the next one has not loaded either,
  though `findListReady` still says so. On a list that has loaded, three openings differ from
  upstream's, and none loses more than there: a citation whose rows come late starts at the end and
  scrolls up to its row, not down from the top; one whose history failed stays at the end, not at the
  top; and a thread left scrolled up whose rows go and come back in a mounted list ends at the end,
  not at the top.
  _Rejected:_ keeping it on until the list has loaded, which showed the end before find's match in a
  list that mounted without rows. That would also cover one thread that loses its rows before the
  load and gets them back with find open or a citation, still blank here; the app has no such way
  (read, not tested): `ThreadTimeline` shows the remembered rows while a thread syncs.
- _Known limit_ (since 6872): a quiet scheduled run after an unread result leaves the thread unread
  in the sidebar, which reads the shell's `lastResultAt`; the timeline is not given it, so
  `firstUnreadEntryId` shows a divider only where a loaded agent message started after the
  watermark, and none for the menu's mark (that result's end less 1 ms). With the hidden Labs section's "Fold background
  updates" on, an update folded because a newer reply replaced it holds no divider either; the newer
  reply does.
- **Follow's deferred scroll to end** (2026-11-28): upstream's `scrollToEnd` in `useTimelineFollow.ts`
  scrolls a frame after it is called and settled only while follow still follows. The fork added
  the same check before that first scroll; since 6253 upstream's own `isCancelled` makes it there,
  so the fork's hunk is gone and the browser cases below hold upstream's check. Without it, a card that docked during the opening
  restore queued a scroll to end, the jump released follow in the same frame, and the late scroll
  then landed at the end, which re-armed follow; its settle and the jump's then fought for their
  frame budgets (the owner's screen: A and B alternating for about a second, then the end), or the
  end won outright once the divider's row left the rendered range. _Rejected:_ a second scroll write
  from the jump to win that fight, and holding the jump a frame for the late scroll to land first
  (the end would flash).
- **Where:** `UnreadFromHere.tsx` and `unreadFromHere.logic.ts` in `apps/web/src/components/chat/`
  (their doc comments carry the rules).
- **Seams:** `packages/contracts/src/orchestrationV2.ts` (`from` on `thread.mark-unread`),
  `apps/server/src/orchestration-v2/Orchestrator.ts` (the clamp),
  `packages/client-runtime/src/operations/commands.ts` (`MarkThreadUnreadInput.from`),
  `packages/client-runtime/src/state/threadCommands.ts` (one line: since 6614 upstream shows a mark
  unread before the server answers, and the line names the fork's `markUnreadFrom` in
  `threadUnreadFrom.ts`, which wraps upstream's `markUnread` and clamps `from` as the server does,
  so a thread reopened before the snapshot catches up shows the divider at the chosen message), the fork's own `apps/web/src/hooks/useMarkUnreadFrom.ts` (no seam: upstream keeps its
  `useMarkThreadUnread` private in `useThreadActions.ts`, so ours repeats it with `from` and returns the
  command's result, "skipped" for a read-only client; the button announces only a success. Its test runs
  both on the same thread: when it fails after an upgrade, carry upstream's change over), `packages/client-runtime/src/state/threadStatus.ts` (`hasUnseenCompletion`'s parameter
  narrowed to the run's status and end, the watermark and the shell's `source`, so the divider calls
  it and follows upstream's quiet-run rule: a scheduled run that said nothing shows no divider, as
  the sidebar shows it read),
  `apps/web/src/components/chat/TimelineAssistantRows.tsx` (the button in `AssistantMessageMeta`),
  `apps/web/src/components/chat/MessagesTimeline.tsx` (the `unreadMarker` and `latestRunQuiet` props, the
  `useUnreadDivider` call, the divider in `renderItem`, its row in `listExtraData`, the second
  `initialScrollAtEnd`), and
  `apps/web/src/components/ChatView.tsx` (the timeline's props, spread from `useForkChatView.ts`,
  which calls `useUnreadMarker`).
- **Tests:** `apps/server/src/orchestration-v2/Orchestrator.markUnreadFrom.test.ts`,
  `packages/client-runtime/src/state/threadShellUpdates.markUnreadFrom.test.ts`,
  `apps/web/src/hooks/useMarkUnreadFrom.test.ts` (a refused command toasted once, a read-only client
  sends nothing, and our hook against upstream's), and `unreadFromHere.logic.test.ts`
  and `UnreadFromHere.browser.test.tsx` in `apps/web/src/components/chat/`. The browser test's
  "the opening holds through re-measures" cases wire the timeline to upstream's `useTimelineFollow`
  as ChatView does and switch threads, then record the position on every scroll: a card docking during
  the opening restore and late rows with a card fail without the follow check. An opening runs on the
  held clock (`finishOpening`), so a slow page cannot fail a case that waits for the jump. Real waits are
  left where the browser itself scrolls or a button's own work ends: the reader's scroll to the top in
  "jumps once", the quiet viewport in `expectHeldAt` and `expectNoJump`, and the cases that open nothing (the divider's place, the action). "a thread
  switched to before the first list has loaded shows its rows" and "opens a list that mounted without
  rows at find's match" hold the blank chat's rule from both sides. ChatView's own wiring
  is held by `ChatView.fork.browser.test.tsx` "a thread with a reply since the last visit opens with a
  New divider above it".
- **Conflict guidance:** clamp `from` to whatever upstream's own mark rewinds to, in the decider and in
  `markUnread` alike. If upstream gives `thread.mark-unread` a time of its own, drop the fork's
  field and call upstream's. If upstream moves an agent message's actions, put the button with them.
  If upstream rebuilds the timeline's rows or its opening restore, keep the divider on the row that
  holds (or folds) the first unread entry and the jump after the restore; if upstream renames a
  tool group's row ids or stops giving folds their `runId`, `rowHoldingEntry` and its tests go
  first. If upstream reworks `scrollToEnd`'s deferred scroll (scrolls at once, or cancels the
  pending frame on a release), the fork's check may go; keep the re-measure cases green either way.
  If upstream or LegendList finishes a dropped opening scroll, drop the second
  `initialScrollAtEnd` once the blank-chat cases pass without it.
  If upstream ships its own unread divider, stop and ask the owner (step 4). The button's
  tooltip is upstream's `SharedTooltipTrigger`, as the timestamp's beside it ("Tooltips"): if
  upstream changes that one's, change this one's the same way.

### The daily upgrade workflow

The owner's Q73 (2026-11-23, MAIN-113): "once the fork is on 5124, build a small workflow that
checks upstream daily, asks you whether to upgrade, and runs the upgrade and both reviews, then
stops before the install".

- **What runs:** `evals/fork/upstream-upgrade.ts`, a T3 workflow (upstream's Labs feature,
  `docs/user/workflows.md`; it does nothing while Settings → Labs → Workflows is off). Its header
  says what it does each morning; its steps, questions and briefs are in the file. The install
  question and its launch (the owner's Q74, pending) are the `install` function, the run's last
  steps, easy to take out.
- **Roles** (the owner's Q77, 2026-11-24, MAIN-121): one machine, the personal Mac, is the
  `upgrader` and does all of the above. Every other machine (the work Mac) is an `installer`: when
  origin's fork/main is not the commit the installed Fork app was built from, it asks to build and
  install it, and on Build moves its clean checkout there, builds and launches the install. It
  merges, reviews and pushes only when the owner answers its upgrade offer (below), under the claim
  on origin: the checkout's claim is per machine. Each machine's first install names its role
  (`--role`, see "Installing"); later installs keep it. With none recorded, install.sh copies no
  workflow (and moves a copy from before roles to the trash) and the workflow stops rather than
  guess. The comparison is "differs", not "newer": upgrades up to 6872 rebased fork/main, so a build
  from before one is no ancestor of it. The code: `readRole`, `readForkMain` and `buildForkMain` (with
  `moveCheckout` and `buildCheckout`) in the file, the role in install.sh, the build's commit at the
  end of build.sh. _Rejected:_ the upgrader driving the installer's machine through an agent on a
  linked environment (couples the two machines' uptime); recording the commit in `release/` and
  again in the T3 home on install (two writers; the version the app carries is already the key);
  upgrading when no role is recorded (an agent's plain first install on a new machine would make a
  second upgrader).
- **When the upgrader has not upgraded** (the owner's Q543 and Q106, 2026-12-03): an installer whose
  run on an earlier day saw origin's fork/main on the same base, behind the newest Nightly
  (`upstream-upgrade/behind-since`), asks `upgrade-here` (Upgrade here / Wait) before its build
  question. An earlier day means the upgrader had that morning's run, its tries and its question
  first, with no clocks compared across machines. Upgrade here runs the upgrader's path
  (`upgradeAndInstall`), reviewed by Fable for correctness and Opus for simplicity (`REVIEWERS`: Sol
  has no credits there, Q547). Wait goes on to the build question and is asked again the next
  morning, as the upgrader asks again after Not now; a Not now there is not shared. It offers only
  what it can finish (`canUpgrade`, see "Installing"), and otherwise names the reason in its
  `can-upgrade` step and its skip. A run started by hand (version 8, "Run now" below) offers it
  the day it first sees fork/main behind, and records no sighting (the next morning's run makes it);
  the claim, can-upgrade and blocker checks still apply. An upgrade-here left unanswered can leave the run no time to ask
  the build question; the next morning asks both again. Once fork/main was upgraded from the work
  Mac, the upgrader, with no newer Nightly, offers fork/main's build as an installer does, but only
  for a fork/main on another base than its checkout's head that this clone never built
  (`upgradedElsewhere`): not one pushed from a worktree while the checkout lags on the same base (v4
  skipped that too), local work on top of it, one this clone built, or a build that failed after the
  move (the move left the checkout on it, so the upgrader does not offer it again; an installer
  does). Every upgrade first moves the checkout to origin's fork/main as it is at the answer
  (`moveToOrigin`, which fetches upstream's tags too and stops if its base moved since the morning),
  since `merge` refuses a fork/main that lacks a commit of origin's; a head that already holds it
  stays, local commits and all, below the merge upstream-sync.ts makes. A build would install
  such a head's local commits as fork/main's, so an installer skips with that reason rather than
  ask, and a build refuses commits made while it asked. A reset (`moveCheckout`) never drops a
  commit origin's fork/main never held per its reflog; without that reflog (reftable, or entries gc
  expired) it refuses any head origin's fork/main does not contain, which errs on keeping work. This
  replaced an allowance for any commit this clone built, which let a reset drop a built, unpushed
  commit once origin was rebased past it. _Rejected:_ the Nightly tag's date (tags are lightweight,
  so only the commit's date, not when it was tagged); a heartbeat ref the upgrader pushes each
  morning (a daily push of its own that can fail, and online but unanswered is the same to the
  owner); sharing a Not now as a declined claim (a push on every Not now, to save one click); the
  upgrader offering a build whenever the Fork app differs from fork/main (it would re-ask an install
  answered Not now).
- **Where the nights are on** (a day in the `nights:` line of `~/.t3/fork-night/on`; "The overnight run"),
  the upgrader's 08:00 run skips, as they upgrade and install. An installer's 08:00 run waits up to a week
  with a fork/main that a night pushed and the upgrader does not run yet. A run started by hand does
  neither.
- **The claim between machines:** after the store's `claim` and the checkout's move, `claimOrigin`
  pushes a commit naming the base, target, role and run to `CLAIM_REF` on origin, leased on what the
  morning's fetch read there (nothing: the ref must not exist). Of two machines answered within
  seconds one wins; the other stops with "the <Mac> took the upgrade from <base> first". A refused
  push whose re-read names this run is its own (a replay of a push that landed). A claim applies
  while fork/main's base is its base, or, while it is live, its target (once its upgrade pushed, its
  fix round may push again; past that the upgrade is done); any other is moot and overwritten. One a
  run here made is the store's to judge. Another machine's skips the upgrader and withholds the
  installer's offer until it is `CLAIM_LIVE_MS` (20 hours) old, after which the question says so and
  answering takes it over. Claims come after an 08:00 question, so the other machine's next 08:00
  run asks to take over one made before noon. Nothing deletes a claim: a stopped upgrade holds the
  other machine back until then. fork/main's own push, a plain one that git refuses once origin has
  moved, stays the backstop. _Rejected:_ a ref per Nightly (the Macs could claim different Nightlies
  and upgrade at once); a GitHub issue or gist (gh write access, a second system); pushing the claim atomically
  with fork/main (a ref a push leaves unchanged is not checked against its lease, so it would move
  into upstream-sync.ts's push command); taking over by age alone (a run can wait 23 hours on each
  question, so age cannot tell crashed from waiting). GitHub takes `refs/fork/*` pushes and deletes,
  and refuses a leased push on a stale create or swap ("stale info"): the owner's probe, Q107,
  2026-12-03.
- **Decisions:** a run owns the checkout only once `approve` is answered Upgrade (its title then
  starts with `Upgrading the fork`), until it ends: a run that only asks holds nothing, and every
  question times out within the day. Its `claim` step records it as the owner in the workflow store
  (`upstream-upgrade/checkout`), in a transaction, so of two runs answered Upgrade only the first
  answered goes on; between machines the claim on origin follows it (above). _Rejected:_ the
  earlier-started run wins (the review's first pick): a run started earlier and answered later would
  upgrade beside the one already upgrading. A build whose install the owner answered Not now
  (`upstream-upgrade/declined-build`) is not offered again, nor another build of its commit
  (`upstream-upgrade/declined-commit`); a newer commit's build is, and an unanswered
  question is asked again the next morning: a question before the claim ends an hour before that run
  (`ASK_BEFORE_NEXT_RUN_MS`). A step that can fail on the outside world ends the run with its reason
  instead of pausing it: `launch-install` and the local reads at once, the upstream fetch only after
  its last try (`UPSTREAM_TRIES`, `upstreamRetryAfter` apart, for a Mac asleep at 08:00; a sleeping
  run holds no install). Fetches run with a timeout and ssh in batch mode, so a hung network never
  leaves a run holding the checkout. The launch installs only the build it asked about (`release/`
  must hold that version) and nothing when the Fork app already has it; a second launch while the
  first waits is refused by `auto-install.sh`'s lock, and the run stops with that reason. With no
  newer Nightly the next morning's run offers fork/main's build when the Fork app is older (an
  install that was launched and failed).
- **The build an upgrade installs** (2026-12-06, run d3941d57; reworked 2026-12-09): `release/`'s
  newest zip, the one install.sh itself would pick (`releaseVersion`, its `ls -t`), and only when
  build.sh recorded that version for origin's fork/main as the workflow reads it after a fetch
  (`builtFrom`, from the clone's `fork-builds`). The `build-version` step checks it after the fix
  round, before the install question, and the next morning's retry (no newer Nightly) offers only
  such a build too. Only an absent or unrecorded build counts as none (a zip build.sh moves to the
  trash between the listing and its stat included): a git or read error stops the run.
  `launchInstall` checks the pick again after the answer and hands its version to
  `auto-install.sh --version`, which passes it through its launchd job to `install.sh --version`.
  The job checks that the zip is still there before it quits an app or stops the service, and
  install.sh installs exactly `release/Tundra-<v>-arm64.zip`, holding that version, or nothing. So
  a rebuild while the install waits, or an mtime tie that `ls -t` breaks another way, never installs
  another build than the one asked about; a Not now's stop names the `--version` to install by hand.
  Without a build, the run stops before asking. The stop says the checkout's HEAD must be that SHA,
  gives a `git switch -C fork/main <sha>` to get there on a clean tree (it carries uncommitted
  changes that do not conflict, which build.sh would then record as the SHA's build), then build.sh.
  It adds auto-install.sh only when no blockers are
  left; with blockers it names them instead. A Not now to the install, and a blockers question
  answered Stop or not answered, decline the build and its commit (`decline`); blockers left with no
  build decline the commit the agents pushed. Neither the next morning's retry, a rebuild of that
  commit by hand included, nor an installer's build question (`installForkMain`) offers them again,
  which would not name the blockers; a newer commit's build is offered. The retry also skips a build
  a v5 store declined alone, with no commit beside it. An installer's skip says the commit "was
  declined"; the upgrader's retry skips with "the fork is on the newest Nightly". The blockers stops
  name the build or the commit, and no install command while blockers are open. When the agents
  pushed nothing (origin's fork/main is still the SHA `move-checkout` returned at the answer), the
  run stops before any build, "the agents pushed nothing", with the blockers, and declines nothing:
  that commit is not theirs. When origin's fork/main cannot be read after the fix round, the stop
  names the blockers, and the checkout's own `origin/fork/main`, which the agents' push from the
  checkout moved, is declined with release/'s newest build recorded for it, unless it is still the
  starting SHA; otherwise the next morning's retry would offer the fix round's build without them.
  Limits: the store is this Mac's, so the other Mac can still offer that commit (as installer, or as
  upgrader once fork/main moved elsewhere); a rebuild of a declined commit is installed only by hand
  (`auto-install.sh --version`); an unreadable origin after a push made from anywhere but the
  checkout declines nothing; and who pushed is told from SHAs alone, so a commit someone else put on
  origin's fork/main during the run (the other Mac, a merged PR), which any fetch in the checkout
  picks up, is declined as the agents' (the decline lifts once fork/main moves again; no merge-base
  check). d3941d57's fix round rebuilt, and its install asked for
  the upgrade step's build, which `release/` no longer held. _Rejected:_
  - the build version the agents report (v5, which that run showed can be stale);
  - the last recorded build of the SHA whatever `release/`'s newest is (r2: install.sh would
    install the newer zip);
  - a build of the same Nightly (r1: another Mac moving fork/main makes it another commit's build);
  - `git merge --ff-only <sha>` as the recovery (a HEAD ahead of `<sha>` passes and is built as
    fork/main's).
  - one selector shared by the workflow and install.sh (r3: Node's millisecond mtimes and `ls -t`'s
    nanoseconds can disagree; the hand-off makes the order not matter).
  - offering a newer build of a declined commit (r6: a rebuild of a commit declined for its blockers
    would be offered without them).
- **A T3 project before any claim** (2026-12-06, run d3941d57): the upgrade's agents start in a T3
  project at the checkout, and d3941d57 paused there, holding both claims, on a Mac with none.
  `projectAt` checks it before the offer: the upgrader in a `project` step before `approve`, an
  installer in `canUpgrade`; with none the upgrader stops, an installer offers no upgrade, both
  naming the path. The answer can come hours later, so `project-at-answer` checks again before the
  first claim. The workflow API has no project lookup, so `projectAt` reads `projection_projects` in
  the server's state database read-only (`T3CODE_HOME` or ~/.t3; a server on `--base-dir` or a dev
  URL keeps another), on the resolved path, as ProjectStore.ts's `findActiveByWorkspaceRoot` does. A
  test fails when ProjectStore.ts stops reading those columns that way. _Rejected:_ checking after the answer (a question the run cannot
  finish); adding a lookup to the workflow API (a seam in upstream's `WorkflowAgents` and each of its
  stand-ins); the `t3` CLI (no project listing).
- **Installed as a copy:** `install.sh` copies the file into `~/.t3/workflows` once the app is in
  place (a differing copy, an edit in the Workflows page, goes to `~/.claude/trash` first), so a
  branch switched in the checkout never changes what runs. A body changed while a run is unfinished
  is a new `version` (the workflow skill's rule 3; the note at `version:` in the file).
- **Notifications** (the owner's Q75, MAIN-116; T3 raises none for a workflow question): every
  question goes through `askAnnounced` in the file, which shows one on macOS in a
  `notify-<question>` step before the `ask`; one that fails is noted on its step and the run still
  asks. macOS credits them to Script Editor, which must be allowed in System Settings →
  Notifications: osascript exits 0 even when nothing is shown.
  _Superseded_ (2026-12-09, "Workflow notifications" below, version 7): the workflow no longer
  announces; T3 does, for every workflow, so each question calls `ask` directly.
- **The install's idle check:** a workflow run holds an install only while code of it runs, never
  while it only waits; `active_runs` in `scripts/fork/auto-install.sh` says why.
- **Where it lives:** in `evals/`, so `check:changed` typechecks it (evals' own typecheck, under the
  globals `evals/workflow-authoring/fixtures/globals.d.ts` declares) and runs the test beside it
  whenever it changes. `scripts/` is a composite project, which cannot take the server files those
  globals come from. `knip.jsonc` lists it as an entry of `evals`, since only the server loads it.
- _Rejected:_ `git ls-remote` instead of the fetch (the count of commits needs the objects);
  reviewing again after the fix (one round); worktrees for the reviews (they only read, and the
  upgrade is done by then); retrying the fetch within a run (the next morning's run is the retry),
  superseded 2026-11-24: v1's only run stopped on a fetch made while the Mac slept (see
  `UPSTREAM_TRIES`).
- **Tests:** `evals/fork/upstream-upgrade.test.ts` loads the file with the server's loader and
  drives it in the real engine on a throwaway database through `evals/workflow-authoring/grade.ts`,
  with stand-in agents, a checkout whose remotes are local repositories, stand-in `auto-install.sh`
  and `build.sh`, and an ssh that fails or hangs on its first N connections (macOS only: it reads
  the app's version with PlistBuddy). The "as an installer, …" tests cover the installer and its
  upgrade offer (among them "… records no sighting for a run due at no time", "… offers nothing
  while the personal Mac's claim is live" and "… builds nothing when local commits sit on top of
  fork/main"); "skips a Nightly the work Mac claimed, …", "of two claims within seconds, one wins",
  "takes a claim on origin that names its own run as its own", "offers a stale claim for takeover,
  …", "holds a claim under 20 hours old, …", "reads no claim origin no longer has" and "stops before
  any agent when its claim cannot be pushed" put claims into the fake origin; "keeps a local commit
  on top of origin's fork/main through an Upgrade", "refuses to reset over a built, unpushed commit
  …", "upgrades from origin's fork/main as it is at the answer, …", "as the upgrader, offers to
  build fork/main upgraded on the other machine" and "… offers no build of a fork/main this clone
  holds or built" cover the move and the build offer; "installs the fix round's rebuild of fork/main,
  …" and "stops before the install question when build.sh recorded no build …" the build an upgrade
  installs, "offers fork/main's build no more once answered Not now, …", "offers no build a v5 store
  declined, …", "declines the build and its commit …", "stops when the agents pushed nothing, …",
  "stops when the agents pushed nothing and left no blockers, …", "counts a fork/main moved before
  the answer as nothing pushed", "names the blockers and declines what was pushed when fork/main
  cannot be read …", "declines only the commit when fork/main cannot be read after a fix round that
  left no build", the three "declines nothing when …" (the tracking ref unmoved, neither ref
  readable, no blockers left), "fetches with its own timeout when
  T3_FORK_FETCH_TIMEOUT_MS is empty" and the
  installer's "… is not offered again as fork/main's build" its declines; "stops before asking, and claims nothing, when no T3 project is at the checkout" and
  "as an installer, offers no upgrade it cannot finish, …" the project.
  `apps/server/src/cloud/forkServiceRuntime.test.ts`: "counts a workflow run only while code of it
  runs, …" and "passes --role through the launchd job …" (auto-install.sh), "copies the upgrade
  workflow into the T3 home …" and "records the --role it is given …" (install.sh), and "stamps
  every build …" (build.sh's `fork-builds` record).
- **Live check** (2026-11-23, of the first version): a server from the checkout on an isolated home
  with workflows on registered `upstream-upgrade@1` and its daily trigger (next due 08:00 local).
  Against a fake upstream, a run skipped with no newer Nightly; with one, it asked, and Not now
  stopped it. Its agent steps have run only under the test's stand-ins.
- **Conflict guidance:** a change to upstream's workflow API reaches the file only when it loads
  (each call refuses an option it does not take), so the test fails first; follow it. If upstream
  changes `workflow_runs`' or `workflow_steps`' statuses, kinds or columns, follow them in
  `active_runs`; if it changes `projection_projects`' `workspace_root` or `deleted_at`, or how
  `findActiveByWorkspaceRoot` matches a path, follow it in `projectAt`.

### The review rounds workflow

The owner's Q1 (2026-12-31): "Build and trial it", of a T3 workflow that runs a change's review rounds
instead of the lead thread starting and closing each review by hand.

- **What runs:** `evals/fork/review-rounds.ts`; its header holds the input and how to start it. The
  rules it applies are agent-skills' `reviewing` skill, "When the rounds stop"; a change there is a
  change here.
- **On trial:** install.sh does not copy it, so a machine has it only where someone put it in
  `~/.t3/workflows`. If the owner keeps it, install.sh copies it as it does the upgrade workflow; if
  not, the file, its test and this section go.
- **The lead's rulings (2026-12-31):** the builder's `wrong` never closes a finding, a re-review or the
  lead does; the lead is asked before each re-review (`gate`); each report, and the builder's answers
  of each round, are written whole to a folder of this machine, since a finding can quote what may
  not leave it.
- **Raising its version** strands an open run at the next server start: see the header.
- **Tests:** `evals/fork/review-rounds.test.ts` drives it in the real engine, through
  `evals/workflow-authoring/grade.ts`, with real git and stand-in agents. A builder whose own turn is still running
  is covered where the message is queued, on the real thread store: `runtimeLayer.fork.test.ts` (server),
  "queues steps behind their thread's own running turn, and collects a result". Not covered: every `quiet`, which the stand-ins never see; without it, an agent that
  ends a turn to wait is asked for its result at once.
- **One open run per lead**, while on trial: see the header. Keeping it for more needs a gate that can
  tell two runs' answers apart.

### Translation

Upstream translates the app with `gt-react` (present at 4825; the app-wide rollout and the lint rule
`t3code/no-untranslated-copy` arrived in `v0.1.11-nightly.20261118.4864`). The rule fails on bare
copy in `apps/web/src`, `apps/mobile/src` and `packages/client-runtime/src`, minus its excludes in
`vite.config.ts` (tests, `packages/client-runtime/src/rpc/**`).

- Fork copy inside upstream files uses the helper its neighbours use: `` gt`…` `` in components, `msg()`
  in tables that are resolved later (surface labels, keybinding labels, settings search), and
  `resolve(msg())` outside React (`composerParkDecision` takes upstream's optional
  `resolve` argument, as `approvalRedirectNotice` does, and `useComposerSend.ts` passes its `m`).
  Since 6253 `~/i18n/messages` exports no `m`: a resolver defaults to gt-react's `mSource`, a
  coordinator takes the `m` `AppNotifications` passes, and the English-only panels below pass
  `mSource` to `thrownErrorMessage`. `DecisionJudgeModelRow.tsx` follows upstream's
  `CleanupModelRow`.
- `ThreadDecisions.tsx`, `ThreadParked.tsx`, `ThreadArtifacts.tsx` and `ParkedContextChip.tsx` are
  English only: one file-level `oxlint-disable` for the rule at the top of each. The
  translation catalogs (`apps/web/src/i18n/translations/*.json`) are generated by upstream's tooling
  and hold no fork strings, so wrapping its ~110 strings would show the same English in every locale.
  A string the catalogs already hold (upstream uses the same words) is wrapped all the same, since it
  then translates, and every such string in `ThreadDecisions.tsx` and `ThreadParked.tsx` is wrapped,
  in the form the catalog holds it: `` gt`…` `` (or `msg()` in a table) for an ICU entry, `<T>` for a
  string held in JSX form only (Edit, Remove, Review). Found by hashing each string literal and JSX
  text with `generaltranslation`'s `hashSource` (ICU and JSX formats) against `fr.json`; a JSX text
  that is part of a longer sentence ("Add {n} to draft") is not the catalog's string and stays bare.
  A wrap is one call and is not tested; the one test is the path that resolves later, a status from
  `ThreadParked.tsx`'s `msg()` table through `useMessages` (`ThreadParked.browser.test.tsx`'s last
  case).
  Upgrade path if the fork ever needs another language: wrap them (`<T>`, `` gt`…` ``, `msg()`), drop the
  disable comment, and generate the fork's catalog entries. (2026-11-18, the 4864 rebase.)
- Since 5624 (upstream's General Translation v12, b4b58d231c) `gt` is a tagged template only and a
  message with values is `` msg`…${{ name }}…` ``, its plurals `plural()` with `part`
  (`docs/internals/14_i18n.md`). A `gt("…")` call no longer typechecks (it would return a tag, not
  text), and `msg("…{n}…", { n })` neither; the fork's calls were rewritten in each commit that wrote
  them, with their English unchanged.
- Wrapped fork copy has no catalog entries either, so `vp run i18n:check` (CI runs it, and so does
  `check:changed`) reports the web and mobile catalogs out of date over fork keys and exits 1; they
  render in English. `verify` passes a `check:changed` whose only failed step is i18n when that drift
  is the fork's alone (`checkChanged` and `catalogDriftProblem` in `scripts/fork/checks.ts`): it regenerates
  each app's `en.json`, restores the catalogs, and fails on a committed catalog the fork changed, a
  key the source lost or changed, or a new entry whose words no fork-added lines hold (wrapped JSX
  copy counts as one line since 6800). Do not run
  `vp run i18n:generate` to silence it: it writes fork keys into every upstream-generated catalog,
  which then conflicts at each upgrade.
- The GT compiler runs only in a production build. A value inside `<T>` that no `<Var>` wraps stops that
  build, and no test, lint or typecheck sees it (phone alerts broke `scripts/fork/build.sh` this way on
  2026-12-25). Before a change under `apps/web` reaches `fork/main`, run `vp build` in `apps/web`: 14 s.

### Tooltips

Upstream's ea3328c50c ("one shared tooltip serves every trigger in the app", in 5258..5332) moved
its tooltips to `SharedTooltipTrigger` (`apps/web/src/components/ui/shared-tooltip.tsx`): one Base
UI tooltip under `SharedTooltipProvider` (mounted in `apps/web/src/routes/__root.tsx`) that every
trigger points at, instead of one per trigger. The fork's own triggers do the same, as the owner's
rule asks (reuse upstream's way of doing a thing; S1 of the 5332 upgrade review, 2026-11-27): Mark
unread from here (`UnreadFromHere.tsx`, beside the timestamp upstream switched in
`AssistantMessageMeta`), Parked's chip (`ParkedContextChip.tsx`, as `EnvironmentContextChip.tsx`),
an Artifacts row's Open in browser and Copy link (`ThreadArtifacts.tsx`), a Parked row's Add to
draft (`ThreadParked.tsx`), in `ThreadDecisions.tsx` the question panel's Open Tracker and a
reply heading's Show in the chat, and a message's Pin (`ThreadPinned.tsx`). The fork's seams in
upstream files add no tooltip.

- Each keeps its text, accessible name, side (top) and delay (the shared one's `OPEN_DELAY_MS`,
  equal to Base UI's default, which none of them changed). What differs is the shared tooltip's own behaviour, the
  same on upstream's triggers: its popup takes the pointer and stays open while hovered; while
  open it is in its trigger's `aria-describedby` (a blocked Add to draft, already described by its
  hidden reason, then has both); and a trigger no longer carries Base UI's `data-popup-open`, so a
  row's hover-revealed actions (`has-[[data-popup-open]]`, still there for the "…" menu) stay shown
  by hover or focus, not by an open tooltip. So a pointer moved from a row's Open in browser or Add
  to draft onto its tooltip keeps the tooltip open while the row's actions fade, as on upstream's
  hover-revealed timestamp row.
- **Tests:** `apps/web/test/render.tsx` mounts no `SharedTooltipProvider`, and without one
  `SharedTooltipTrigger` falls back to a Base UI tooltip of its own, so a test of the app's path
  mounts it: `ParkedContextChip.browser.test.tsx`, and the `panel()` of
  `ThreadArtifacts.browser.test.tsx` and `ThreadParked.browser.test.tsx`; in
  `UnreadFromHere.browser.test.tsx` only its action case (`renderTimeline`'s second argument), since
  the other cases rerender without it. `ThreadDecisions.question-panel.browser.test.tsx` renders
  `AppRoot`, which mounts it.
- **One commit on top.** It sits after the commits that own these files rather than folded into
  each, since folding rewrites `fork/main` (the lead's choice, 2026-11-27), which an upgrade no
  longer does either.
- **Conflict guidance:** a fork trigger uses what upstream's own triggers use. If upstream renames
  `SharedTooltipTrigger` or its `label` prop, or goes back to a tooltip per trigger, follow it in
  the files above. If it stops mounting the provider at the root, the triggers fall back to Base
  UI tooltips by themselves, with no fork change.

### Pinned messages

The owner's parked note asked for a "pin messages panel"; they approved this design as described
(Q93, "yes as described", MAIN-144, 2026-11-29).

- **Pin:** a Pin / Unpin button (`PinMessageButton`) with a message's own actions, the user's and
  the agent's, web and desktop (mobile untouched, rule 5): an agent message's after Mark unread from
  here (`AssistantMessageMeta`), a user message's after Copy prompt link (`UserTimelineRow`'s
  actions, and `AutomationMessageRow`'s for a scheduled task's prompt). Focus stays on it as its
  label flips. Shown, like Mark unread from here, only to whoever may operate the thread
  (`canOperateThread`; `threadDecisions.setPinned` needs the same scope), not while the message
  streams, and not before the thread's snapshot arrives (until then whether it is pinned is
  unknown). It reads the snapshot through the Tracker's `useThreadDecisions` (one subscription per
  thread, shared by every row). A refused Pin or Unpin says so in a toast (`useSetPinned`).
- **Storage:** fork migration 009 (`009_ThreadPinnedMessages.ts`). A pin holds the message id alone;
  its first line, author and time are read from the projected message with the snapshot, so every
  device on the server sees the same pins, and a pin lasts as long as its message is in the thread's
  history: compacting the conversation's context leaves the projected messages.
  `threadDecisions.setPinned` (`ThreadPinInput`) and the snapshot's `pinned` (in chat order; `[]`
  from a server that predates it, and a client from before ignores the field) ride the channel the
  Tracker already holds. Pinning a pinned message, or unpinning one that is not, changes nothing and
  is not refused; `setPinned` says what a pin is refused for. The deleted-thread sweep drops a
  soft-deleted thread's pins, as it drops Parked's and Artifacts' rows. A deleted import keeps them
  30 days for a re-import, which shows those on messages it brings back under their ids; a pin of a
  message from T3's own run finds none (Parked items, "Known limit since 5479"). A handoff to a fork
  carries them ("Tracker rows on a handoff").
- **After an edit (rewind):** the snapshot lists no rewound message's pin (`inTranscript`'s rule,
  Questions and decisions, "After an edit"), `setPinned` refuses one, and `pruneRewound` deletes
  them (`rewoundMessages`) in the transaction and publish the rest of the prune has. `setPinned`
  takes no thread lock: its read and write are one transaction, so a pin lands before a rewind marks
  its run (and that rewind's prune removes it) or reads the rewound run and is refused.
- **The tab:** Messages (`MessagesTab` in `ThreadMessages.tsx`), after Questions and Decisions, with
  two groups, each under its name and its count: Pinned, then Yours (next item). It was called Pinned
  until the second group came (Q878, 2026-12-31), and is still `pinned` in the tab's store, in its
  `data-tracker-control` and in the use counts (`tracker-pinned`), so what those hold goes on.
- **Pinned** (`PinnedGroup` in `ThreadDecisions.tsx`): one row per pin in chat order (`PinnedRow`): who wrote it,
  its age, and its first line with text: on the server as the minimap reads a message
  (`firstLineOf`, cut to `PINNED_LINE_LIMIT`), chips as their labels, a quote of the agent as its
  quoted text, and code fence lines skipped; on the client its markdown as plain text with raw HTML
  as written (upstream's `markdownPlainText` with `escapeHtml`, #48246; its case is in
  `threadDecisions.logic.test.ts`), so `<key>` stays. The row is one button that names the line,
  author and age, with Unpin beside it. Unpin moves focus to
  the next row, else the one before, else the Messages tab (the
  Tracker's `useFocusAfter`, asked once the Unpin succeeds; the tab bar is
  `data-tracker-row="tabs"`). With no pins it says how to pin. The draft bar stays under the tab, as
  under Decisions.
- **Yours, newest first** (Q878, "Messages tab"): every message of the owner's own in the thread, as
  the server has them and not only those loaded, its text cut at two lines beside its time as the
  chat writes it (day, and the 12 or 24-hour setting), with the accent of their bubble at its edge. In a
  panel under 28rem the time stands above the text, which has the whole width: beside it, a phone kept
  a third of the row for "yesterday at 12:51 PM".
  One without text says what it holds ("2 pictures", "1 picture, 3 files").
  - _Whose it is_ the client decides, by the one rule the bubble and the rail have (`isOwnMessage`,
    "Own messages"). `threadDecisions.userMessages` (`readUserMessages` in `userMessages.ts`) sends
    the fields that rule reads, a guest's without their words, and leaves out only what that rule
    never takes, an agent's, and what the chat shows as no message of its own.
  - _What is listed_ goes by the chat's own record, the `user_message` turn item, and not by the
    message's row, which a message has from the moment it is queued: one that waits, was removed from
    the queue or failed to start has no item, and its press would lead nowhere (read by message rows, the
    list held 7 such in the owner's threads on 2027-01-01). Place and time are the item's too, so one queued at
    12:00 that started at 12:30 stands after a steer of 12:10, as in the chat. In SQL, upstream's
    `isOrchestrationV2TurnItemVisible` (rolled back, or a steer that went back to the queue) and the
    web client's own rule for an answer to a question (`foldedAnswerRunIdByMessageId`): left out where the
    chat folds it into the question's row, so in one run with it, and listed where it started a later run
    or has no question beside it. A `/compact` is left out too. One whose attachments no longer decode
    keeps its words and counts them as files.
  - _When it is read:_ as the tab opens, never with a snapshot, and again while it is open when the
    thread's shell says that the person sent something, that another run is at work, or, with none at work,
    that the thread has another number of visible items (`threadUserMessages`). The first two tell a steer
    and a queued message that starts; only the count tells a rewind, which marks its runs `rolled_back`
    and leaves the latest run the latest, also at a second one with nothing sent between. While a run
    works the count is left out: each step of an answer changes it. A subagent's shell tells of no message
    into its working run (`isSubagentTranscriptEvent`), so there the newest user item of the open thread's
    own rows stands for the first fact; elsewhere it would read twice for one message. The pins are in
    the snapshot and show at once; until the list comes its heading has no count. A read that
    fails says so, with Try again, under the pins.
  - _What it costs the server:_ no migration. SQLite takes upstream's
    `orchestration_v2_projection_turn_items_user_message_idx` (the thread's user items alone, in the
    chat's order) and sorts nothing; `userMessages.fork.test.ts` holds it to both. Measured on a made-up
    database (2027-01-01, a busy Mac; one thread of 2,100 user messages among 54,600 items): 11 to 13 ms
    at the median, as by message rows (10).
  - _What it draws:_ a `LegendList` in a `ScrollArea`, with the pins as its header, so only
    the rows in sight exist. The first frame has the pins alone (`useDeferredValue`), also where the list
    is known already: drawn with the rows, the tab opened later than it did before it had them.
  - _What it costs the page_ (2027-01-01, on a quiet Mac; `scripts/fork/measure.ts`'s build, 20 pins, the
    processor slowed four times, 12 rounds in turns with the build before the list): from the press on
    the tab to the next picture, which has the pins, 48 ms on a phone's screen before, 48 with 500 messages
    of theirs and 56 with 2,000; on a desktop 40, 40 and 48. Those are medians, told by the
    browser in steps of 8 ms: the list costs one step or none. Scrolling the list: no task over 50 ms
    (38 at most), no frame later than 33 ms, 20 rows drawn on the phone and 27 on the desktop, with 500 as
    with 2,000. That was without the `ScrollArea`, which came after: in turns with the list before it (that evening, the
    Mac still quiet, 12 rounds, 3 pins and 500 messages), scrolling takes 12 % more of the processor's time
    with it on the phone and 8 % more on the desktop (the lowest round of each; 11 and 10 at the median),
    the press one step of 8 ms more, and the messages stand 54 and 51 ms after it, against 49 and 48; no
    frame came late. Messages that start below the screen, under many pins, are drawn only as they come near.
  - _The jump_ is a pin's of yours (`usePinnedJumpStore`), counted with the pins' (`pinned-jump`).
  - _Known limits:_ what a fork or a side chat inherited stands in its parent's list, not in its own;
    a server from before this answers that it does not know the request, which shows as a failed read.
- **The jump:** an agent message goes through the Tracker's Show in the chat (`useShowReply`, T3's
  citation reveal), quoting the start of its first line as the chat renders it (`replyQuote`, raw
  HTML parsed, so not the row's text when that holds a tag), so the reveal pages history
  back to it, opens a fold that holds it and highlights the line. That reveal takes only agent
  messages (`resolveCitationPhase` fails a user message: "The citation does not refer to an
  assistant response"), so a pin of yours, or an agent message with no text to quote, goes through
  `usePinnedJump`, which the open thread's `MessagesTimeline` runs (the Tracker starts it through
  `pinnedJumpStore.ts`): as Find's paging (`useThreadFindNavigation`) does, it asks
  `historyControls.onLoadEarlier(messageId)` once per loaded page and waits for that page until the
  message is loaded, then opens the turn or superseded-attempt fold holding it (`openFoldHolding`,
  as a citation does) and goes to its row (or to the fold, `rowHoldingEntry`, when none opens),
  where the minimap's scroll puts one (`scrollToRowIndex`, which the minimap's `onSelect` calls too),
  and once history has run out it says the message is not in the chat. Since 5580 a jump loads the page
  around its target (`detach`), which can leave a gap with `hasMoreHistory` false, so the jump follows
  `useThreadFindNavigation`'s gap handling: a message is still unloaded while `historyControls.gaps`
  holds one, and a failed page is not asked again: the jump ends with its error, once that page
  has begun loading (an error from before it is not read as its). _Known limit:_ an agent's
  first line that occurs twice in its reply still scrolls there but shows T3's "The quoted text has
  changed", as Show in the chat does.
- **No scroll on the way** (picked for speed, 2026-12-30): both jumps go to the message
  with `animated: false`. The one through `usePinnedJump` (a pin of yours, a sent pin, a message
  link, a send row's link) passes `atOnce` to `scrollToRowIndex`, whose minimap keeps its scroll. The
  citation reveal (a reply's pin, Show in the chat, a quote) has its own, one line in
  `AssistantCitationSource.tsx`. Read-aloud's return to a reply, upstream's, keeps its scroll too. The
  mark on the message stays. The animation took about a second. On
  a processor slowed four times it reached a message not loaded yet once in 7 tries: the list's
  height fell from 269,000 to 104,000 px as the page's rows were measured, and the jump ended
  61,000 px away with the mark off screen.
- **Agents pin (2026-12-11, Q682–Q686, LEAD-183):** two routes, both built (Q682). `send_to_user`
  takes `pin: true`: the Tracker's artifact walk (`syncArtifacts`, which reads each finished item
  once past its watermark) inserts an agent pin of kind `sent` for each finished send_to_user item
  whose stored input has `pin = 1`, so an Unpin sticks and the next walk adds nothing. The call's
  input is on the turn item for Claude (`claudeNativeToolInputValue`) and Codex (`item.arguments`),
  as upstream's ClaudeAdapter test (ClaudeAdapterV2 before 6253) "keeps late MCP display metadata with %j" asserts on every update; OpenCode's Code Mode
  `execute` holds a script, so `pin` cannot be read there. The pin appears at the next sync: the
  next finished reply or the run's end. `t3_message_pin { threadId, itemId, environmentId? }` pins
  a user message, a reply or a finished send_to_user item of any thread, own included, by a
  `t3_thread_read` item id (send_to_user items are in `view: "activity"`), refuses a tool item, an
  unknown item, another thread's item or a rewound one (`ThreadDecisions.agentPin`), and returns a
  message link. An item a side chat or fork inherited is refused naming the thread that holds it
  ("Item X is in thread P; pin it there"), and the tool's description tells agents to pass the
  `sourceThreadId` `t3_thread_read` lists as `threadId`. A delegated task id resolves to its thread
  (`readableDelegatedTaskId`), as `t3_thread_read` takes one. It is declared `McpToolAccess.writes` with linked callers allowed, plus
  `assertSameLink` in the handler (Q684): a client approved read-only is refused
  (`refuseReadOnlyClient`), a fenced link pins only threads it started, and a thread agent in a
  read-only sandbox or plan mode may pin, so no `assertTargetWithinLimits` applies (LEAD-183;
  `Tool.Readonly`, and `t3_message_pin` is in `CLAUDE_READ_ONLY_T3_MCP_ALLOWED_TOOLS`). A linked
  Mac is reached through `environmentId`, which every tool with `OrchestratorMcpEnvironmentTarget`
  forwards. Agents only pin: no unpin tool and no cap (Q685). Fork migration 015 adds `pinned_by`
  (`user`|`agent`) and `kind` (`message`|`sent`); a `sent` pin's `message_id` holds the turn item
  id. The snapshot reads sent pins from `orchestration_v2_projection_turn_items` (the first line of
  the output's `sentMessage`, only while its run is in the transcript), and `pruneRewound` drops
  rewound ones. `ThreadPinnedMessage` gains `pinnedBy` and `kind`, `ThreadPinInput` gains `kind`,
  each with a decoding default; the RPC `setPinned` still records `user`. In the timeline a sent
  message (`SentMessageTimelineRow`) has a Pin button of kind `sent`; the Messages tab marks an
  agent's pin "Pinned by the agent" (Q686) and jumps to a sent pin through `usePinnedJump` (it has
  no message id for the citation reveal). A handoff's pin rows carry `pinnedBy` (a decoding
  default of `user` reads an older fork's), so an agent's pin arrives as the agent's. _Known limit:_
  a sent pin stays behind, counted in the "rows on messages that do not travel" log: the move
  carries chat messages only (`ThreadHandoff.ts` `conversation`; `importedHistory.ts` writes no tool
  items), so there is no send_to_user item there to pin. _Known limit:_ an Unpin of a `pin: true`
  send is undone if its finished item's `updated_at` moves later: the walk reads it again past its
  watermark and pins it again. _Known limit:_ the pin table's key is `(thread_id, message_id)`,
  without `kind`, so a chat message and a send_to_user item that share one id collide: the second
  pin is a silent no-op (`ON CONFLICT DO NOTHING`) and an Unpin (`setPinned`'s DELETE) removes
  whichever is there. Message ids and turn item ids are generated apart, so no collision is known.
  _Seams in upstream files:_ `apps/server/src/mcp/toolkits/message/tools.ts` (`send_to_user`'s
  `pin`), `apps/server/src/mcp/toolkits/thread/tools.ts` and
  `apps/server/src/mcp/toolkits/thread/handlers.ts` (one spread each: `t3_message_pin` is in the fork's
  `forkTools.ts` and `forkHandlers.ts` beside them),
  `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` (the read-only allow-list entry),
  `packages/shared/src/t3McpToolPresentation.ts`, `packages/shared/src/t3McpToolPresentationCopy.ts`
  and `packages/client-runtime/src/t3ToolSummary.ts` (its work row); tested in
  `apps/server/src/mcp/toolkits/core.fork.test.ts` (the allow-list entry has no test).
  _Rejected:_ an unpin tool or a cap (Q685); `writesThreads`, whose mode limit would refuse a
  plan-mode agent (LEAD-183); a new access level (the `writes` declaration already says it).
- _Rejected:_ no pinning; a separate side panel (a right-panel surface of its own, as Parked and
  Artifacts are); a channel of its own (the snapshot already reaches every client); extending
  upstream's citation reveal to user messages (it reveals and highlights a quote in an agent's
  markdown and refuses a user message on purpose); hiding rewound pins at read time alone (a rewind
  that changed only pins would publish nothing, so open clients would keep them); a permission atom
  on Pin (`canOperateThread` and the Tracker's `canOperate` already say the same).
- **Where:** `apps/web/src/components/chat/ThreadPinned.tsx` (the button, the jump),
  `apps/web/src/components/chat/pinnedJumpStore.ts`, the tab in
  `apps/web/src/components/chat/ThreadMessages.tsx`, `apps/web/src/state/threadUserMessages.ts` and
  `apps/server/src/decisions/userMessages.ts`, the pins' group in
  `apps/web/src/components/chat/ThreadDecisions.tsx` and
  `apps/web/src/components/chat/decisionsPanelTabStore.ts`; `setPinned`, the snapshot's `pinned`
  and `pruneRewound` in `apps/server/src/decisions/ThreadDecisions.ts`,
  `apps/server/src/decisions/sweepDeletedThreads.ts`,
  `apps/server/src/persistence/ForkMigrations.ts` with
  `apps/server/src/persistence/ForkMigrations/009_ThreadPinnedMessages.ts`, and
  `packages/contracts/src/threadDecisions.ts`.
- **Seams in upstream files:** the two RPC methods beside the fork's others in
  `packages/contracts/src/rpc.ts`, `packages/contracts/src/clientRpcPermissions.ts` (`setPinned`),
  `apps/server/src/auth/RpcAuthorization.ts` (the list's, which needs to read only),
  `apps/server/src/observability/RpcInstrumentation.ts`, `apps/server/src/ws.ts`,
  `packages/client-runtime/src/state/server.ts` (`setThreadMessagePinned`; its permission is held by
  `packages/client-runtime/src/state/commandPermissions.fork.test.ts`);
  `apps/web/src/components/chat/TimelineAssistantRows.tsx` (the button after Mark unread's),
  `apps/web/src/components/chat/TimelineUserMessageRow.tsx` (two places, after Copy prompt link),
  `apps/web/src/components/chat/AssistantCitationSource.tsx` (the reveal's scroll, at once)
  and `apps/web/src/components/chat/MessagesTimeline.tsx` (`scrollToRowIndex`, taken out of the
  minimap's `onSelect`, and the `usePinnedJump` call before `useThreadFindNavigation`). Tests that
  build a snapshot carry `pinned: []`.
- **Tests:** `apps/server/src/decisions/ThreadDecisions.test.ts` "pins and unpins a thread's
  messages, …", "reads a pin's first line as the minimap reads a message, …", "refuses to pin a
  message of another thread, …", "drops a rewound message's pin at the next sync, …" and the sweep
  cases ("a re-imported thread shows the rows its delete kept, …" among them); `apps/server/src/persistence/ForkMigrations.test.ts` "009 adds the pins table …";
  `apps/web/src/components/chat/ThreadPinned.browser.test.tsx` (the tab's rows and names, both jumps
  and the history paging, Unpin's focus and its failure, and Pin and Unpin in the timeline);
  `ChatView.fork.browser.test.tsx` "on a phone a tap on … pinned shows it from a maximized panel" and
  "a tap on … pinned that is not loaded yet fetches it and shows it" (both: no scroll on the way);
  `MessagesTimeline.fork.browser.test.tsx` "scrolls to a turn picked in the minimap, …". Agent pins: `ThreadDecisions.test.ts` "pins a send_to_user message
  whose call asked to, as the agent's, once: …" and "pins by a t3_thread_read item a user message,
  a reply and a send_to_user message, and refuses the rest", "refuses a side chat's inherited item,
  naming the parent thread that holds it", "pins no send_to_user message whose run was rewound before
  the first walk", "(fork) an agent's pin moves as the agent's; …", "(fork) a sent pin whose item id
  is also a moving message's id stays behind"; `apps/server/src/mcp/toolkits/core.fork.test.ts`
  "t3_message_pin pins in any thread, …"; `ForkMigrations.test.ts` "015 reads every pin at 014 as
  the person's …"; `packages/contracts/src/threadDecisions.test.ts`; `ThreadPinned.browser.test.tsx`
  "pins a sent message as a sent pin, …" and "marks an agent's pin, and jumps to a sent pin …".
  The person's own: `userMessages.fork.test.ts` (which messages, their place and time, their counts and
  the index), `RpcAuthorization.fork.test.ts` (who may ask), `ThreadDecisions.test.ts` "gives a thread's own
  messages to who asks for them", `ThreadMessages.fork.browser.test.tsx` (the tab in the whole app, 2,000 messages among the
  cases) and `ChatView.fork.browser.test.tsx` "a tap on one of yours that is not loaded yet fetches
  it and shows it".
- **Conflict guidance:** if upstream moves a message's actions, put Pin with them. If upstream ships
  its own pinning or bookmarks, stop and ask the owner (step 4). If upstream's citation reveal starts
  taking user messages, send every pin through it and drop `usePinnedJump`. If upstream reworks the
  minimap's scroll, keep `scrollToRowIndex` the minimap's scroll, at once for a jump. If upstream
  reworks the citation reveal's scroll, keep it unanimated. `usePinnedJump`'s paging copies
  Find's (`useThreadFindNavigation`'s page requests): if upstream changes that loop's cursor or stop
  conditions, change the copy to match. `firstLineOf` follows `resolveTimelineMinimapPreview`'s
  steps before markdown: if upstream adds one, add it there. If upstream changes how a rewind
  marks what it removes, `pruneRewound` follows `inTranscript`. If it changes which user items the
  chat shows (`isOrchestrationV2TurnItemVisible`, `foldedAnswerRunIdByMessageId`), `userMessageRows` follows.

### Message links

Asked with agent pins (scope.md, plan-v2.md, 2026-12-11; LEAD-190): a link that opens a thread
scrolled to one message, here or on a linked Mac.

- **Format:** `t3-thread://v2/<env>/<thread>?message=<id>`, and the hosted
  `https://app.t3.codes/threads/<env>/<thread>?message=<id>`. `<id>` is a message id or a sent
  message's turn item id. `ThreadLink.messageId` carries it through `parseThreadLinkHref`,
  `formatThreadLink`, `hostedThreadLink` and `relabelThreadLinks`; a link without one parses as
  before. `t3_message_pin` returns it as `messageLink` and the plain thread link as `link`
  (`threadLinkFor`'s `messageId`; LEAD-194); the fork tools section tells agents to write the
  message link only to point at one message. _Known limit:_ a bare v2 link with `?message=`, typed
  into text without `[title](…)`, stays text, though 7032 (#68792) makes one without it a link; the
  hosted form works bare. _Known limit:_ an older client (an un-upgraded desktop,
  or the App Store mobile app, which uses upstream's parser) reads a v2 link's `<thread>?message=x`
  as the thread id. No thread has that id, so it shows an unresolved chip and never opens a wrong
  thread (plan-v2's "old parsers ignore the query" holds only for the hosted form, which an old
  client refuses outright). A fork-built mobile app uses the shared parser and reads them. The
  owner kept `?message=` over a `t3-message://` scheme (Q697). A v2 link's `<id>` is escaped as a
  hosted segment (`hostedSegment`), so a `)` cannot end a `[title](href)` early, and a tail holding
  `&`, `#` or a second `?` is refused (`splitMessage`), as the hosted form refuses it, and so is an
  empty, blank or undecodable id.
- **Open:** a chip on this machine links to `/$environmentId/$threadId?message=<id>`. That route's
  `validateSearch` reads `message` (`validateMessageSearch`; TanStack parses a search value as JSON,
  so an id like `123` arrives as a number and is read back as text), and its `beforeLoad` (not on
  preload) starts the jump in `pinnedJumpStore` under the thread's key (`startMessageJump`) and
  redirects without the param, so a reload or Back does not jump again. The hosted route passes its
  search on, so a hosted link lands the same way, and an MCP app's `openLink` passes it too
  (`messageLinkSearch`). A side chat starts the jump under its own key before it opens beside its
  parent, and so does a popped-out thread (`startPoppedOutMessageJump`; its window's router runs no
  route, so the click goes without `?message=`: `ThreadContextChip.tsx` and `messageLinkSearch`;
  a send row's link starts it itself, `openThreadAt.ts`). A modifier or
  middle click on a chip opens a new tab or window and starts no jump here (a middle click raises
  `auxclick`, but WebKit may still send `click` with button 1). A jump still pending
  when every timeline of its thread closes (the person went elsewhere first) ends
  (`openJumpTimeline`), so coming back later does not jump. _Known limit:_ a remount keeps the jump
  only within one task (StrictMode, a re-keyed list): a timeline that closes and opens again a task
  or more later ends a jump still pending, and the link must be opened again. A thread
  read through a link (`openLinkedThreadRead`, from a chip or the C links below) starts it under
  `linkedThreadTimelineKey`, the key `LinkedThreadPane` gives its read-only timeline, in the panel
  or on its own page alike; that timeline pages history with `view.loadEarlier`, so the jump runs
  there as in a thread of this machine. Upstream's citation reveal still refuses a user message.
- **Landing:** `usePinnedJump` waits for `ready` (the list loaded, its position restored, the thread
  synced), since a link opens a thread not yet loaded, whose empty timeline must not read as "not in
  the chat". It scrolls to the row (`rowHoldingEntry` matches a message id and a sent item id
  alike), then `land`s it: the row (`useJumpLanding` in `TimelineRowContent`) takes
  `tabIndex=-1` and focus without scrolling, and `data-jump-landed="highlight"` pulses its outline
  for `LANDED_HIGHLIGHT_MS` (`index.css`; with reduced motion the outline holds still), drawn inside
  the row: its wrappers paint nothing past its box (`contain: content`). The pulse starts once the
  scroll has ended (`land`'s `arrived`). A new jump clears the last landing. A message the thread does
  not hold says "This message is not in the chat", after the jump has paged through the whole thread's
  history to look for it.
- **Sender and recipient (C), on upstream's links since 6683** (the owner's pick at the 6683
  upgrade, 2026-12-23: take upstream's and add only what the fork had beyond it). Upstream's
  2f1300481ed (#62957) names a folded message's sender as a link to its thread
  (`FoldedMessageHeader`'s `onOpenLabel`) and every thread a tool call acted on as a link by name in
  its work row (`ThreadNameLink`, from `threadActionReference`); both call `onOpenThread`, whose
  opener (`useThreadLifecycle.tsx`) reads a thread on a linked machine this client does not reach
  through its link (`readLinkedThreadOpen`), which the fork's own sender link used to do. The fork
  adds one thing: a `t3_thread_send` row's link opens the thread at the message the send left
  there. `withSentMessageJump` in `openThreadAt.ts` gives such a row a context whose `onOpenThread`
  calls upstream's and beside it starts the jump (`startJumpWhereOpened`; the message is
  `threadSendMessageId`'s, from `packages/client-runtime/src/work-log/itemDetail.ts`), so upstream's
  row is as it was. The jump starts under the key of the timeline that opens:
  `linkedThreadTimelineKey` when upstream's `readLinkedThreadOpen`, which the opener itself asks,
  answers "linked", the thread's own (`scopedThreadKey`) when it answers "direct", and no jump when
  it answers "unavailable" (since 6800, #65021: a machine this client never paired with, whose link
  is gone; nothing opens to land in, and a waiting jump would land once it is paired). So the fork
  decides no route of its own; a hook that did (6683's first build) could start the jump under one
  key while upstream opened the other, and the thread opened without landing.
  _Superseded:_ the fork's `FoldedSenderHeader`, `useOpenSender` and `ThreadSendLink` (6683).
  _Known limit:_ upstream's links are buttons, so a modifier click opens no new tab.
- _Not chosen_ (implementation choices, not the owner's): a hash instead of a query (citations
  already ride the hash, `assistantCitationFromLocation`); ChatView reading the search param (the
  route drops it once, so no later render can jump again).
- **Where:** `apps/web/src/messageLinkRoute.ts` (the route's search, `messageLinkSearch`),
  `apps/web/src/components/chat/pinnedJumpStore.ts` (`openJumpTimeline` too),
  `apps/web/src/components/chat/ThreadPinned.tsx` (`usePinnedJump`'s `ready`, `useJumpLanding`,
  `foldsHolding`), `apps/web/src/components/chat/openThreadAt.ts` (`withSentMessageJump`).
- **Seams in upstream files:** `packages/shared/src/threadLinks.ts` (`splitMessage`, the
  `messageId` in each form), `packages/shared/src/threadLinksCopy.ts`,
  `apps/server/src/mcp/McpInvocationContext.ts` (`threadLinkFor`'s `messageId`),
  `apps/web/src/routes/_chat.$environmentId.$threadId.tsx` (its `validateSearch` and `beforeLoad`,
  calling `messageLinkRoute.ts`), `apps/web/src/linkedThreadSurface.ts`
  (`linkedThreadTimelineKey`), `apps/web/src/lib/sideChatPane.ts` (`openLinkedThreadRead`'s
  `messageId`), `apps/web/src/index.css` (the landing outline),
  `apps/web/src/components/chat/MarkdownThreadLink.tsx` and
  `apps/web/src/components/ThreadContextChip.tsx` (the `messageId`; a side chat's click passes
  `messageLinkSearch`),
  `apps/web/src/components/chat/McpAppFrame.tsx` (`openLink`'s `messageLinkSearch`),
  `apps/web/src/components/chat/LinkedThreadPane.tsx` (its key),
  `apps/web/src/components/chat/MessagesTimeline.tsx` (`ready`, `useJumpLanding`,
  `scrollToRowIndex`, which returns the scroll's promise, and
  `openFoldHolding`, which reads `foldsHolding`; it gives `timelineTurnFoldRunIdsByEntryId` every
  display option upstream's own two calls there give it, `foldBackgroundUpdates` since 6872: the
  options are optional, so the fork types its own as `Required`, and a new one fails the typecheck
  until the jump passes it),
  `apps/web/src/components/chat/TimelineWorkEntryRow.tsx` (the row's context goes through
  `withSentMessageJump`),
  `packages/client-runtime/src/work-log/itemDetail.ts` (`threadSendMessageId`); their tests
  `packages/shared/src/threadLinks.fork.test.ts`,
  `packages/client-runtime/src/work-log/itemDetail.fork.test.ts`,
  `apps/web/src/components/chat/MarkdownThreadLink.fork.browser.test.tsx`,
  `apps/web/src/components/chat/McpAppFrame.fork.browser.test.tsx` and
  `apps/web/src/components/chat/MessagesTimeline.fork.browser.test.tsx`.
- **Tests:** `packages/shared/src/threadLinks.fork.test.ts` "carries a message id in a v2 and a hosted
  link, …", "refuses a v2 message tail holding another query, …" and "escapes a v2 message id as a
  hosted segment, …"; `apps/web/src/messageLinkRoute.test.ts`; `packages/client-runtime/src/work-log/itemDetail.fork.test.ts` "threadSendMessageId";
  the scenario `scripts/scenarios/message-link-opens-thread-at-message.e2e.ts` (the real app and
  server, a local ACP agent: a link in one thread opens another at a user message, a reply, a reply
  folded inside a "Worked" group (its fold opens) and a sent message, lands, highlights and focuses
  it and drops the search param; a missing message says so; a link to a linked machine's thread
  lands in its read-only pane, which fails if the pane's key is not `linkedThreadTimelineKey`; run
  it with `cd scripts && e2e run --target web message-link-opens-thread-at-message`).
  It replaced a browser test that mocked the connection driver, which
  `t3code/no-mock-soup-in-tests` refuses in a new test since 6068;
  `ThreadPinned.browser.test.tsx` "waits for the timeline to be ready …", "lands a message link's
  jump on …", "opens the fold holding a jump's message and lands on its row, …" and "lands a jump
  in a linked machine's read-only timeline, …" and "ends a pending jump when its thread's timeline
  closes, …";
  `pinnedJumpStore.test.ts` "outlines a landing once its scroll has ended, …";
  `MarkdownThreadLink.fork.browser.test.tsx` "opens a message link at its message, …" and "opens a
  message link to a side chat in its parent's tab, …"; `McpAppFrame.fork.browser.test.tsx` "opens a
  same-environment message link in T3 at that message" (in a fork file beside upstream's);
  `MessagesTimeline.fork.browser.test.tsx` "opens the thread a send reached at the message it left, …"
  (here, and on a linked machine this client does not know, whose link names have not loaded; the
  second fails when the jump starts under the thread's own key) and "starts no jump for a sent
  thread whose machine nothing links to any more". The sender link is upstream's, held by
  `MessagesTimeline.browser.test.tsx` "folds a message from another agent into a one-line preview".
- **Conflict guidance:** if upstream gives the thread route a `validateSearch` of its own, merge
  `message` into it and keep the `beforeLoad` redirect. If upstream changes `threadLinks.ts`'s v2
  or hosted grammar, keep `?message=` parsing after the thread id and the old form parsing. If
  `LinkedThreadPane` changes its timeline key, change `linkedThreadTimelineKey` with it. If
  upstream's `ThreadNameLink` or the work row's `threadLink` changes how it opens a thread, give a
  send's link its message the new way. If upstream's opener starts opening a thread at a message
  itself, drop `withSentMessageJump` for it. If the opener stops asking `readLinkedThreadOpen`, ask
  what it asks.

### T3 Code (Fork) tools

LEAD-189 (2026-12-11): agents learn the fork's own tools from one section of the orchestration
instructions, rather than from each tool's description alone.

- **What:** `T3_CODE_FORK_TOOLS_SECTION` in
  `packages/provider-core/src/server/orchestrationInstructions.ts`, appended as the last entry of
  `t3CodeOrchestrationSections()`, so Claude's appended system prompt
  (`T3_CODE_ORCHESTRATION_INSTRUCTIONS`) and Codex's developer instructions (one
  `t3_code_orchestration_NN` entry each) carry it whole. One line per tool: pins (`pin: true`;
  find with `t3_thread_read`, then `t3_message_pin`), `t3_question` `ask` (in a main thread), and
  message links. Its body lives in the fork's own
  `packages/provider-core/src/server/forkToolsSection.ts`, which
  `packages/provider-core/src/server/orchestrationInstructions.ts` imports and re-exports. Its test
  holds it under 1,000 bytes (655 today). With `t3_message_pin` and `send_to_user`'s `pin` it raised
  the agent context budget (then all in `agentContextBudget.json`): `claudeSystemAppendBytes` 6272 to 6929,
  `codexAdditionalContextBytes` 7862 to 8517, `mcpToolListJsonBytes` 66878 to 67673. No eval was run
  for it (evals call paid models); `evals/mcp-tool-use` has no pin case yet.
- _Not chosen_ (implementation choices): lines inside upstream's sections (a merge would
  conflict on each).
- **Tests:** `packages/provider-core/src/server/orchestrationInstructions.fork.test.ts` "names each fork
  tool in one section under 1,000 bytes, …",
  `apps/server/src/provider/CodexDeveloperInstructions.fork.test.ts` "carries the fork tools section as
  one whole entry", and
  `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.fork.test.ts` "carries the fork tools
  section in a T3 session's system prompt".
- **Conflict guidance:** keep the section the last entry. A new fork tool agents should know adds
  one line here; if it would pass 1,000 bytes, ask the owner what to cut.

### Tracker rows on a handoff

The owner vetoed refusing parks on a moved thread and asked for the rows to move with it instead
(MAIN-152, 2026-11-30); a park after the move is now refused (the owner's Q101, Parked items,
"Moved threads"). Moving a thread to a linked environment (`t3_thread_handoff`) sends its
conversation through that environment's `t3_thread_import`; the fork's rows for the thread now ride
on that call, and the thread the import creates there starts with them: questions (with revisions,
finder lines and Decided without asking), Parked items, Artifacts and pins.

- **Only to a fork that reads them:** an official build's `/mcp` refuses a call naming an argument
  its schema lacks (`advertisedArgumentsOnly` in `McpHttpServer.ts`), and the move fails on it. So
  every fork advertises `forkThreadRows: THREAD_HANDOFF_ROWS_VERSION` among its environment
  capabilities (`ServerEnvironment.ts`), and the fork's `withTrackerRows.ts` resolves the link (one more
  probe per move) and adds `forkThreadRows` to the import only when the peer names that exact
  version. An official peer, or a fork from before this change, gets exactly upstream's call, and the
  rows stay on the source. The capability is an Int, not a literal, so a newer version never fails an
  older fork's decode of the whole descriptor. Any change to `ThreadHandoffRows` that an older
  receiver cannot decode (a new required field, a narrower type) bumps the version: nested extra keys
  are stripped, a missing one fails the move.
- **Message ids:** imported history has no ids of its own; message `i` of the call becomes
  `<newThreadId>:<i, six digits>` (`importedMessageEvents`). `conversation()` now returns each sent
  message's id beside it, and the sender (`readHandoffRows`) writes every message reference as its
  index in that list; the receiver (`writeHandoffRows`) turns an index back into the new id. A
  message that did not travel (past `conversation()`'s caps, or a kind it skips) is
  `{ untravelled: n }`, one number per such message, and becomes `<newThreadId>:untravelled:<n>`
  there: it names no message, and the rows one message anchored stay one group, which the Tracker
  offers no Show in the chat for and heads "Reply from before the move", not "Latest reply" or
  "Earlier reply" (`isUntravelledMessageId`). A string reference is never a message:
  an `ask` or `decided` call's id, kept as is, which the receiver takes only in `newCallId`'s shape
  (`ask-<uuid>`).
- **What each table becomes there** (`apps/server/src/decisions/handoffRows.ts`):
  - `fork_thread_decision_questions`: moves. A reply's `source_message_id` is remapped, to the
    untravelled id when the reply did not travel (the row is self-contained; dropping an open question
    is the loss the Tracker exists to prevent, fable on #33); an `ask`'s call id is kept.
    `answer_message_id` is remapped, or NULL when the answering message did not travel (its text
    stays, as a card's). `label_number` is not carried but taken from the label, as every local
    writer's is: a carried one could set every later label there. `settled_how` and `kept_at` move
    as `settledHow` and `keptAt`, which decode to null from a sender that predates them (version
    still 1, as `hiddenAt`); `settled_in` stays behind, as nothing there rewinds what it names.
  - `fork_thread_decision_question_revisions`: moves; `asked_in` (call ids) kept, `run_id` NULL.
  - `fork_thread_decided_without_asking`: moves; a reply's `message_id` remapped (to the untravelled
    id when the reply did not travel), a `decided` call id kept; `run_id` NULL.
  - `fork_thread_decision_finder_lines`: moves; `message_id` remapped, and the line left behind when
    its message did not travel (nothing without it). `cleared_by` is remapped (the untravelled id
    when that message did not travel), or kept when it is a carried `ask`'s call id. A `pending`
    line (its finder had not answered on the source) lands `unread`: nothing there will answer it.
  - `fork_thread_decision_sync`: rebuilt, not copied: the message watermark at the last imported
    message, the card watermark `''` (imported history has no cards or tool calls, so `''` reads the
    same and can never skip the thread's own), and `read_back_at` copied, since the read-back is a
    fact about the questions that moved. With a watermark the thread is one the fork has read before,
    so the judge, not the rules alone, reads the next answers there.
  - `fork_thread_parked_items`: moves with new ids (the key is global), in their order; state and
    times kept. `sent_message_id` is NULL: imported history is text only, so no message there
    carries the chip's record, and a remapped id would turn a Sent item back to Open at the next
    sync (`syncParkedSends`); NULL keeps it Sent, as a row the old Send button marked.
  - `fork_thread_parked_set_aside`: not carried, for the same reason: it sets aside messages that
    carry a chip's record, and none there does.
  - `fork_thread_artifacts`: moves (no message references); `link_id` and `url` come from
    `parseArtifactLink` there, as every local writer's do. `hidden_at` moves as `hiddenAt`, which
    decodes to null from a sender that predates hiding (Artifacts, "Manual links and hiding", C).
  - `fork_thread_artifact_sync`: rebuilt at the end of the history, as the decision sync.
  - `fork_thread_pinned_messages`: moves; `message_id` remapped, left behind when it did not travel.
  - `fork_thread_handoff_rows` (fork migration 012): one row per thread a move's rows were written to,
    written in their transaction; new, not carried. `sweepDeletedThreads` takes it with a deleted
    thread's other rows, under the same 30-day rule.
  - Global: `fork_artifact_type_names` rows the moved artifacts name (their type, or a mention of a
    type's own URL, which the snapshot hides) are upserted, the newer `learned_at` winning (timed
    as every carried row is, under Clock skew); `fork_decision_judge_cutoff` stays each server's own.
  - Messages that do not travel are those `conversation()` skips (streaming, notifications,
    delegated completions, blank) and those past its caps, which since 5941 also count upstream's
    subagent reports (`conversation()` in `ThreadHandoff.ts` holds them).
- **Read after a sync, under the lock:** `handoffRows` runs the thread's sync first, then reads under
  the Tracker's per-thread lock, so a sync already running (a judge's verdict on the last message, a
  finder reading the last reply) finishes before the read, and what the last messages answer or ask
  is in the rows (fable on #33). A sync that did not finish (it failed, one of its parts that
  catch their own failure did: parked sends, cards, Artifacts, or the messages' or the Artifacts'
  part stopped before a message that may still grow: one still `streaming`, or a reply whose run
  has not ended) sends no rows, logged: its watermark stops short of the history, and the rows'
  watermark there would skip the rest, so the thread there reads its imported history itself (sol
  on #33, round 2; fable, round 3). `sync` itself is unchanged for its
  callers; `syncReporting` is the same sync, also saying whether every part finished. The fence stops
  new messages, not the Tracker: see Known limits.
- **One reading per attempt:** upstream sends an import again when its reply is lost or the peer refuses
  an argument. The rows are read at the first send and kept by the list of messages it sent, so each
  send of one attempt carries the same rows, and a peer that does not read them is asked once.
- **Which message a row names:** `sentMessageIds` finds each sent message among the stored ones by its
  role, time and text, from the newest end back, as the conversation is picked: an older twin that did
  not fit keeps its own id. Since 6992 (#66680) upstream sends what the
  timeline shows, timed by each item (`startedAt`), not by its message (`createdAt`). The stored ones are
  the very pages that move read: `withTrackerRows.ts` hands `ThreadHandoff` a `ThreadManagementService`
  whose `getTimelinePage` keeps them until an import of the thread succeeds or ten other threads were read
  since, so nothing of upstream's reading, paging or filtering is copied. A
  fork's inherited messages travel too, and name the ids they have in the thread they came from.
- **When a read fails:** a link that cannot be read for the rows fails
  the move (it says why, and the thread stays here), and so does a move that did not read its
  conversation through `getTimelinePage`, as when upstream comes to read it another way; only the
  Tracker's own sync or read failing moves it without them, logged.
- **Where it lands:** `importsWithTrackerRows.ts` gives one import what to run before the first run
  (`BeforeFirstRun` in `beforeFirstRun.ts`): `ThreadDecisions.receiveHandoffRows`, when the call carries
  rows. `withBeforeFirstRun` wraps upstream's `ThreadImportService` where its layer is built and runs it
  just before the continuation is dispatched, after the thread and its history are written, on every
  import that continues the thread: the one that wrote it, and a retry (sol and fable on #33: a crash
  or an interrupt between the history and the rows otherwise lost them for good). It takes one import
  of a move at a time: a second one without rows would start the run first, and the first's rows would
  then be refused. The owner's message or a delete can still land between the history and the rows, as
  always: the thread then keeps what it holds, or stays deleted. `receiveHandoffRows` takes the
  Tracker's per-thread lock and, in one transaction, does nothing when `fork_thread_handoff_rows` says
  the rows were written (a retry after a finished import) or when the thread was used since a write that failed: it has a run (its continuation started), or a pin,
  a parked item or a linked Artifact, which only its user makes there and no sync writes (fable on
  #33, round 2: the replace would delete them). Either is logged. Otherwise it replaces the thread's
  rows, so a sync of the imported history that ran first is
  replaced and one that runs after starts from the new watermarks, records the write, and publishes,
  so open clients refresh.
- **Checked as another machine's input** (sol and fable on #33): `t3_thread_import`'s schema takes
  `forkThreadRows` as anything, and `admitHandoffRows` decodes it against `ThreadHandoffRows`, which
  caps each table at 2 000 rows, text at 20 000 characters, ids and URLs at 2 000, the whole at 2 MiB
  of JSON, every time to an ISO 8601 UTC instant with exactly three fraction digits (what
  `toISOString` writes: readers there compare times as text, and `…:00Z` sorts after `…:00.999Z`),
  and every label, on a question, a revision or a finder line, to `Q` and 1 to 6 digits (the next
  label there is one past the highest). A payload that fails is dropped whole and logged, and the
  thread reads its own history. Then each row is checked against the history
  imported: a reply's row must name a message there (an index inside it) or an untravelled one, an
  agent's row a call id; an answer's or a clearing's reference that does not hold is cleared;
  pins and finder lines past the history, revisions of no carried question, Artifacts that are not
  Artifact links, an Artifact whose link repeats an earlier row's (one id from two URLs, kept from
  an older parser: the first stands, rather than the key failing the whole write), and type names no
  carried Artifact names are dropped and their counts logged.
  The history is the one the import wrote (its `<thread>:<index>` messages there), not the length of
  the call that brings the rows: a retry may name another. Since 5941 a retry can also name it
  shifted (its subagent reports, packed without the checkout, change what fits the caps), so before
  the replace the stored history must hold this call's messages, by role and text, at every place
  up to the highest a row names; otherwise nothing is written (`mismatched`, logged) and the thread
  reads its own history. The sender decodes against the same schema, so a source past a cap sends
  no rows.
- **Clock skew** (sol and fable on #33): imported history and the rows keep the source's times, while
  the continuation's messages take the destination's, and both watermarks start at the history's
  end. One clamp, `handoffClock`, which the `t3_thread_import` handler runs on every import, rows or
  not (a first sync's watermark had the same problem): it reads the clock once and builds one
  mapping (`timesBefore`) over every imported message's `createdAt` and every carried row time,
  then passes the history it maps to the import and the mapping to `receiveHandoffRows`. From the
  latest down, a time not before the bound (the import's time, then each time it moved) takes 1 ms
  below that bound. So every time lands before the import's, distinct times keep their order across
  messages and rows alike (a Veto in the history still follows the Decided row it vetoes; fable and
  sol on #33, round 3), and equal times stay equal (equal messages sort by id, the index). A time
  already past keeps its exact text, except one within the cascade: as many ms below the import's
  time as there are distinct times above it, which moves down to keep the order. The row times: a
  question's `asked_at` and `resolved_at`, a revision's `asked_at`, a Decided row's `created_at`,
  `read_back_at`, a parked item's `created_at`, `updated_at` and `resolved_at`, an Artifact's
  `first_seen_at`, `updated_at`, `not_found_at` and `hidden_at`, a type name's `learned_at`, a pin's
  `pinned_at`; finder lines carry none. A payload the contract refuses adds no times (the receiver
  drops it whole). Without it the continuation's messages would sort before the history's end, an
  answer there could not close a carried open question (`closingOf` closes those asked before the
  message), a Veto there could not reach a carried choice, a carried asking sorted above everything
  asked there, and a carried type name beat every later learning.
- **Failures never fail the move:** a failure reading the rows on the source is logged and the move
  goes without them; a failure writing them there is logged, the thread keeps what its sync reads
  (the reply questions, closed by rule, and URL mentions), and a retried import tries again. What
  the sender leaves behind (pins and finder lines on messages that do not travel) and what the
  receiver drops are logged with their counts.
- **The source keeps its rows:** nothing is deleted on the departed copy, which stays readable.
- **Limit, a move without rows reads the subagent reports (since 5941):** upstream imports each
  subagent report as an assistant message after the history. With rows the watermarks start past
  them, so they are never read. Without rows (the source's sync did not finish, the rows were
  refused or failed to write, or the peer reads none), the thread there reads its whole history,
  reports included, as replies, so a report ending in Q-lines or a Decided block shows as that
  thread's own questions and choices, which on the source lived in the child thread. Dismiss
  clears them. Not fixed: the receiver would need to know where the reports start without rows.
- _Rejected:_ refusing parks on a moved thread (the owner's veto, MAIN-152; superseded by their
  Q101: such a park is refused, Parked items, "Moved threads"); a key nested in `source` (an
  official peer strips it silently, and it rides a struct upstream may tighten); a separate fork tool
  called after the import (it races the continuation's first reply); pulling the rows from the
  destination (a handoff does not require a link back); carrying `run_id`, parked ids or the
  watermarks themselves (nothing there has those runs, ids or message ids).
- _Known limits:_ a park on a departing or departed source is refused, naming where the thread
  went (the owner's Q101; Parked items, "Moved threads"). A pin, an edit or resolution of a parked
  item, or a `t3_question` call there after the rows were read is still written there, on a thread
  the sidebar hides, and never reaches the continuation (fable on #33). Parked items take new ids there, so an item number the moved history
  names ("item 12") points at another item or none. A crash after the rows are written but before
  the continuation is sent is fine (the retry sends it); a write that fails and an import whose reply
  is then lost leave the rows behind once the continuation has run there, or its user
  pinned, parked or linked an Artifact there. Carried `ask` questions
  have no run there, so each call is its own asking group (`askedInRun` NULL). The receiving
  thread's pins and questions point at messages that cannot be rewound there (they have no run),
  which is right: history cannot be rewound. A clock that steps backwards after the import's time
  can still sort a new message before the history's end, as it would for any watermark. A reply
  there that re-asks a carried question whose asking reply did not travel, and is then rewound,
  deletes the question rather than restoring it (`askedInTranscript` finds no message for the
  untravelled id; a travelled one is restored, fable on #33, round 2). With the destination's
  clock behind, the imported history's tail sits a millisecond apart just before the import's time,
  and its relative times read the same; the timeline orders turn items by `ordinal` (the index + 1,
  `importedMessageEvents`), not time (read in `ProjectionStore.ts`'s turn-item queries and
  `threadHistoryMerge.ts`; not run in a browser). In the retry window only a run, pin, park or
  linked Artifact counts as the thread's own: a question a first sync read there and the user
  dismissed, or an Artifact they hid, is replaced by the carried rows. A sync on the source that does not finish (above)
  costs every row a sync there cannot rebuild, not only the unread tail: parked items, pins,
  `t3_question` rows (questions, revisions and Decided rows an agent recorded), user-linked
  Artifacts, dismissals, and answers the judge closed stay on the hidden source, since a first read
  there rebuilds only reply questions, closed by rule, and URL mentions (fable on #33, round 3;
  ruled in round 2). The move logs it ("A moving thread's sync did not finish; …") and is not
  retried. A thread whose sync stops at a message a crash left `streaming` moves without its rows
  every time, until that message ends.
- **Where:** `apps/server/src/decisions/handoffRows.ts` (read and write), `handoffRows` and
  `receiveHandoffRows` in `apps/server/src/decisions/ThreadDecisions.ts`, `ThreadHandoffRows`,
  `ThreadHandoffRef`, `THREAD_HANDOFF_ROWS_VERSION`, `untravelledMessageId` and
  `isUntravelledMessageId` in `packages/contracts/src/threadDecisions.ts`, the last read by the
  Tracker's question and Decisions groups (`apps/web/src/components/chat/ThreadDecisions.tsx`, fork
  only).
- **Seams in upstream files:**
  - `packages/contracts/src/environment.ts`: `forkThreadRows` last in
    `ExecutionEnvironmentCapabilities`.
  - `apps/server/src/environment/ServerEnvironment.ts`: `forkThreadRows` after `threadImport` in the
    descriptor's capabilities.
  - `packages/contracts/src/orchestratorMcp.ts`: the optional `forkThreadRows` (`Schema.Unknown`)
    last in `OrchestratorMcpThreadImportInput`.
  - `apps/server/src/peer/handoff/ThreadHandoff.ts`: its layer line, `withTrackerRows(make)`. The fork's
    `withTrackerRows.ts` gives it a `PeerForwarding` that adds `forkThreadRows` to `t3_thread_import`,
    and a `ThreadManagementService` that keeps the pages it reads.
    It finds each sent message's id here by role, time and text; a message with none (a subagent
    report) gets a `handoff-report:<n>` id, which no row names.
  - `apps/server/src/orchestration-v2/ThreadImportService.ts`: its layer line,
    `withBeforeFirstRun(make)`.
  - `apps/server/src/mcp/toolkits/project/handlers.ts` (`startsThreadsWithTrackerRows` in place of
    `McpToolAccess.startsThreads` on `t3_thread_import`; it also times the history and the rows by
    `handoffClock`) and `tools.ts` (`ThreadDecisions` in the tool's dependencies).
  - `apps/server/src/server.ts`: the `ThreadDecisions.layer` provide sits below the `ThreadHandoff`
    provide, so both ThreadHandoff and `/mcp` get it (a `Layer.provide` reaches only what is above
    it); one reference, so one instance, one lock map and one change feed.
  - Tests: `apps/server/src/peer/handoff/ThreadHandoff.fork.test.ts` (each side has a real Tracker,
    `layerDecisions`; the box advertises the flag, `officialBox` does not), `apps/server/src/orchestration-v2/ThreadImportService.fork.test.ts` and
    `apps/server/src/mcp/toolkits/project/handlers.fork.test.ts` (on the real tool services
    of `McpToolkitSupport.ts`, "an import writes no message later than now, and takes rows it cannot
    read").
- **Tests:** `ThreadHandoff.fork.test.ts` "(fork) the Tracker's rows move with a thread only to …", once
  for a fork (pins at the box's own message ids, the parked item, the artifact, and the laptop's
  snapshot unchanged) and once for an official build (nothing arrives, the move succeeds);
  `ThreadDecisions.test.ts` "(fork) gives a moved thread its source's rows at its own messages, past
  what a first sync read there" (remapped questions, answers and choices, a pin on a message that did
  not travel dropped, a Sent item still Sent after a sync there, new parked ids, both watermarks at
  the last imported message, a later sync changing nothing, a dismissed question replacing the open
  one a first sync derived, the source unchanged), and, from review round 1: "a moving thread's rows
  hold what a sync the move runs reads first", "a moved thread takes its rows once: a retry after a
  crash writes them, a later one nothing" (and a thread that ran keeps its own), "a moved thread
  reads its next reply when the source's clock runs ahead", "a move's rows are checked as another
  machine's input" (out-of-range indexes, foreign ids, a call id on a reply's row, a non-Artifact
  link, type names, a future `learnedAt`, and five payloads refused whole), "a reply's questions move
  without their message when it did not travel; its pins stay", "finder lines, type names and the
  read-back move with a thread", and "rows that cannot be read move without; rows that cannot be
  written leave a sync's, and a retry writes them"; `ThreadImportService.fork.test.ts` "afterHistory runs
  on the history before the first run, a retry's too after a crash", "two imports of one move at once
  write its rows once and start one first run", "a thread deleted before its rows are written is not
  made again", "the owner's message before the rows stays, and the move's prompt is still sent once",
  "an import without a prompt writes its rows and sends nothing", "an import held at its rows does not
  hold up another move's" and "rows from a clock ahead stay after the messages they came after, all
  before now"; `ThreadHandoff.fork.test.ts` "a
  move sent twice carries one reading of the rows, and a later pin stays here", "a pin lands on its own
  message past ones that share its role, time or text" (the newest twin that fits, over three
  pages), "a pin lands on a message sent on later, and on a reply that took a while" (the time matched),
  "a sent message is not taken for a later one of another role, time or text",
  "a move sends rows only for what it last read, and none it did not read", "a refused move keeps its
  reading for the next send, till ten other threads are read", "a
  move sent twice to an official build asks once whether it reads the rows", "a move whose link is gone
  when its rows are read fails and leaves the thread here", and "a move that may have landed stays open
  when its link cannot be read on a retry"
  (another failure code would end it, with the thread live on both machines); `handlers.fork.test.ts`
  "an import writes no message later than now, and takes rows it cannot read"; and the handoff test once more
  for a fork advertising another version (nothing arrives). From review round 2, in
  `ThreadDecisions.test.ts`: "a moved thread's rows from a clock ahead are timed before now there,
  in their order" (an answer there closes a carried question, a Veto there reaches a carried
  choice, an asking there sorts newest), "a thread whose sync did not finish moves without its
  rows, for the thread there to read" (an Artifacts sync that fails, injected by dropping its
  table), "a retry leaves a moved thread the pin, park or Artifact its user added since the failed
  write", "two retries of a move at once write its rows once" and "a move's rows are checked
  against the history the import wrote"; "a move's rows are checked as another machine's input"
  also covers a carried `labelNumber`, a message id as a call id and a `pending` finder line; and
  `ThreadDecisions.question-panel.browser.test.tsx` "a group whose reply did not travel with a move
  has no reply to show in the chat" (now also its heading). From review round 3, in
  `ThreadDecisions.test.ts`: "a Veto that moved in the history still vetoes its moved choice under
  a clock ahead; a past time keeps its text", "a thread whose sync stopped before a message that may
  still grow moves without its rows" (the messages' part at a running run's reply, the Artifacts'
  part at a streaming message in a rewound run), and "a move's rows are checked as another
  machine's input" also refuses times without three fraction digits and labels past six digits (on
  a question, a revision, a finder line, and a finder label that is no label), accepts six, and
  keeps the first of two Artifact rows of one link. Each was broken and seen to fail (MAIN-152's
  reports). `ThreadHandoff.fork.test.ts` "a carried pin names its message, though the subagents'
  reports are imported before it" pins the thread's first message and expects the pin on that
  message there, after the reports (since 6253 upstream puts them ahead of the last exchange), and
  `ThreadDecisions.test.ts` "a retry whose history starts earlier than the import's writes no rows"
  (seen to fail with the `mismatched` return taken out).
- **Conflict guidance:** if upstream changes how `importedMessageEvents` names an imported message,
  change `importedMessageId` in `handoffRows.ts` to match (the handoff test's pin ids fail when they
  drift). If upstream changes what `conversation()` writes of a
  message (its role, time or text), change `sentMessageIds` in `withTrackerRows.ts` to match (the
  handoff test's pins fail until then); if it reads the conversation by another call than
  `getTimelinePage`, keep what that call reads instead (every move to a fork then fails with "The
  conversation could not be read. Move it again."). If upstream adds an extension field or a post-import hook to
  `t3_thread_import`, move the rows onto it, keeping the capability gate unless upstream's peers
  then accept unknown arguments. If upstream starts the continuation another way than
  the import's one `message.dispatch`, or sends a second message, move `withBeforeFirstRun` onto it: the rows go after the history
  write and the retry's checks, before the run, on every import that continues the thread.
  Since 6992 (#67230) upstream's import goes on in
  the background when its request is cut (`FiberMap` in `ThreadImportService.ts`). The rows outlive the
  request too, as upstream's import runs with the request's services, which is how `BeforeFirstRun`
  reaches it: `ThreadImportService.fork.test.ts` "a request cut while its rows are held still writes them
  before the one first run". If upstream normalizes imported times itself, keep
  `handoffClock` mapping the rows' times with the history's in one pass, or drop it once upstream's
  rule keeps every imported time before the import's and the rows can take the same mapping. A new fork
  table keyed by thread goes into `ThreadHandoffRows`,
  `readHandoffRows`, `writeHandoffRows` and the list above, with a version bump if an older receiver
  cannot decode it.

### A shared shell cache

The Fork and `T3 Code (Nightly)` share Electron's `t3code-v2` folder (App identity above), so one
IndexedDB shell cache. A client decodes cached thread rows with its own contract, and Effect Schema
drops keys it does not know. On 2026-11-30 Nightly 5038, which predates `lineage.workflowStep`,
resumed the Fork's cache and wrote the rows back without the flag; the Fork then resumed from them
(same server version, migration and flags, under 12 h), and workflow step threads were listed in
the sidebar until the next full snapshot.

- **Choice:** the cache records the app version that saved it (`writer` on
  `StoredOrchestrationShellSnapshot`), and `loadShell` keeps the resume `origin` only when `writer`
  is this build's `APP_VERSION`. Any other writer, or none (every build before this one, Nightly
  included), loads the rows without an origin, so `canResumeFrom` is false and the client takes a
  full snapshot that repairs them. Nightly can still strip the rows, but the Fork's next start
  repairs them. Limits: until that snapshot lands (or while the server is unreachable) the sidebar
  shows the cached rows as stored, so step threads may flash; and two builds reporting one
  version (two `vp dev` builds, or `0.0.0`) are not told apart; a packaged Fork's version is unique
  per build. The thread detail cache resumes by `afterSequence` with no writer check and could be
  stripped the same way (named, not fixed). _Rejected:_ bumping `ORCHESTRATION_CACHE_SCHEMA_VERSION`, which fixes this pair
  only until upstream adds the next row field without a bump (as `workflowStep` was added); the
  client build in `ShellCacheOrigin`, which needs the version plumbed into client-runtime's shell
  state, a larger diff.
- **Not done:** the server's shell index (`shellIndexLineage` in `ProjectionStore.ts`) and
  `listOlderSettledThreads` also ignore `workflowStep`, so a settled step thread would count among
  the 25 newest settled. No step thread was settled on 2026-11-30, so nothing shows. Fixing it
  also needs the agent-awareness `listedOnly` filter to exclude step threads (the shell index test
  asserts awareness equals the listed shells), which would stop publishing running step threads to
  the activity relay; that is upstream's call.
- **Seams:** `packages/client-runtime/src/platform/orchestrationCache.ts` (the optional `writer`
  key) and `apps/web/src/connection/storage.ts` (`saveShell` writes it, `loadShell` compares it).
  Mobile's store (`apps/mobile/src/connection/environment-cache-store.ts`) neither writes nor reads
  it: its cache is not shared with another build.
- **Test:** `storage.fork.browser.test.ts` "resumes only from rows this app version saved": a saved
  shell resumes; rewritten in IndexedDB with another `writer`, or with none, it loads without an
  origin. Taking out the `loadShell` check fails the second case; taking out the `saveShell` write
  fails the first.
- **Conflict guidance:** if upstream changes the envelope, keep `writer` optional, so an envelope
  any build wrote still decodes. If upstream adds a client build to `ShellCacheOrigin` or
  `canResumeFrom`, drop the fork's `writer` for it. If upstream moves the origin check out of
  `loadShell`, move the `writer` comparison with it.

### Workflow notifications

T3 raises no toast, banner or badge when a workflow asks a question (upstream at 5941), so a question
waits unseen until someone opens Workflows. The owner's answers (2026-12-05, _unverified_: the date
plan v2 was written at 5772): Q702, "Every workflow. When upstream adds its own, then we remove
ours"; Q608, "T3 posts them" (LEAD-50), the Fork app posts the notifications itself; Q700, a click opens All
runs with the run selected. Q609 (2026-12-09, MAIN-186): its own switch, on by default, apart from
Thread notifications.

- **What fires:** `startWorkflowNotifications`
  (`apps/web/src/components/workflows/WorkflowNotificationCoordinator.tsx`), started in `AppRoot.tsx`'s
  `AppNotifications` after upstream's guide coordinator, whose shape it follows (since 6253 upstream
  starts its coordinators there, each with the `m` that `useMessages` gives, and the fork's takes it too). For each environment in
  `workflowEnvironmentIdsAtom` it subscribes to `serverEnvironment.workflowsLive` (the atom the
  Workflows page reads, so the server subscription is shared) and announces each open question
  once: a warning toast ("Input needed", the question's title, "Open run") while T3 is in front and
  not on Workflows; otherwise a silent system `Notification` when permission is granted. While T3
  is in front on Workflows listing that question's environment (`env`, or with none the one the
  page picks: the primary environment with workflows on, else the first), with neither the
  definitions nor a file open, it shows nothing, since the page shows the question live; a question
  from another environment, or with the editor open, is announced. No sound. Nothing is watched
  until client settings have loaded: before that the switch reads as its default, on, even for a
  client that turned it off.
- **Once per question:** a question's key (`workflowQuestionKey`) is recorded once it was shown, or
  held back on Workflows; with nothing shown (no permission yet, or a `Notification` the browser
  refuses, logged once) it is left for the next update, or for T3 coming back to the front (window
  `focus` or `visibilitychange`), since a run waiting on its answer may send no update. That pass
  reads the last success snapshot, so a question answered meanwhile can still be toasted, until the
  next success closes it. A question whose toast or banner is still up counts as shown, so a
  reconnect that lost the keys shows no second. The keys are kept per environment in
  `localStorage` (`t3code:fork:announced-workflow-questions:<env>`), so a reload or a reconnect
  announces nothing again, and a question asked while T3 was closed is announced once when it
  opens. Past 200 keys, closed questions' keys go, oldest first; an open question's never does
  (evicting one announced it again on every update while more than 200 were open). Only a success
  value counts: a reconnect's initial or failed state is not "the question closed". Limits: without
  storage (a private browser window) every load announces the open questions again; two browser
  tabs each keep their own set and both announce (the desktop app has one window); a question that
  times out while no T3 window exists is never announced (the upgrade workflow's osascript banner
  went with version 7).
- **Click:** the toast's action or the banner closes it, focuses and reveals the window, and
  navigates to `/workflows?env=<env>&run=<run>`, which is All runs with the run selected and its
  question in place (`WorkflowInbox`'s `named`).
- **Close:** a question that leaves a success snapshot (answered, timed out, run ended) closes its
  banner and toast, and so does removing its environment from the catalog
  (`environmentSummaries.environmentIdsAtom`, as the thread coordinator does). A reconnect keeps
  them: it drops the id from the connected ones for a while, not from the catalog. Limits: an
  environment still connected with its workflows turned off, and one that never reconnects, keep
  them until removed.
- **Its setting** (Q609): on by default, in the browser's storage (`workflowNotificationSetting.ts`), as
  upstream's app drops a client setting it does not know ("The official app"). The client setting
  `workflowNotifications` it was before is read once and never written. A "Workflow
  notifications" row after "Thread notifications" in Settings → General → Notifications. Off: no
  subscription and nothing shown, and turning it off closes what is open. Turning it on asks for
  notification permission while it is undecided (`askWorkflowNotificationPermission`), and so does
  a toast's "Open run": a click is where a browser lets it be asked. Limit: a browser client that
  never touches the switch is asked only from a toast's click. The desktop app grants by default:
  `DesktopWindow.ts` sets a permission request handler and no check handler (by reading,
  _unverified_ on either Mac). `notificationMode` and
  `inAppNotificationsEnabled` play no part: on the work Mac both are off.
- **Decisions:** no dock badge (the thread coordinator owns `setNotificationBadge`, and two
  writers would fight); the upgrade workflow's own banner is dropped (version 7; the server cannot
  tell whether a T3 window is open, so kept, every question would show twice while the app is
  open); no deep link (the click is handled in the renderer). The gap Q608 accepts, no banner while
  every T3 window is closed, is narrowed by announcing on open. Mobile is not touched.
- _Rejected:_ terminal-notifier and a custom notifier app (Q608: the app posts its own; a
  notifier outside the app would need the `t3code://workflows` link back for its click); a
  server-side announcement (the server cannot tell whether a window is open, so questions would
  show twice); the `t3code://workflows` link (the renderer's `router.navigate` handles the click);
  following Thread notifications' setting (Q609).
- **Tests:** `WorkflowNotificationCoordinator.browser.test.ts` (browser project: it reads
  `document`, `Notification` and `localStorage`): "announces each open question once, across a
  restart", "presents while thread notifications and in-app notifications are both off", "opens the
  run in All runs on a click", "shows a toast while T3 is focused, and nothing on the Workflows
  page", "closes a question's notification once it is no longer open", "stays quiet while workflow
  notifications are off, and turning them off closes what is open", "announces nothing once turned
  off, before any restart", "waits for client settings to load …", "starts watching once client settings load
  with the switch on", "forgets only closed questions past 200, …", "forgets the oldest closed
  question first, …", "keeps each environment's questions apart", "closes a removed environment's
  notifications, and no other's", "keeps a question's notification through a reconnect, …", "closes an environment's notifications
  when it is removed while away", "shows no second toast for a question whose toast is still up",
  "closes a question's toast …", "announces a question once notifications are allowed, …",
  "announces a question nothing could show once T3 is in front again", "… once T3 is visible again",
  "opens the run from a toast's click when the permission request returns nothing", "asks for notification
  permission from the toast's click …", "warns once when the browser refuses notifications", "asks
  for notification permission only while it is undecided", "uses a
  notification, not a toast, while T3 is hidden or on Workflows unfocused", "keeps a question's
  notification when the list fails after it loaded", "holds a question back only while the
  Workflows page lists its environment". `settings.fork.test.ts`: "are on for settings saved before the
  switch, …". `upstream-sync.test.ts`: "flags workflow notifications, in either order, but not a
  thread's". `upstream-upgrade.test.ts`: "is version …", "answers a question asked before a
  restart, after it".
- **Live check** (on each Mac, after install; not yet run): with T3 in the background, the next
  workflow question gives a banner credited to Tundra (macOS must allow it in System
  Settings → Notifications; unverified on either Mac); a click opens its run; a reload while it is
  open shows no second banner; answering it removes the banner; a question asked while T3 is quit
  is announced once when it reopens.
- **Seams in upstream files:** `AppRoot.tsx` (the import, and the call after
  `startGuideRunNotifications` in `AppNotifications`; `appInit.tsx` before 6253); `useWorkflowEnvironmentIds.ts` (`export` on
  `workflowEnvironmentIdsAtom`); the setting in `packages/contracts/src/settings.ts` (the schema,
  right after `notificationsOnlyWhenNeeded` (since 6559; beside `inAppNotificationsEnabled` before); since 6145 upstream derives `ClientSettingsPatch` from it) and its tests in `settings.fork.test.ts` and
  `DesktopClientSettings.fork.test.ts`; `settingsSearch.ts` (the `workflow-notifications` entry; since 6992 upstream finds a row by its
  heading through a list of its own, so our rows under Notifications, the phone alerts' too, carry the
  heading in their own terms instead: `settingsSearch.fork.test.ts` reads the rows from the panels) and
  `SettingsPanels.tsx` (the row after upstream's `notifications-only-when-needed` row, which since 6559
  follows `<NotificationSettings />` and belongs with it; the fork's row calls
  `askWorkflowNotificationPermission`, and the setting in
  `useSettingsRestore`'s changed list and reset). If upstream moves the guide coordinator's start,
  or renames `workflowsLive` or `workflowEnvironmentIdsAtom`, follow it.
- **When it goes:** when an upstream release raises a toast or a system notification for an open
  workflow question. `plan`'s overlap list flags candidates through `FEATURE_WORDS` and
  `FEATURE_PATH` in `upstream-sync.ts`; reading the commit confirms. The owner already answered
  (Q702), so step 4 needs no new question when upstream's covers every workflow's questions with a
  click that opens the run; if it covers less, ask the owner.
- **Removing it:** delete `WorkflowNotificationCoordinator.tsx` and its test; drop the AppRoot
  import and call, the `export`, the setting with its row, search entry and test lines; drop the
  words from `FEATURE_WORDS` and `FEATURE_PATH` and their test; drop the table row and mark this
  section superseded. The announced sets' `localStorage` keys and the saved setting are harmless
  leftovers.

### Run now

The owner (2026-12-10, LEAD-134, Q650 "Run now in T3"): "I want to have the ability to start the
workflow at any time, not only the one triggered in the morning". Upstream at 5980 starts a workflow
by hand only from the CLI (`t3 workflow start`); the Workflows page has no start.

- **What it does:** a "Run now" menu in the Workflows page header (`WorkflowRunNow.tsx`) lists the
  environment's workflows a person may start (`WorkflowSummary.scheduled`: a schedule starts it and
  its payload takes `{}`, read as `start` reads it, by encoding, in `WorkflowEngine.ts`, so a check
  that throws on `{}` unlists the workflow instead of failing the list) and starts the one picked
  through `workflows.start`, which calls the `Workflows.start` that `t3 workflow start` reaches
  through the MCP handler, with no payload (`{}`) and a fresh `randomUUID()` key, so each press is a
  run of its own. It then opens the run at `/workflows?env=<env>&run=<run>`. It needs the operate
  scope, as Resume does. A workflow opts in by its payload; one with upstream's strict `Tick` is not
  listed, and `{}` still fails its decode, as before (upstream's own skill example reads
  `tick.scheduledAt.slice(0, 10)`).
- **How a run knows a person started it:** the upgrade workflow's own payload, `HandOrTick`, has
  `scheduledAt` optional, and only the 08:00 trigger sets it. A start with none, from the button or
  `t3 workflow start upstream-upgrade`, was started by hand. Before version 8, `{}` failed to decode;
  it now means a hand run. Version 8 reads a hand run's due time in a `started-at` step, so every
  question (`upgrade-here`, `build`, `install`, `approve`) lasts 23 hours from the press. An
  installer's hand run skips the `behind-since` day gate and asks `upgrade-here` at once, and writes
  no first sighting: one would open the next morning's offer before the upgrader's own morning run
  and question. A `scheduledAt` that is no time still means "fork/main's build only". Nothing in the
  repo starts the workflow with `{}` (searched `scripts/`, `docs/`, `evals/`). `daily` is typed for a
  payload no wider than `Tick`, so the file casts its trigger (`EIGHT_O_CLOCK`) to `TriggerOf`, a
  local copy of upstream's `Trigger` type: the installed copy in `~/.t3/workflows` has no repo path
  to import it from, and the test "loads from a folder outside the repo, as the installed copy
  does" fails on such an import. Node, which loads the installed copy, keeps every import (a
  type-only one as `import {} from`); the test puts a `verbatimModuleSyntax` tsconfig beside its
  copy so Vitest does the same, since with none Vitest drops an unused import and the copy loads.
  Nothing reads the trigger's type at run time.
- **Two presses:** two runs. While a run holds the checkout (it claimed), the next one ends skipped,
  "run <id> of upstream-upgrade holds the checkout", and the page shows that run. Two presses before
  either claims both ask; the claim lets one go on (`claim` in the file).
- **Until an older version's runs end** (version 5 is installed on both Macs at this writing; 7
  once #45 is): the server holds the version 8 file back while such a run is unfinished
  (`WorkflowRuntime.ts`, HELD_RETRY). The older version stays defined only while the server that
  loaded it keeps running (`good` is in memory): its summary is listed, its `Tick` refuses `{}`, so
  Run now does not offer it and `t3 workflow start upstream-upgrade` with no input is refused.
  After the restart an install causes, no version of it is defined: Run now lists nothing for it,
  and the CLI says "No workflow named upstream-upgrade is registered." until the old runs end.
  (Read, not run.)
- _Rejected:_ `Tick.scheduledAt` optional in upstream's `triggers.ts` (r1, LEAD-140: every scheduled
  workflow would take `{}` and read `undefined`, upstream's skill example among them); a `byHand`
  flag in the payload (a CLI start would have to type it); the run's origin on `self`, read from the
  trigger's stored key (a store column and a body signature change, a larger seam in upstream's
  engine); the button sending `{ scheduledAt: now }` (the run cannot tell it from the 08:00 one); a
  skip for the 08:00 run while a hand run asks (LEAD-136: the claim already lets one go on).
- **Tests:** `WorkflowRunNow.browser.test.tsx` ("starts a scheduled workflow with a fresh key per
  press and opens each run on its environment", "shows nothing when no workflow runs on a schedule,
  or the session cannot operate", "says why a start failed and opens nothing");
  `apps/server/src/auth/RpcAuthorization.fork.test.ts` ("lets only a session that operates threads
  start a workflow"); `Workflows.fork.test.ts` ("lists a scheduled workflow as one a person may start only when its
  payload takes none"); `upstream-upgrade.test.ts` ("as an installer, a run started by hand offers
  the upgrade at once, and the 08:00 run still waits", "as an installer, a run started by hand
  records no sighting, so the next morning's run still waits", "as an upgrader, a run started by
  hand asks with the press's due time and goes on to install", the build and install questions' due
  time by hand, "two runs started by hand while a run holds the checkout are two runs, each
  skipped", the run titles in those and in "offers the upgrade only once an earlier day's run saw
  fork/main behind", "is version …"). The page's own hiding of the menu while a definition is open
  (`editing`) is not tested.
- **Seams in upstream files:** `apps/server/src/workflows/WorkflowEngine.ts` (`scheduled` on a
  summary); `packages/contracts/src/workflow.ts` (`scheduled`, `WorkflowStartInput`,
  `WorkflowStartResult`); the RPC wired as `workflowsResume` is: `packages/contracts/src/rpc.ts`,
  `packages/contracts/src/clientRpcPermissions.ts`,
  `apps/server/src/observability/RpcInstrumentation.ts`, `apps/server/src/ws.ts`,
  `apps/server/src/auth/RpcAuthorization.fork.test.ts` (its scope; since 6253 upstream tests no workflow
  handler in `ws.test.ts`, so the fork's handler cases went with upstream's: a lowered bar),
  `packages/client-runtime/src/state/server.ts` (`startWorkflowRun`);
  `apps/web/src/components/workflows/WorkflowsPage.tsx` (the menu beside Definitions);
  `apps/web/src/components/workflows/WorkflowInbox.tsx` (`export` on `failureText`, which the
  menu's error toast reads); `apps/server/src/workflows/Workflows.fork.test.ts` (the listing test).
- **When it goes:** when upstream can start a workflow from its own page. If upstream's start
  passes a payload of its own, give the upgrade workflow another way to tell a hand run, and drop
  the rest.

### Telemetry off by default

The owner's ask (2026-12-08): nothing leaves the machine for T3 or its vendors unless the owner turns
it on, whatever the environment. The official and Nightly apps, which run upstream's code, are
switched off by the dotfiles' environment instead.

- **Since 6683: upstream's levels, with Off as the default** (the owner's pick at the 6683 upgrade,
  2026-12-23: take upstream's system and change only its default). Upstream's bb67dbd237b
  (#56412, "tiered telemetry system") gives every host and device a saved level, Off, Minimal or
  Full (Settings → General → Privacy & telemetry; `docs/user/telemetry.md`), and every sender
  follows it: usage events, Full's health and error reports (`HealthTelemetry.ts`,
  `DefectReporter.ts`, the web's `clientErrorReporting.ts`, all through `AnalyticsService`), agent
  feedback delivery, and relay traces (`isRelayTracingEnabled`, the web's `relayTracingConsent`).
  `resolveTelemetryStatus` (`packages/shared/src/otelEnvironment.ts`) reads, in order: a managed
  policy's `limits.telemetry: false`, `DO_NOT_TRACK`, `T3CODE_TELEMETRY_ENABLED=false`,
  `T3CODE_TELEMETRY_TIER`, `T3CODE_TELEMETRY_ENABLED=true` (a saved Off reads as Minimal), CI, then
  the saved level. Upstream's default for a missing saved level is Minimal; the fork's
  `DEFAULT_TELEMETRY_TIER` (`packages/contracts/src/settings.ts`) is `off`, so with no saved level
  and no opt-in variable nothing is sent. The ways on: a level the owner picks in Settings, or
  `T3CODE_TELEMETRY_ENABLED=true` or `T3CODE_TELEMETRY_TIER` in the server's environment (the
  desktop app's login shell; upstream holds a desktop host at "paused" until that shell answers).
  A choice on another device of the owner's only lowers this host by itself; raising it asks first
  and reaches only the hosts selected (upstream's fleet sync, `telemetryFleet.logic.ts`), so an
  official client connected here never turns it on unasked.
- _Superseded (6683):_ the fork's own seams from 2026-12-08 to 2026-12-17: `enabledByDefault` and
  `enabledAtStartup` in `AnalyticsService.ts`, `?? false` in `isRelayTracingEnabled`, the web's
  `relayTelemetryEnabled` and `primaryRelayTracingAllowedAtom` answers, the desktop IPC's
  undecided answer (`window.ts`), and `DesktopShellEnvironment.ts`'s held-back cached and fallback
  opt-ins. Upstream's levels cover each (its desktop shell wait included), so those files are
  upstream's again.
- **Inventory** (swept 2026-12-08 at 5864, again 2026-12-23 at 6683, 2026-12-25 at 6800, 2026-12-27 at 6872, 2026-12-29 at 6992, 2026-12-30 at 7032 and 2026-12-31 at 7058 and at 7085: no new sender file; upstream's
  new senders go through `AnalyticsService`):

| Sender (where)                                                                                                                                                                                                           | Upstream's default                                        | The fork's                               | Turned on by                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------- |
| Usage events, Full's health and error reports, agent feedback delivery: batches to `ingest.t3.codes` (`apps/server/src/telemetry/AnalyticsService.ts`)                                                                   | Minimal outside CI                                        | Off                                      | a level in Settings, `T3CODE_TELEMETRY_ENABLED=true` or `T3CODE_TELEMETRY_TIER` |
| Relay connection traces: OTLP to Axiom with a build-time token (`apps/server/src/cloud/relayTracing.ts` for `server.ts` and `cli/connect.ts`, `apps/web/src/lib/runtime.ts`)                                             | on at Minimal and Full, when the build has a token        | Off; and fork builds carry no token      | as above; `build.sh` refuses a token, so a fork build sends none                |
| Your own OTLP export: server traces, metrics and logs (`Observability.ts`, `serverLogger.ts`), desktop traces and logs (`DesktopObservability.ts`), browser traces relayed by the server (`clientTracing.ts`, `http.ts`) | off: no built-in endpoint                                 | unchanged                                | `T3CODE_OTLP_*_URL`, `OTEL_EXPORTER_OTLP_*`, or a URL in Settings → Diagnostics |
| Mobile crash reports through the relay (`apps/mobile/.../observe.ts`, `RenderErrorBoundary.tsx`) and connection traces (`tracing.ts`, `diagnosticsSetting.ts`)                                                           | on in a build with a relay URL (traces: with a token too) | **unchanged** (rule 5: mobile untouched) | the app's Diagnostics switches                                                  |

`apps/mobile-nitro` has a connection-traces setting (default on) that nothing reads; the fork
never builds either mobile app (install.sh builds the desktop only). Not senders, or not the
fork's to switch: `packages/contracts/src/relay.ts` (the relay's ingest route, which runs on T3's
servers in `infra/relay`); the desktop's resource monitor (local IPC); the dev runner, which sets
`T3CODE_TELEMETRY_ENABLED=false`; and the provider CLIs' own telemetry. Functional traffic, left
on: the model manifest from raw.githubusercontent.com, update checks, T3 Connect (relay, Clerk
sign-in, Publish agent activity, each behind its own sign-in or setting), provider sign-in and
usage limits, MCP OAuth, speech and devices.

- **No relay token in a fork build:** `scripts/fork/build.sh` refuses to build when
  `T3CODE_RELAY_CLIENT_OTLP_TRACES_TOKEN` or `VITE_RELAY_OTLP_TRACES_TOKEN` resolves non-blank, as it
  asks the build's own loader (`loadRepoEnv` in `scripts/lib/public-config.ts`) under the build's
  mise: the environment, mise's `[env]`, `.env.local` and `.env`, each parsed as the build parses
  it. It asks first, so a token stops the build before anything is touched, and again (`checked`)
  inside each step's own `mise exec` when it reads that environment, right before the step in the
  same command, so the step gets exactly the environment that passed: the packager, and `build-exe`,
  which bakes the token into the `t3` runtime install.sh seeds as the service
  (`apps/server/vite.config.ts`). The packager's command also unsets `T3CODE_DESKTOP_SKIP_BUILD`, so
  it never reuses an older bundle, and the update-feed variables. Limits, _unverified_: a mise shim
  further down a step (the packager, or build-exe's `vp pack`) could bring those variables back, or
  a token an `[env]` sets only later; vite or `vp` loading `.env` or `.env.local` into
  `process.env` could bring them back (a token there is refused).
- **The welcome page's notice** (`WelcomePage.tsx`'s `TelemetryNotice`, with the fork's
  `settings/useTelemetryOffMessage.ts`) says "Telemetry is off on
  this computer." whenever its computer's level is Off (`telemetryFleet.hostsAtom`), where upstream's
  says so only for a lock and otherwise that T3 Code collects usage data. The words are upstream's,
  so they are translated.
- _Known limit:_ two relay-trace gates read the environment alone, with no saved level, so they stay off at a level chosen in
  Settings until `T3CODE_TELEMETRY_ENABLED=true` is set too: the server's own relay client config
  (`resolveRelayClientTracingConfig`, `apps/server/src/cloud/publicConfig.ts`) and the desktop IPC's
  answer to its renderer (`installRelayTelemetryEnabled`, `window.ts`). Fork builds carry no relay
  token, so no relay trace is sent either way.
- **Seams:** `packages/contracts/src/settings.ts` (`DEFAULT_TELEMETRY_TIER`, with a `Fork:` comment
  naming this section); `apps/web/src/components/onboarding/WelcomePage.tsx` (the notice reads
  `useTelemetryOffMessage` where upstream finds no lock); a note under the title of `docs/user/telemetry.md` and of
  `docs/internals/08_product-analytics.md`, whose text below it is upstream's (when upstream writes of the
  default or of relay traces anew, see that the note still covers it); `scripts/fork/build.sh` (the relay-token refusal).
- **Tests:** `apps/server/src/telemetry/AnalyticsService.fork.test.ts` "(fork) sends nothing with no
  saved level, and sends once opted in"; upstream's `AnalyticsService.test.ts` saves Minimal for its
  own cases, which assume it as the default (a case's own saved level wins);
  `packages/shared/src/otelEnvironment.fork.test.ts` "(fork) is off with no saved level and no opt-in"
  and "(fork) uses the saved choice, with Off as the default"; upstream's `packages/shared/src/otelEnvironment.test.ts` runs at
  upstream's default through `otelEnvironment.fork.testkit.ts` (one import); `apps/server/src/serverSettings.test.ts`
  "reads telemetry as off from a settings file that exists but cannot be read" (a first run reads
  off); `apps/server/src/cloud/relayTracing.test.ts` "reports the server's relay tracing policy to
  clients" (with a saved level) and `relayTracing.fork.test.ts` "reports relay tracing off to clients
  until a level is saved"; `apps/desktop/src/ipc/methods/window.test.ts` (its helper opts in) and
  `window.fork.test.ts` "tells the renderer relay telemetry is off without the opt-in". With the default put back to `minimal` (2026-12-23) the two fork cases and the
  three changed assertions fail. `apps/server/src/cloud/forkServiceRuntime.test.ts` "refuses to
  build with a relay traces token in the environment, .env.local or .env" and its two sibling cases hold `build.sh`.
  `apps/web/src/components/onboarding/WelcomePage.agents.fork.browser.test.tsx` "(fork) says what the
  computer's own telemetry level is, …" holds the notice.
- **Tripwire:** `scripts/fork/telemetry-senders.test.ts` greps the apps' and packages' sources for
  sender markers (OTLP exporter constructors and deep imports, `RelayTracing.layer`, Axiom's header
  and host, PostHog, the ingest host, Sentry, `crashReporter`, `expo-observe`, `sendBeacon`) and
  fails when the list of files differs from its own. It catches a new file, not a new sender inside
  a listed one, nor a sender built some other way (a plain HTTP post to a new host). Since 6800 (deep
  Effect imports everywhere, #64050) it also sees `apps/server/src/http.ts`, a listed sender now, and
  `packages/shared/src/observability.ts`, which only decodes OTLP and must match no constructor.
- **Conflict guidance:** keep `DEFAULT_TELEMETRY_TIER` at `off`; if upstream moves the default
  elsewhere, put `off` there. When upstream adds a sender (the tripwire fails, or a listed file's
  diff shows one), check that it follows the level; if it does not, give it the fork's default:
  off unless a level or the opt-in variable turns it on, a test that fails without that, a row
  above, and the file in the tripwire's list. A new upstream test that assumes Minimal by default
  gets the opt-in (a saved level or the variable). On each upgrade, read
  `git diff <old>..<new>` of the inventory's files.

### Tundra branding

The owner's decisions (LEAD-236): the fork app is named **Tundra**, shown as plain "Tundra" (Q699);
only visible branding changes (Q700); the app's own sentences keep "T3 Code" for now (Q708); the
icon is "Peak" (Q711); the repository keeps its name until the owner says yes (Q702).

- **Name:** `APP_BASE_NAME` is "Tundra" and a fork build's `displayName` drops its stage label
  (`resolveDesktopAppBranding`): window titles, the app menu's About, Hide and Quit, the About
  panel, `document.title`, the Linux URL handler's entry, and the web app's `APP_BASE_NAME` and
  `APP_DISPLAY_NAME` through the injected branding. Dev and Nightly read "Tundra (Dev)" and
  "Tundra (Nightly)". In a browser (the background service's web UI), with no injected branding,
  the name is `WEB_APP_BASE_NAME` and the stage label `resolveWebAppStageLabel` gives: "Latest" where
  upstream gives "Beta", so the tab and the not-found page say plain "Tundra" (Q699); a dev server
  still says "Tundra (Dev)". The About panel's credits say "An unofficial fork based on the T3 Code source
  code." The .app, Dock and Cmd-Tab name, the DMG and zip (`Tundra-<version>-arm64.zip`) follow
  `resolveDesktopProductName` and `artifactName`.
- **Internal ids stay:** `app.setName` keeps "T3 Code Fork" (`resolveDesktopAppInternalName`), and
  the bundle ID, `~/.t3`, `t3`, `t3-thread://`, the `t3code-v2` data folder and the packaged
  package.json's `name` (`t3code`) are unchanged. That `name` names the Keychain item
  `t3code Safe Storage` as long as no `setName` runs during the main script's synchronous load
  ("App identity"). The package.json half is held at build time: the macOS build check refuses a
  packaged package.json with another `name` or any `productName` (`verifyPackagedKeychainName`),
  since either would leave what safeStorage holds unreadable, silently. The timing half (a
  `setName` moved earlier would name the item `T3 Code Fork Safe Storage`) is held after an
  install by the dotfiles doctor's T3 Code step, which reads by exit code alone that no item of that
  name exists (dotfiles PR, LEAD-271). That check counts only once the installed app has used
  safeStorage: install.sh opens the app just before its doctor run, which may reach the check
  before the app has used safeStorage, so a later run is the proof. The Keychain item was `t3code Safe Storage` before the
  rename, with no `T3 Code Fork Safe Storage` item (read-only `security find-generic-password -s`
  exit codes, 2026-12-12).
- **Icons:** fork-owned files under `assets/fork/`, from the Peak source `assets/fork/tundra-icon.svg`
  (the owner's option 2): `tundra-macos-1024.png` (the given 1024 render, macOS's 824 body inset 100)
  becomes the .icns; the web icons (favicons, apple-touch, 192, 512) are `rsvg-convert` renders of
  the tile alone (view box `100 100 824 824`, no drop shadow), full bleed like upstream's, and
  `tundra-web-favicon.ico` packs the 16, 32 and 48 renders as PNG entries. They have keys of their
  own in `BRAND_ASSET_PATHS` (`fork*`), so `vp run icons:export` never overwrites them and
  `icons:check` never judges them; the build reads them through `resolveDesktopBuildIconAssets`'s
  `macIconPng` and the `production` brand of `WEB_ICON_SOURCE_PATHS_BY_BRAND`.
  `apps/web/public/favicon.ico` and `apple-touch-icon.png` are committed, but they are the
  development (blueprint) icons, and the desktop build copies the production brand's over them
  (`applyWebBrandAssets`), so they stay as upstream has them. Linux and Windows icons stay
  upstream's: the fork builds macOS only.
  Since 6992 (#68749) upstream's Mac app also ships an asset catalog (`assets/prod/Assets.car`,
  `CFBundleIconName`), which macOS 26 draws in place of the .icns, so a Tundra build ships neither
  (`withoutIconCatalog` in `scripts/lib/fork-icon-catalog.ts` takes both out of upstream's finished Mac
  config): with them it would show T3 Code's icon. Without a catalog macOS 26 draws some sizes of the icon on
  a grey tile, as before 6992; one compiled from a Tundra `.icon` project (`assets/README.md`) would
  end that.
- **Mark and wordmark:** `TundraMark` draws Peak in one colour. The T3 mark's square uses (the T3
  tools' work-log icon, a created thread's row) import it under `T3Wordmark`'s name, so they show the
  new mark at their size and their markup stays upstream's, as `T3Wordmark.tsx` does; the sidebar and the
  standalone page draw `TundraWordmark` (the Peak wordmark's strokes, in the current colour) in
  place of the T3 mark and "Code". `T3AppIcon` stays upstream's: it pictures T3 Code's GitHub App,
  as GitHub shows it beside that app's name.
- **Small strings:** `manifest.webmanifest`'s `name` and `short_name`, `index.html`'s `<title>` and
  splash logo's alt, the web build's stamped title (`apps/web/vite.config.ts`) and `branding.ts`'s
  fallback outside the desktop app (both `WEB_APP_BASE_NAME`, `apps/web/src/branding.logic.ts`),
  and the DMG background, the fork's own
  `apps/desktop/resources/dmg/dmg-background-tundra.svg` ("Drag Tundra into Applications.").
- **Scripts:** `scripts/fork/install.sh`, `auto-install.sh`, `build.sh` and
  `evals/fork/upstream-upgrade.ts` name `Tundra.app` and `Tundra-*` builds. install.sh and
  auto-install.sh find a running fork app by `\.app/Contents/MacOS/(T3 Code|Tundra)`. The first
  Tundra install moves `T3 Code (Fork).app` to the trash ("Installing"), and auto-install.sh opens
  that app after a failed first install, which put it back; with both apps installed it opens
  Tundra, and install.sh replaces Tundra and leaves the old app where it is. A failed first install
  whose new app cannot be moved back out leaves the old app in the trash and names both places,
  rather than putting it beside Tundra. auto-install.sh keeps logging to
  `~/Library/Logs/T3 Code (Fork)`: no one sees the folder, and its lock would not stop an
  auto-install from before the rename if a new name moved it (Q700 covers visible branding only).
  build.sh moves `T3-Code-*` builds out of `release/` with the rest. The `~/.t3/bin/t3`
  launcher names the running app's path itself (`DesktopCliShim.ts`), so after a Tundra start it
  names `Tundra.app`, which the upgrade workflow's after-install steps check.
- **Seams in upstream files:** `apps/desktop/src/app/DesktopEnvironment.ts` (`APP_BASE_NAME`,
  `displayName`, `resolveDesktopAppInternalName`), `apps/desktop/src/app/DesktopAppIdentity.ts`
  (`setName`'s argument, `credits`), `scripts/build-desktop-artifact.ts`
  (`resolveDesktopProductName`, `artifactName`, `resolveDesktopBuildIconAssets`'s `macIconPng`,
  `createBuildConfig`'s `withoutIconCatalog` line after upstream's Mac config,
  `stageDesktopDmgBackground`'s source, `KEYCHAIN_PACKAGE_NAME` in the staged package.json, and
  `validateMacPackagedPayload`'s call to `verifyPackagedKeychainName`), `scripts/lib/brand-assets.ts`
  (the `fork*` keys and the `production` web sources),
  `apps/web/src/components/chat/TimelineToolActivityIcon.tsx` and
  `apps/web/src/components/chat/V2LifecycleRow.tsx` (the import of the mark),
  `apps/web/src/components/sidebar/SidebarChrome.tsx` (`SidebarBrandMark`),
  `apps/web/src/components/ui/standalone-page.tsx` (`StandalonePageHeader`'s mark),
  `apps/web/src/branding.ts`, `apps/web/src/branding.logic.ts` (`WEB_APP_BASE_NAME`, and
  `resolveWebAppStageLabel`'s "Latest"), `apps/web/vite.config.ts` (`bootstrapTitlePlugin`),
  `apps/web/index.html` (the title, the boot logo's `alt`, and since 6253 the boot progress hint's
  "Tundra opens when it's done"), `apps/web/public/manifest.webmanifest`; their tests
  `apps/desktop/src/app/DesktopAppIdentity.test.ts`,
  `apps/desktop/src/app/DesktopPreReadyPlatform.test.ts` (the entry's `Name=Tundra`) and
  `scripts/build-desktop-artifact.test.ts` (`makePackagedAppFixture` writes a package.json). Fork
  files: `assets/fork/*`, `apps/desktop/src/app/DesktopEnvironment.fork.test.ts`,
  `scripts/build-desktop-artifact.fork.test.ts`, `apps/web/src/components/TundraMark.tsx`,
  `apps/web/src/components/TundraWordmark.tsx`,
  `apps/web/src/branding.tundra.test.ts`, `apps/desktop/resources/dmg/dmg-background-tundra.svg`,
  `scripts/lib/fork-keychain-name.ts`, `scripts/lib/fork-icon-catalog.ts`.
- **Tests:** `DesktopEnvironment.fork.test.ts` "shows Tundra and keeps the internal name for every
  stage"; `DesktopAppIdentity.test.ts` "uses the Fork runtime name and About panel title"
  (`setName` is "T3 Code Fork", the About panel "Tundra" with its credits);
  `build-desktop-artifact.fork.test.ts` "refuses a macOS app whose package.json would rename its Keychain
  item", "names the fork build Tundra", "ships no icon catalog of T3 Code's, which macOS 26
  would draw over the Tundra icon", "stops the build and says what upstream renamed when its icon
  catalog has another name" and "gives the fork build the Tundra icon and DMG background"
  (a nightly DMG keeps `dmg-background-nightly.svg`); `forkServiceRuntime.test.ts` "moves the fork
  app from before the Tundra rename to the trash, and puts it back on failure" (refused while the
  old app runs; killed after the move; a new app stuck in place), "replaces Tundra and leaves the
  fork app from before the rename alone when both are installed", "opens the fork app from before
  the Tundra rename after a failed first install" (and Tundra when both are installed), "installs
  nothing while an app or its helper outlives the quit, and opens no second app beside it" (the old
  app too) and "moves the previous builds, named before or after the Tundra rename, to the trash";
  its install.sh and auto-install.sh stand-in `pgrep`s answer only a pattern that matches the path
  they hold, a Tundra one or, per test, `RUNNING_APP` (the old app's). `branding.tundra.test.ts`
  holds the browser's name ("Tundra", "Tundra (Dev)" in development), the manifest's `name` and
  `short_name`, and `index.html`'s `<title>`; it builds the stamped title from the same parts as
  `bootstrapTitlePlugin` rather than running the plugin, as a unit test cannot load
  `vite.config.ts` without the repo's env and every build plugin.
- **Known limits:** the app's sentences, its translations, the agents' instructions (the "T3 Code
  (Fork) tools" section among them) and the macOS permission prompts still say "T3 Code" (Q708);
  internal ids are unchanged (above); the repository is still `M-Agha/t3code`. Dock and Login Items
  entries point at the old app, which the first install moves away: add Tundra to them once. Whether
  macOS privacy grants made to "T3 Code (Fork)" carry over to the same bundle ID is _unverified_.
  Outside this repo, the dotfiles doctor, Karabiner's o+t launcher, the sketchybar app icons and
  front-app match, and step 6 of agent-skills' `t3code-fork/SKILL.md` accept both `Tundra.app` and
  `T3 Code (Fork).app` (dotfiles and agent-skills PRs, LEAD-271). The running yabai and bar keep
  their old patterns and icon table until restarted, so the first install goes with
  `yabai --restart-service` and a bar reload.
- **Conflict guidance:** if upstream renames `APP_BASE_NAME` or changes how `displayName` is built,
  keep "Tundra" with no "(Fork)" and keep `setName` on "T3 Code <stage>". If upstream changes the
  staged package.json's `name` or adds a `productName`, keep `t3code` and none: the build check
  fails otherwise, and the Keychain item must not move. If upstream redraws its icons, the fork's
  stay (`fork*` keys); if it adds a new web icon target, add a `fork*` file for it. If upstream
  edits `SidebarBrandMark` or `StandalonePageHeader`, keep the Tundra wordmark in place of the T3
  mark and "Code". If upstream moves the DMG background's path, point the latest channel at
  `dmg-background-tundra.svg` again.

### The official app

A Mac can run upstream's own signed app instead of Tundra, with the fork's screens and server behind
it. The owner chose this (2026-12-29) for the personal Mac: Apple's signature ends the Keychain
prompt each Tundra build brings ("App identity"), and an install can run at night with nobody there.
The work Mac stays on Tundra, so both ways must keep working.

- **How:** upstream's app shows the folder `customFrontend` names in `desktop-settings.json`.
  `~/.t3/fork-web` is a copy of the active runtime's `client/`; the background service is the fork's
  as before. The app is always the Nightly the fork sits on.
- **Which way a Mac goes** is `~/.t3/workflows/desktop-app.mode`, holding `official` or missing.
  `scripts/fork/official.sh` writes it at the first good install and removes it on the way back.
  The scripts take `--official` and refuse when flag and file disagree; none guesses.
- **Commands:** `build.sh --official` (the guard, upstream's zip checked into `release/upstream`, the
  runtime, no Tundra); `auto-install.sh --official` (the job, `--until <epoch>` for a night's wait);
  `install.sh --official` (by hand, every app closed); `install.sh --back`. The first time, with the
  owner there: `install.sh --switch-check`, the one `brew` command it names, then
  `auto-install.sh --official --switch`, which replaces the app twice to show that macOS lets the
  job. Until `~/.t3/fork-install/job-proved` says so, nights are refused.
- **All or nothing:** `official.sh` checks everything with T3 still running, then swaps app, settings
  and runtime, and asks the new server for its version and a thread it should know. Before that
  answer, a failure, signal or `kill -9` puts all of it back (`undo`); after it, the install is only
  finished (`forward`). Both read only what is on disk, in `~/.t3/fork-install/run`; `repair` picks.
- **The backup** is a clone, made once the service is stopped, under the database's write lock: no time
  at all, whatever its size. Checking the whole database is what takes long (about a minute for 3 GB,
  and 8 in one install), so `official.sh check` does that before anything closes, on a clone of its own,
  and a damaged database is refused with T3 still running. What was checked is therefore the database of
  a little earlier, not the backup file: in a job that had to wait again, of up to half an hour earlier.
  Only the job that looked counts it as checked. sqlite writes the copy instead, and it is checked with
  T3 stopped, where the disk cannot clone or something else has the database open.
- **The backups are no guard against a bad disk:** clones share their blocks with the live database and
  with each other, so one bad block may be in all of them. They guard against a bad upgrade.
- **After a `kill -9` or a power cut** the next run, or `scripts/fork/official.sh repair`, puts it right.
  Until then the app may be missing, but launchd starts whichever server its unit names at the next
  login, so the new one may be in use for a day before that. `repair` therefore asks it first, for up to
  a minute while the service runs. **Once the new server answers, everything goes forward**, however far
  an undo had come: `forward` puts the app, settings and `t3` command in place itself. In the job, an
  undo that would stop a server that answers waits until no run is active.
- **The owner's words outrank the old version.** The database goes back only when the new server changed
  its schema or its list of migrations, and never when it holds a user's message the backup lacks: then
  nothing is undone, and the result starts "T3 needs you" (below). The one it replaces is kept in
  `failed-db_<stamp>`; the last of those stays, and three backups. One that nobody can read, asked three
  times, may hold such a message too, but T3 has to come back at night: it goes to
  `unread-db_<stamp>`, which no install removes and every result names until a person has looked at it
  and moved it to the Trash.
- **A job that was killed is started again as it was,** by the same command: it puts T3 right first, and
  where that finished this very version it ends there and stops T3 no second time, once the server has
  said again that it is that version (`official.sh serves`). The install takes its mark that T3 is stopped
  (`fork-install/stopped`) away as soon as the new server answered, before its last steps: killed in
  them, it leaves an install to finish, never that mark beside a server that runs, over which a job
  would stop T3 again. An app that the killed job had quit
  (`fork-install/quit`) is opened by the next one, for its wait or on its way out.
- **One install at a time:** `scripts/fork/install-common.sh`'s lock, taken by auto-install.sh and every
  writing command of official.sh. It names its holder's pid and when that process began, so one left by
  a crash does not hold after a restart gives the number away. A holder that is gone holds on while a
  process of its group lives: `official.sh` under a job that alone was killed.
- **How it went** is `~/.t3/fork-install/result.json`: `outcome` (SUCCESS, FAILED, or RUNNING, which
  means killed unless `pid` runs and began at `began`), `reason`, `from`, `to`, `notes`, and `touched`:
  T3 was stopped for it, so a FAILED one says something of the build. `signal` is there when one ended the
  job (a logout, a restart): its FAILED then says nothing of the build. A repair that failed is in
  `reason` with what is down and the command to run. The upgrade workflow puts a failure into its next
  question.
- **Local environment must be off**, or upstream's app starts upstream's server on the fork's
  database. The install refuses unless `localEnvironmentEnabled` is `false`.
- **Telemetry:** the app's own client settings come with upstream's default, "minimal", so the
  install writes `telemetryTier: "off"` when none is saved, and leaves a level the owner picked.
- **"T3 needs you":** the new version is in place and its server runs, but does not answer as itself, and
  the database holds messages the backup lacks. The log says why the install stopped, `~/.t3/userdata/logs`
  what the server does. There are two ways out. The owner picks; quit every T3 Code app first, and run
  the commands from this repo.
  1. **Keep the new version.** Mend what keeps the server from answering, then run
     `scripts/fork/official.sh repair`, which finishes the install once it does. When the server works and
     only the check is wrong (it lists none of the threads in `~/.t3/fork-install/run/threads`, say
     because all were archived), tell it so:

     ```sh
     : >~/.t3/fork-install/run/answered
     scripts/fork/official.sh repair
     ```

  2. **Go back to the old version.** This stops the server, so wait until no run is active. It saves the
     messages the backup lacks into `messages.json`, then moves the whole database beside that file, and
     with no database there `repair` undoes the install. When it stops before the move, nothing is lost:
     `official.sh repair` starts the server again. Show the owner the messages afterwards; no install
     removes the `saved_<stamp>` folder.

     ```sh
     set -eu
     service="gui/$(id -u)/com.t3tools.t3code.service"
     work=~/.t3/fork-install
     db=~/.t3/userdata/statev2.sqlite
     saved="$work/saved_$(date +%Y%m%d_%H%M%S)"
     if launchctl print "$service" >/dev/null 2>&1; then launchctl bootout --wait "$service"; fi
     mkdir "$saved"
     sqlite3 -json "$db" "ATTACH 'file:$work/backups/$(cat "$work/run/backup")?immutable=1' AS old;
       SELECT * FROM main.orchestration_v2_projection_messages WHERE role = 'user' AND message_id
         NOT IN (SELECT message_id FROM old.orchestration_v2_projection_messages)" >"$saved/messages.json"
     jq -e 'length > 0' "$saved/messages.json"
     for suffix in "" -wal -shm; do
       if [ -e "$db$suffix" ]; then mv "$db$suffix" "$saved/"; fi
     done
     scripts/fork/official.sh repair
     ```

- **What the fork cannot change there:** every file `apps/desktop` compiles in is upstream's.
  `scripts/fork/desktop-closure.ts` walks those imports and refuses a fork change that has no entry
  in `ALLOWED`, by the hash of the change, or a client setting upstream's app would drop. It runs in
  `build.sh --official` and as `desktop-closure.test.ts`, on every Mac: a fix put in such a file
  works in Tundra only. A new entry needs the reason the official app does without it; else put the
  change in the web app or the server.
- **The version row's title** is ours where the version is (`isForkVersion`), and in upstream's app, where
  "Copy version" gives the app's version and the screens': `VersionTitle.tsx`, which `SettingsPanels.tsx`
  puts around upstream's title in both its rows. Any other version has upstream's `AboutVersionTitle.tsx`,
  which has no line of ours; carry a new look of it over to ours by hand. The version links to the release
  it stands on (`releaseOf`), for one of ours the Nightly, since ours have no release, and at upstream's
  repository, whichever one the build updates from. The import of upstream's stays as it is: swapping it conflicts whenever the line beside it changes. Tests:
  `AboutVersionTitle.fork.browser.test.tsx`, and "About …" in `forkAppUpdates.official.browser.test.tsx` and
  `forkAppUpdates.tundra.browser.test.tsx`.
- **In the web app, on both:** the version line names the running app and its version
  (`RunningAppNote.tsx`), and no screen of ours offers "Restore bundled frontend"
  (`forkFrontendChoice.ts`), which would show upstream's screens; the app's menu still does.
- **No update of the app from our screens:** it changes by our install alone. `forkAppUpdates.ts` tells
  upstream's app by the name it gives itself (`IN_UPSTREAMS_APP`) and hands its update state on as
  "updates are off", which upstream's own code then follows. About, the settings search, the failed
  start's page (`bootError.ts`, by a check of its own: it may import nothing) and the note for a server
  on the other track ask for themselves. `forkAppUpdates.test.ts` counts, file by file, the web app's
  lines that call the bridge's own update functions or name upstream's helpers for them: one line more
  or less fails it, and a way that uses neither is not seen. About's `t3` row goes with it: the `t3`
  found first is the fork's, and the row's advice is to remove it.
- **Known cost: no button checks every machine for new agent versions.** About's "Check for Updates" and
  the sidebar's retry did. The server looks by itself, at each provider health check, and asks for a
  version again once its answer is an hour old. A signed-in Codex with no error is not in those checks
  (`CodexProvider.ts`): it is looked up at the server's start and, with automatic updates of the provider
  CLIs on, every 30 minutes while no agent works. By hand: "Refresh provider status" in Settings →
  Providers, one machine at a time.
- **The app still looks for updates by itself**, every hour. Two keys of `desktop-settings.json` make that
  harmless: `updateChannel: latest`, which counts only with `updateChannelConfiguredByUser: true`. A
  Nightly then refuses every Stable release until somebody confirms a track switch, and `official.sh`
  notes any other pair. On `nightly` it would download the next one by itself, on a Mac that is always on
  and not on a metered network. The app's menu keeps "Check for Updates", whose refusal names About's
  "Review", a row our screens no longer show.
- **The way back:** `install.sh --back` opens Tundra when it is the build the server runs. Otherwise it
  changes nothing and prints the command: build Tundra, then `install.sh --tundra`, which leaves the
  official app only once Tundra is in place. One build back by hand: `~/.t3/fork-install/previous` holds
  the app and screens before, `backups/` three databases, and `runtime/fork-previous-bin` keeps that
  runtime from prune.
- **Homebrew** must not own the app, or it puts its own version in. `--switch-check` reads what its
  record would remove before it names the command. Never `--zap`: that takes `~/.t3/userdata` too.
- **Tests:** `official.crash.test.ts` stops an install at every step it takes, by a failure, a
  `kill -9` or a polite kill in turn (`T3_FORK_CRASH_ALL=1`: all three at each), in a night's
  install, one whose server never answers, and the switch from Tundra. It also cuts the undo off at every
  step, with the new server answering at the next login. `official.test.ts` has the refusals, the way
  back, the build and the job, and runs the two blocks above as they stand here. Both run in `officialSandbox.ts`, whose stand-ins
  cannot be passed by: with `T3_FORK_TOOLS_DIR` set, the scripts stop at a tool found elsewhere. macOS
  only: on GitHub the job `mac` of `fork-tests.yml` runs them, with `morning.test.ts` and `forkServiceRuntime.test.ts`.
- **Workflow notifications:** upstream's app drops the client setting `workflowNotifications` at its first
  start, before our screens can carry it to the browser's storage, so an "off" saved in Tundra is on again
  after the switch. Look at the saved value first (`~/.t3/userdata/client-settings.json`), and turn the
  switch off again by hand.
- **Not proven until the switch:** that macOS lets the job quit and replace the app, and that no
  Keychain window shows in real use.
- **Known limits:** the app's name, icon and menu are upstream's. `upstream-sync.ts plan` with no
  `--target` takes the installed Nightly app's version, which here is the fork's own base: name the
  target. The grant holder is not built by this install: a Mac that never had Tundra
  runs `scripts/fork/install.sh` once first.
- **Conflict guidance:** if upstream changes `customFrontend` (`DesktopCustomFrontend.ts`), its spans
  `desktop.startup` and `desktop.customFrontend.activate`, or the signing team, fix `official.sh`
  before the next build: it fails closed on a new signer. A renamed `desktop.startup` reads "not
  checked"; a renamed `desktop.customFrontend.activate` reads FAILED, as if upstream's screens showed. If upstream stops releasing `T3-Code-<version>-arm64.zip`, `build.sh --official`
  refuses.

### Provider updates

The owner's ask (2026-12-23, Q825): the provider list offers Claude's update and it works. Before,
T3 only ever said to update by hand. On the owner's Macs the dotfiles put wrapper scripts for
`claude` and `codex` in `~/.dotfiles-bin`, first on PATH (the service's too), so `claude` resolved to
the wrapper. Claude's and Codex's native updaters are `requiresCommandPath`, so a launcher outside
their own install layout stays manual-only, and the wrapper is one.

- `followDotfilesWrapper` (`packages/provider-core/src/server/maintenanceResolver.ts`) looks past it,
  beside `followOmarchyAccountDispatcher`, in both places that follow a dispatcher (the capabilities
  and the installation's name). A wrapper is known by its second line starting `# dotfiles-wrapper`,
  never by its path: PATH can hold two copies (`~/.dotfiles-bin` and a worktree's `bin/`), so every
  folder whose command is a wrapper is dropped, as the wrapper itself does (dotfiles `bin/claude`).
  The update then runs the real launcher (`~/.local/bin/claude`), never the wrapper, which can put
  another login or the hub in the environment. A wrapper with nothing behind it stays manual-only.
- The drain is left as upstream has it. For Claude an open turn does not block the update: what
  holds it is a query while it opens (CLI boot and MCP registration, `ClaudeAdapter.ts`: "only the
  open waits for a provider update") and text generation for its whole run; either past 5 s gives
  the busy message. For Codex the update closes idle Codex sessions, a running turn makes it fail as
  busy after 5 s, and on a Homebrew install the button runs `brew upgrade --cask codex`. Codex
  follows the wrapper all the same: that is upstream's own behaviour for any Codex it can update.
- Automatic updates: upstream's `ProviderAutoUpdate.ts` (its release record stored since 6683,
  migration 177) installs any provider that can update once `autoUpdateProviders` is on, so with
  it on Claude and Codex now update by themselves through this. It is off by default.
- Limits: the PATH narrowed past the wrapper is used only for the lookup, since an update runs in the
  resolved environment, so a dispatcher behind the wrapper is not followed; a wrapper over 16 KB is
  not read and stays manual-only.
- **Tests:** `packages/provider-core/src/server/maintenanceResolver.fork.test.ts` (one wrapper, two
  copies, a Binary path naming the wrapper, nothing behind it, a script without the marker or with
  it off its second line) and `apps/server/src/provider/Drivers/CodexDriver.fork.test.ts` (Codex's
  wrapper).
- **Seams in upstream files:** `packages/provider-core/src/server/maintenanceResolver.ts`
  (`followDotfilesWrapper`, called inside `followOmarchyAccountDispatcher` in both
  `resolvePackageManagedProviderMaintenance` and `installationName`; and upstream's
  `resolveNextOnPath` split into `withoutPathFolder`, `commandName` and `withCommand`, which the
  wrapper step shares).
- **Conflict guidance:** if upstream changes how a dispatcher is followed, keep the wrapper step
  first, beside `followOmarchyAccountDispatcher`, in each place that follows one; a new such place
  gets it too. If upstream rewrites `resolveNextOnPath`, take its version and keep the three helpers
  only for the wrapper step. If upstream lets an unknown launcher on PATH be updated past, check
  whether the wrapper step is still needed.
- Not for upstream: the marker is the owner's dotfiles convention.

### Prompt cache row

The owner's ask (2026-12-24, LEAD-624, Q839: "like how we see the context [limits] and usage limits
on the right side"): the thread details show how warm the thread's prompt cache is. A row "Cache"
sits under Context in the same block and look (`ThreadDetailsCache` in
`apps/web/src/components/chat/ThreadDetailsUsage.tsx`): a bar that runs down with the time left, the
value as the limits write it ("42m", `formatDuration`), then "Cold". Its tooltip says what cold costs:
the next message re-reads the whole thread, so it is slower and uses more of the limit.

- The reading is `promptCacheReading` (`packages/client-runtime/src/state/contextWindow.ts`), from the
  active provider thread's turns, rewound ones included (a rewind goes back to a prefix that is
  already cached). Only `ClaudeAdapter` reports a cache lifetime (`promptCacheTtlMs`,
  `promptCacheExpiresAt`), so every other provider shows no row; mobile has no Context row, so no
  Cache row either.
- Each request writes usage as it starts (`message_start`, `ClaudeAdapter.ts`), a running turn's
  included, with its own expiry, so the plain countdown renews itself; a turn that waits (an
  approval, a long command) renews nothing and reads Cold once it expires. Only a request's own
  report counts: the token counts written at a compaction, a reset or some results carry no input
  tokens and renew nothing. A request served fully from the cache reports no lifetime but renews
  the cache: the last lifetime the same provider thread reported is counted from that response's
  end. Rare: 2 of 17,613 Claude turns in the owner's database (2026-12-24); the other 6 turns
  without a lifetime are bare token counts.
- Cold before expiry, each with its own tooltip: the next send starts a fresh session (`/clear`;
  no cache yet), hands the thread to another conversation (a new session reads it in full), follows
  a completed compaction newer than the newest request (the Context row's own rule in
  `deriveLatestContextWindowSnapshot`; the shortened thread has not been sent), or differs from the
  newest request in its model (the one the turn reports serving, else the run's), its provider
  instance, or its speed (Anthropic's Claude Code caching page: fast and standard keep separate
  caches; fast mode unset reads as off). An effort change keeps the cache (the same page, for
  Opus 5.5+, Sonnet 5.5+, Haiku 5.5 and Fable 5.1+), so effort is not compared. `IdleCompaction.ts`
  checks the model alone.
- Known limits: an account switch under one provider instance (`cswap`) is invisible to T3, and
  Anthropic keeps caches per organization, so the row can read warm when the next message is cold;
  a rewind past a compaction can read warm when cold; a thread whose only request was served fully
  from the cache reports no lifetime, so it shows no row.
- It ticks on its own (`useNowMinute` for the count, `useDeadlinePassed` for Cold on the second), so
  the thread does not re-render. Tone: never error or warning; cold is ordinary.
- **Tests:** `contextWindow.fork.test.ts`, the "promptCacheReading" block; `ThreadDetailsPanel.fork.browser.test.tsx`
  "shows a Cache row under Context that counts down, and none without a cache lifetime", "a cold
  cache ($coldBecause) says what the next message costs" (one per reason), "turns the Cache row
  Cold at expiry without its parent rendering again" (counts the parent's renders) and "the details
  panel passes the cache through to a row under Context; a lifetime past the bar's scale fills it".
  `ChatView.fork.browser.test.tsx` "the thread details say that the prompt cache of the thread's last
  turn is cold" sends the fake environment's thread a provider turn.
- **Seams in upstream files:** `ThreadDetailsUsage.tsx` (`ThreadDetailsContext` takes `cache`; and
  `UsageRow` takes `quietValue`, the value in the muted colour), `ThreadDetailsPanel.tsx` (passes
  it), `ChatView.tsx` (passes what `useForkChatView.ts` reads), `contextWindow.ts` (the helper, and
  `latestCompletedCompactionOf`, taken out of upstream's `deriveLatestContextWindowSnapshot` so both
  read one rule).
- **Conflict guidance:** if upstream moves the Context row, the Cache row follows it; if upstream
  shows the cache itself, drop this.

### Tundra on the phone

The owner's ask (2026-12-24): "Let's do tundra on the phone", the fork's own web app installed from
Chrome on an Android phone and from Safari on an iPad (no native app, no paid account). These
changes make that web app feel like an app. Each is bound to a touch pointer, a narrow window or an
installed app, so the desktop is as upstream has it; a test at desktop size holds that where the
change could reach it. Tests emulate the phone (412 by 915) and the upright iPad (820 by 1180) with
`apps/web/test/touchDevice.ts` (CDP touch emulation turns on `pointer: coarse`). Its fingers, clocks and
stubs are undone at a case's end even when the case hangs (`touchDevice.fork.browser.test.ts`). Chromium
is not Safari: what only a device can show is in each item.

- **Launch reopens the last thread.** An installed web app (`display-mode: standalone`, or Safari's
  `navigator.standalone`) starts at the manifest's `start_url`, `/`, which upstream turns into a new
  draft. The `_chat` route's `onEnter`/`onStay` remember the thread last shown on this device
  (`lastShownThread.ts`, one localStorage key). The first address under `/_chat` the page loads decides
  whether it is a launch (`noteFirstLoad`, from `_chat`'s `beforeLoad`): only `/`. The launch's thread
  is held in the module (`pendingLaunchThread`), not in a route's `beforeLoad` result, which the
  start-up's second `router.load()` (the router's own, on mount) would replace. `/` waits for the
  thread's Mac to be known (`LaunchToThread` in `_chat.index.tsx`), then goes to the thread's route
  and ends the launch (`endLaunch`). A Mac absent from a complete catalog
  (`useEnvironmentCatalogComplete`, `state/shell.ts`) is no longer paired, and one still unknown at the
  start-up bound is unreachable: both open the draft. The bound is one for the page, 5 s
  (`PRIMARY_STARTUP_TIMEOUT_MS`), shared with the draft landing that follows a launch, so a Mac that
  never answers costs 5 s, not 10. While a sheet the owner opened is on top (the sidebar, its live
  history step; a step a closed sheet left does not count), the launch waits for it to close, by Back or a tap, then replaces `/` itself, so `/` is not
  left under the thread; a thread picked in the sheet ends the launch (the index route's `onLeave`).
  The draft landing's own `replace` has the same shape and is left as upstream has it: a draft that
  starts under an open sheet leaves `/` under it, and Back from there opens a second draft. Leaving
  `/` while it waits ends the launch, so the Mac answering later moves no one. Any later visit or
  redirect to `/`, and the first `/` of a page load that started elsewhere (a reload on a thread),
  opens a draft as upstream does. A launch with no thread to reopen (the desktop app, a browser tab, a
  first launch) shows "The catch-up page". The thread route decides the rest as for any link: a thread still
  loading shows when it arrives, a settled thread outside the list opens, a deleted or archived one
  is sent back to `/`, a draft. A paired Mac that is asleep is known from the catalog, so the launch
  goes to its thread at once: the route shows the saved conversation if there is one, else an empty
  thread page until the Mac connects; a paired Mac with no enabled connection shows the route's
  "Thread unavailable" with Open Environments. An installed web app on a Mac (a browser's app window,
  Safari's Add to Dock) reopens too; the desktop app never does (`isElectron`). Tests: cold starts,
  each in a file of its own since the environment catalog is module state:
  `lastShownThread.launch-join.browser.test.tsx` (the Mac answers after the first render: the
  thread), `lastShownThread.launch-bound.browser.test.tsx` (no answer within 5 s: the launch gives
  up, and `/` mounted again in that page load starts none; the draft when the Mac answers later), `lastShownThread.launch-left.browser.test.tsx`
  (the owner leaves `/` while it waits and the Mac answers while that navigation still loads: not
  moved; a later `/` is a draft) and `lastShownThread.launch-sheet.browser.test.tsx` (the owner opens
  the sidebar while it waits: the launch waits for Back, then the thread with nothing under it).
  Warm, in `ChatView.fork.browser.test.tsx`: phone and iPad, `navigator.standalone` alone, a settled
  thread, a deleted thread, a Mac no longer paired, a first entry a closed sheet left, a page load that starts on a thread, a later `/`,
  and a desktop tab; `lastShownThread.browser.test.ts`: the desktop app. Untested: an archived
  thread (the fake environment holds none), and the draft within 5 s while the Mac never answers
  (with that Mac unknown the fake environment has no project to start a draft in, so 5 s and 10 s
  look the same). Device only: whether Android restarts a WebAPK at `start_url` after it was
  stopped, which fetch wins at a real launch, and Safari's `navigator.standalone`.
- **A mouse and keyboard on an iPad.** The owner's plan (2026-12-26): the iPad, with keyboard and
  mouse, as "another" machine, running Tundra from the Home Screen. WebKit reports an iPad's primary
  pointer as coarse without hover whatever is attached (`WebPageIOS.mm`); a mouse or trackpad turns on
  `any-hover` (and `any-pointer: fine`, which a stylus does too). Upstream asks for the primary
  pointer, so the iPad was treated as touch only. Three changes:
  - The cursor goes to the message box on opening a thread, on coming back to the window, on clicking
    the open thread's row and on closing a composer menu, and to the search on opening the model picker
    or changing its provider. Upstream skips these on `pointer: coarse`, since focus raises the
    on-screen keyboard. `focusRaisesKeyboardQuery` (`lib/focusKeyboard.ts`) asks for no `any-hover` too, on
    Apple's touch devices only: some Samsung phones report a mouse they do not have
    (https://www.ctrl.blog/entry/css-media-hover-samsung/). Every other touch device is as upstream has it.
    Since 7058 (#69113) a thread opens with the cursor where you left it, and coming back to the window
    still puts it at the end: `ChatView.tsx` has one guard for each.
  - Buttons that showed only on `hover:` and had no other way in show always on a touch screen
    (`pointer-coarse:`, upstream's own pattern): a linked pull request's menu
    (`ThreadPullRequestsPanel.tsx` is the file of our pull request upstream, #68784, line for line: once
    that is merged, take upstream's),
    a project script's edit and the preview's open in browser. A diff comment's delete and a recent
    address's remove are upstream's since 6872 (#66003). Not `any-hover:` for what is left (a draft's discard, which its context
    menu has; a setting's source marker; a tool row's time): a Samsung phone that claims a mouse would let a
    tap land on the hidden discard. Hover colours still need `hover:`, so nothing lights up under an iPad's mouse.
  - Cmd+1 to 9 (threads, models) and Ctrl+Tab. Their stock rules ask for `isDesktop`, so that a
    browser tab keeps those keys; saved keybindings hold the same rules. `isDesktop` is now true in an
    installed web app too (`hasOwnAppWindow`, `env.ts`), so no rule or saved file changes; every shortcut
    context reads that one function. `isWeb` stays true there. A touch screen
    hides the model picker's own key hints (the iPad's too), since a phone has no such keys.

  Tests: `ProviderModelPicker.fork.browser.test.tsx` (the picker made ready while idle with a mouse, not
  where a touch opens it); `ipadPointer.browser.test.tsx` (the buttons on touch and hidden on the desktop; the composer
  menu), `useFocusComposerOnThreadOpen.fork.browser.test.tsx` (the side chat) and `ChatView.fork.browser.test.tsx`
  ("an iPad", "a Samsung phone", "Cmd and a digit", "a saved isDesktop shortcut"). Untested: `isDesktop` on
  the pull requests, issues and workflow pages (the same function), and two looks: the hidden key hints
  and the room the pull request row leaves for its menu. Device only: that focus with a keyboard attached leaves the on-screen
  one down, with a mouse alone too, and which of these keys iPadOS passes to a Home Screen app.
  Conflict guidance: a new upstream `pointer: coarse` test around a `focus()` takes
  `focusRaisesKeyboardQuery()`, except `Sidebar.tsx`'s click on the open thread's row, where the chat's own
  focus return already covers the iPad; a new shortcut context takes `hasOwnAppWindow()` for `isDesktop`.

- **Back closes an open sheet.** Upstream's sheets never touch history, so the system Back (Android's
  gesture, an iPad's swipe in a Home Screen app) left the thread with the sheet still open.
  `useBackClosesSheet` (`apps/web/src/hooks/`) gives an open sheet one entry of the router's history,
  the same URL with a marker in its state: Back (or a Go past it) pops it and closes the sheet. Closed
  any other way (a tap outside, Escape, the trigger), the hook pops its own entry. A navigation made
  from inside the sheet (a thread row) is turned by the sheet's blocker into a replace of that entry.
  A link to the page already shown closes the sheet, and once its entry is popped the page's own
  entry takes the link's state, so "Show in the chat" tapped again reveals again. None leaves an
  extra step. The sheet's blocker is kept after every other the page has (`blockLast` in
  `lib/navigationBlockers.ts`, which re-adds it whenever a page adds one), so a page's "leave without
  saving?" is asked first and once for a navigation from the sheet, whether it was added before or
  after the sheet opened. While such a question waits for its answer, the sheet that closed does not
  pop its entry (`isNavigationBeingAsked`, `onceNavigationSettled`): the navigation, if allowed, takes
  the entry, so the history's index stays the browser's real place however late the answer comes.
  The hook's own push, replace and back pass `ignoreBlocker`, so no page is asked for opening or
  closing a sheet; the system Back over such a page still asks, since a popstate asks every blocker.
  Only on a touch screen (`pointer: coarse`, inside the hook): with a mouse no sheet touches the
  history at any width, a narrow desktop window and the desktop app's thread pop-out included (a
  pop-out's sheet would otherwise push on the main window's history). Forward onto, or a reload on,
  an entry no sheet owns steps back off it, since it shows the page under it; a sheet open at a
  reload takes that entry over instead. Used by the phone's sidebar sheet
  (`ui/sidebar.tsx`), every right panel shown as a sheet, the Tracker among them, or maximized where it
  would be one (`chat/ForkChatRightPanel.tsx`, which wraps upstream's `ChatRightPanel.tsx`: maximizing
  the sheet draws it inline, and its one step stays), and the thread details popup
  (`ThreadDetailsCard.tsx`). A navigation that replaces the entry (rather than pushing) leaves the
  sidebar sheet or the details popup open with no entry, and Back then leaves the page, as before; a
  right panel's sheet closes instead (`useCloseOnNavigation` in `ForkChatRightPanel.tsx`), a sheet
  opening over it (its history step) apart. **A jump into a chat makes room for it**
  (`lib/makeRoomForChat.ts`; the owner, 2026-12-29, "I cant go to a pinned message!": a maximized
  panel leaves the chat's column no width, so the jump ran unseen). On a touch screen it closes a
  right panel that covers the chat, as a sheet or maximized, and the destination keeps the sheet's
  entry, so one Back leaves it. Anywhere else (a wide layout, touch or not, and a narrow window with
  a mouse, where that is the sheet) it gives a maximized panel its normal size and leaves it open.
  It is called where a jump starts, on the panel state of the thread it goes to, which is stored per
  thread: a link or a quote opened from another chat finds its panel maximized before the page is
  drawn. A thread in its own window is judged by that window, and one shown as a tab in another
  thread's panel keeps its own panel. Two places start every jump: `pinnedJumpStore`'s `start` (a
  pinned row, a message link) and `openAssistantCitation` (a quote, "Show in the chat"). Any other
  navigation (a sidebar row, Back) leaves a maximized panel as it is. With a mouse nothing closes: a
  narrow desktop window's panel, and a pop-out's sharing the main window's history, stay open, as
  does a panel beside the chat. The hook's own steps back go one at a time (`stepBack`): the
  step-off and a closed sheet's pop can both see one leftover.
  Tests: `ChatView.fork.browser.test.tsx`, on the page's real history (`test/forkApp.tsx`'s
  `testHistory`; a memory history has no popstate and runs no blocker on Back): Back closes the
  phone's sidebar sheet; closing it without Back or by opening a thread in it leaves no extra step,
  and closing it by Escape twice pops its step each time; a link to the thread already shown only
  closes it, asking a page once; a page's blocker added before, or after, the sheet opened is asked
  once for a navigation from it and never for the sheet's steps; a page that answers "leave" late
  leaves the index at the real place, and one that answers "stay" late keeps the thread with the
  sheet's step gone; Android's Back while a page asks, then "stay", keeps the page, asked twice,
  with the router's index the browser's, Back twice reaching the first thread and the next sheet
  closing by Back; a sheet opening over the right panel's sheet leaves it open; a pinned jump into
  another thread leaves it open and one into its own closes it; with a mouse in a narrow window a
  navigation leaves it open; Go two steps back closes the sheet; Forward onto a closed sheet's step
  steps off it; a reload on a leftover steps off it; a sheet open at a reload takes it over; the
  right panel's sheet (phone and iPad) and the details close on Back; with a mouse nothing adds a
  step. From a maximized panel, in a thread of 40 turns with the app's styles: a pinned reply, a pinned
  message of yours, a question's "Show in the chat" and a message link each show the message with its
  outline (the pins by touch on a phone and an iPad on its side, with a mouse at both widths, and from
  a page of history not loaded yet); a message link and a quote from another thread each show their
  message where that thread's panel was left maximized (phone and desktop); a jump into another
  thread's chat and a plain navigation leave it maximized; Back on a phone closes it and stays on the
  page. A plain navigation from the phone's sheet closes it, and a sheet still sliding out has given
  its step back. `ThreadPinned.browser.test.tsx`: a pin of a thread in its own window shows there.
  `assistantTextSelection.fork.browser.test.ts` "reads a reply behind an open sheet, and in it leaves
  out what is hidden from a screen reader".
  `ThreadDecisions.question-panel.browser.test.tsx`: "Show in the chat" closes the Tracker's sheet each
  time and reveals again, and a pinned row's Show closes it and leaves no step. Device
  only: Android's predictive back gesture and an iPad Home Screen app's edge swipe, which the tests
  stand in for with the page's `history.back()`.
  Since 6872 upstream closes any open layer (menus, dialogs, sheets, popups) on Android's Back too,
  with the browser's `CloseWatcher` (#63713, `ui/open-popups.tsx`): Android only, no history entry,
  nothing on an iPad. The two work together: upstream's watcher takes the Back and closes the sheet,
  and the hook then pops its own entry, as for any close without Back (probed 2026-12-27 with an
  Android user agent and a fake `CloseWatcher`, the sidebar sheet and the thread details, twice each).
  So on Android the hook matters only where the browser has no `CloseWatcher` or ignores it.
  Ceilings, not built, a line each:
  - After a reload with a sheet open and a navigation on, Forward cannot pass that entry.
  - A sheet opening between the step-off's `back()` and its popstate takes the leftover over and is
    closed by that popstate (a few milliseconds).
  - Android's Back pressed while a page asks "leave?" for a link in a sheet, then "stay": the owner
    stays on the page, asked twice, but the browser drops the closed sheet's step back while it
    undoes the refused Back, so one later Back does nothing visible; that dropped step also leaves
    the history's skip-blocker flag armed, so the next real Back skips every page blocker once.
  - A step-off whose `back()` has no entry under it arms the same flag, and the hook takes no step
    until the next history event; no restore that leaves such a first entry is known.
  - A page blocker whose promise never settles keeps `isNavigationBeingAsked` true for the session:
    each sheet closed after it keeps its entry, one dead Back each. Today's blockers always settle.
  - With two sheets stacked, a same-page link in the top one can write its state over the lower
    sheet's entry, which the guard then steps off.
  - On a phone, a chip in the panel's sheet that links to a side chat's message closes the sheet,
    though that message shows in the panel's own tab (`lib/sideChatPane.ts` opens the tab, then the
    message link's jump closes the sheet).
- **A swipe closes a sheet.** The owner (2026-12-27): "swipe right on, for example, the side panels
  like the tracker and then close it that way without clicking Back", from anywhere on the panel, not
  an edge. On a touch screen the right panel's sheet closes with a swipe to the right and the phone's
  sidebar with one to the left: it follows the finger, closes past its middle or on a flick (a mean
  speed of 0.5 px/ms over the gesture, Base UI's rule, so a slow drag that ends in a flick springs
  back), else springs back. The gesture is Base UI's own `Drawer`, the same dialog underneath:
  `ui/sheet.tsx` is upstream's but for the import of its primitive, which is `SheetPrimitive` from
  `ui/swipe-sheet.tsx`, and for a rule cut from `SheetHeader`'s class ("The sheets glide"). Each part of that is the dialog's own until a sheet asks for `swipeToClose` on
  a touch screen; then the root, viewport and popup are the drawer's and the backdrop follows the
  finger. The pointer is read once, when the sheet mounts: the drawer is
  another component, so a later change would remount the panel. With a mouse alone the sheet is
  upstream's. _Rejected:_ a gesture hook of our own (Base UI's already settles scrolling against
  swiping, on iOS too). What `swipe-sheet.tsx` adds to the drawer:
  - The slide ends before the owner hears of the close (`leaving`): with panel animations off, the
    default, the app takes a closed panel off the page at once, which under a finger looked broken.
    So a swipe always slides, except with reduced motion; so does every other close on a touch screen
    since "The sheets glide" below. The
    owner's `onOpenChange` then runs as for a tap outside, and `useBackClosesSheet` pops its step. It
    cannot refuse a swipe.
  - A `touchcancel` springs back. The system sends one when it takes the finger for its own edge
    gesture, and Base UI ends it like a release: the sheet would close, then Back leave the page.
  - The viewport is marked `data-base-ui-swipe-ignore="y"`, so a swipe starts only once the finger
    goes sideways. Without it Base UI claims a finger at the touch wherever it sees no scroller, and
    a terminal, which scrolls by its own pointer moves, could not be scrolled. The mark also keeps a
    mouse and a pen (an S Pen) from swiping: they select text.
  - Something with a `touch-action` that keeps a finger from panning sideways (a drag handle, the
    remote browser or device) keeps it. Since 7032 (#68565) that is also the panel's tab row, while
    it has two tabs or more and all fit: a finger there moves a tab. A sideways scroller scrolls,
    and only at its own start does the swipe move the sheet; selected text in the sheet keeps the
    finger (both Base UI's).
  - Once the swipe has the finger, the pointer under it is cancelled, as a scrolling browser does:
    without that a swipe on a thread's row dragged the thread.
  - `forkTouch.css` keeps the drawer's `--drawer-height` from being inherited: Base UI writes it on the
    sheet at every close, by a tap too, and does not register it as it does its other variables.
    Inherited, it made closing the threads restyle about 290 more elements. Nothing of ours reads it.
    Drop the rule once Base UI registers it.
  - The first focus is the first control, as in the plain sheet, and Android's `CloseWatcher` is the
    drawer's own, so `CloseOnBack` is left out. The sheet must be controlled, and
    its popup `keepMounted` with no `render`.

  Limits: Chrome lets no page take a finger that lands while a list still coasts, so that first swipe
  only stops the list. On an iPad a tap that drifts more than 6 px sideways counts as a swipe begun and
  may lose its click (not seen, no device). Settings on a phone is a page, not a sheet, so a swipe there does nothing yet.
  Tests, with real touches (`swipe` in `test/touchDevice.ts`, CDP): `ui/swipe-sheet.browser.test.tsx`;
  `ui/swipe-sheet.android.browser.test.tsx` (Back, one watcher); `ChatView.fork.browser.test.tsx`, "a swipe
  closes…" and "a swipe on a thread's row…" (no extra history step, nothing dragged);
  `ThreadDecisions.question-panel.browser.test.tsx`, from the middle of the Tracker's list. A pen is
  sent as synthetic events. Device only: the system's edge gestures beside it, a real pen, Safari, and
  how it feels.

- **A swipe opens a sheet.** The owner (2026-12-30): "if we swipe from left to right, we open the
  threads on the phone, and if we swipe from right to left, we open the side panel on the right". The
  closing swipe backwards, from anywhere on the page: the sheet follows the finger from where it
  turned sideways, opens past its middle or on a flick (the same 0.5 px/ms, and an eighth of the sheet
  at least), else springs back. It springs back too when the whole pull went further up or
  down than sideways: a sheet that opens by mistake is worse than a swipe that does nothing. To the
  right it does what "Toggle main sidebar" does, wherever that button can be pressed: not on Settings
  or Usage, which are dialogs over the page, nor on Wrapped. To the left, on a thread whose right panel
  is a sheet, it does what "Toggle right panel" does, on the surface that button would show. The
  listeners are `useSwipeOpensSheet` in `ui/swipe-open.ts`; `hooks/useSwipeOpensSidebar.ts` and
  `chat/useSwipeOpensPanel.ts` give it the two sheets, and `swipe-sheet.tsx` draws a pulled one.
  - The sheet's owner opens it as soon as the finger is the swipe's, so a panel that is not mounted
    while closed is there to follow. `useBackClosesSheet` takes its history step only once the finger
    has let go of an open sheet (`useSheetUndecided`), so a swipe that springs back leaves none. Only
    the pulled sheet waits: a maximized panel under the threads keeps its own step.
  - The finger's place is two variables on the sheet's popup and backdrop, which `forkTouch.css` keeps
    from being inherited. Else every move restyles all the sheet holds: about 1,000 elements for 64
    threads, 40 to 45 ms a frame on a processor slowed four times. A test counts them, at a move and at the lift.
  - Until then the focus stays where it is, in the message box or outside it, so a pull that springs
    back leaves the message box open and the phone its keyboard. A sheet that stays open takes it as its
    button would have it. The panel's store asks for the focus as soon as it opens
    (`lib/workspaceFocus.ts`), so the swipe takes that back and asks again at the lift.
  - The panel's swipe starts in the chat the panel belongs to and needs that chat's own button. So it
    does nothing on the threads beside the chat (an upright iPad), over a side chat, which is drawn in
    its parent's panel, or over an open panel. At the lift a pull whose
    sheet has gone is undone, and the open panel of the thread that came under the finger meanwhile
    (`owner`) is let be.
  - A finger is the swipe's when it goes sideways at least twice as far as up or down
    (`HistorySwipeNavigation`'s rule) at its first real move. That is decided once: a scroll that turns
    sideways stays a scroll. The chat hears nothing of a swipe, or it would stop following a reply, and
    the press under it is cancelled, as in the closing swipe.
  - What keeps the finger: 24 px at each edge, where the system's Back starts; an open dialog, menu or
    sheet, but not a toast; a zoomed page; selected text; a field while it is typed in; a second finger; one that rested 400 ms first
    (a long press, or a held Send); the terminal, sliders, and anything whose `touch-action` keeps a finger
    from panning sideways. A mouse and a pen open nothing, and a `touchcancel` springs back.
  - Something that scrolls sideways (wide code, a table, tabs) keeps the finger **at its end too**,
    unlike in the closing swipe: the flick that ends a wide code block is often one of several, and the
    last would open a panel. A short code block, with nothing to scroll, lets the swipe through.

  _Rejected:_ Base UI's `Drawer.SwipeArea`. It leaves out a finger that starts on a button, a link or a
  field, opens at a last speed of 0.1 px/ms, five times easier than the sheet closes, and is meant as a
  strip of its own, which over the chat takes the taps and at the edge loses to Android. Also rejected:
  passive listeners with `touch-action: pan-y` on the page, which each scroller inside would need too.
  So the page has one `touchmove` listener per side that is not passive, two on a phone, only on a touch
  screen and only while the sheet there can open: a scroll waits with its first movement for the page's
  thread. What the two do at a press (each looks at what lies under the finger and for an open layer)
  took 0.4 ms together in a long thread on a Mac, 4 to 5 ms where the page's styles had just changed,
  and a move 0.1 ms at most.

  Limits: Chrome lets no page take a finger that lands while a list still coasts. Tests, with real
  touches: `ui/swipe-open.browser.test.tsx` (whose finger it is, and letting go);
  `ChatView.fork.browser.test.tsx`, "a swipe over the chat opens…" and the cases after it, up to "on a
  tablet with both panels…". A pen, and a scroll that already runs, are sent as synthetic events. Device
  only: the system's edge gestures beside it, Safari, and how it feels.

- **The sheets glide.** The owner (2026-12-30), of the two swipes: "still some lag. It's not smooth."
  Then, of a trial page with three ways to move a drawer, about the one after another app's (Spark's,
  taken off their recording of it), by a swipe and by its button, the page dimming with the sheet's
  edge: "It felt really good." On a touch screen the threads and the panel now move that way. The
  movement is in `ui/swipe-open.ts`, the sheet's parts in `ui/swipe-sheet.tsx`.
  - **A closed sheet stays drawn**, beside the page, where Base UI's `hidden` took it off: opening it
    laid out all it holds in the first frame under the finger. To everything but a finger it is as
    gone as before (`keptReady`: `inert`, `aria-hidden`, no dialog's role), and what it holds is left
    out (`content-visibility`, `forkTouch.css`) until a finger's move has decided for it or its
    button is pressed (`wakeKept`, `restKept`). Not from every finger's landing: that drew all the
    two sheets hold at every tap and at every scroll's start, and left it out again at the lift
    (numbers below). From a landing on the sheet's own button, though (`drawAhead`, the `button` a
    swipe's opener names): what a press draws is drawn while the finger is still down, or it came
    before the glide's first frame; a finger that goes without pressing leaves the sheet at rest
    (`restUnpressed`). `inert` goes there and at a press, since a phone's sheet takes the focus at
    the press; for a sheet a finger lets go of open it goes with React as Base UI opens it, a frame
    behind the glide's start. It is back on every sheet that rests closed (`restKept`).
  - **The panel is made ahead**, a second after its thread is shown and once the browser is idle, with
    the tab its button would show (`chat/useForkPanelPresence.ts`, which `ChatView.tsx` uses in place
    of upstream's `usePanelPresence`). `restsClosed` on its sheet (`RightPanelSheet.tsx`) holds what
    it shows in a hidden React `Activity`: nothing in it runs an effect or subscribes while closed.
    What a tab asks the server as it renders does go out, once: counted with every request recorded,
    none for the Tracker, Parked, Artifacts and the Files list, and one for a file of text (its
    content, `projects.readFile`). Only for tabs that just draw (`MADE_AHEAD` in `chat/ForkChatRightPanel.tsx`):
    every other tab starts work by being there, so those are made once the panel is open and go when
    it has closed. A file goes by its kind (`justDraws`): text and pictures are made ahead; sound,
    film, a page, a PDF or a document in a frame, and a message's attachment, are not, since a hidden
    `Activity` stops none of them. A rendered Markdown file may hold a sound all the same, so a sheet
    that comes to rest closed pauses the sound and film it still holds (`restKept`). All of it only
    where the closed panel is kept ahead, a sheet on a touch screen: a desktop's closing panel is
    upstream's, and keeps what it shows while it slides away. A panel opened before that second is
    over is made by then, and stays as one made ahead: it glides out, and is there for the next
    swipe. No Safari has `requestIdleCallback`: there the second alone decides. The chat renders with
    handlers made anew, and a closed panel takes no part in that (`HeldPanel`), until what it would
    show changes: the terminals' names and the files still loading among it, a Map and a Set, by
    what they hold. Whoever asks what is
    on screen, and not what is made, gets upstream's own answer (`shown`): the floating browser or
    device, by the second seam in `ChatView.tsx`. Its other readers there: the panel's own controls
    are asked for with the panel open or outside a sheet, the "open in" shortcut with it open, so a
    closed panel made ahead changes neither; its mount and what it draws take the one made ahead.
  - **One glide** (`glide`), from where the sheet is to its end, by a finger's lift and by a press
    alike: Spark's curve, 350 ms where "Panel animations" is 0 and the setting's length above it; a
    finger's speed is the curve's first slope, so a thrown sheet is there sooner. It is the browser's
    own animation of a `transform` in px, which runs off the page's thread. Reduced motion has none,
    for the sheet or for the dim's way back, and a mouse alone keeps upstream's way. The setting's
    description says so, in a message of its own after upstream's sentence, with the length as its
    variable (`GLIDE_MS`): upstream's stays word for word, so its translations still apply. That
    message and its import are the seam in `settings/AppearanceSettingsPanel.tsx`.
  - **The glide first, the page's work a frame later** (`SwipeRoot`, `afterFrame`). Base UI's own
    opening or closing is the heavy part: it hides or shows the whole page beside the sheet to
    screen readers. So it hears of a press a frame after the glide has started; what the sheet
    holds is shown with the glide's start (`glideByPress`), or a panel made ahead would glide in
    empty for that frame. Where Base UI itself
    asks to close the sheet (Escape, a tap beside, its close button, Android's Back) the owner hears
    at once, in the event's own turn, since it may refuse (a held key, a file's search that Escape
    closes first, which it tells by the event's path, empty a turn later), and the
    close it then makes glides as its own button's does: started before the owner was asked, the
    glide took a refused sheet out whole, and it jumped back. Asked first, an owner that closes
    renders inside the key or the tap, ahead of the glide's first frame: so the panel's own close,
    which renders the whole chat, comes a frame behind the glide, below its sheet's refusal
    (`closeSheet` in `chat/ForkChatRightPanel.tsx`, for a tap beside, Escape and Back). A sheet
    swiped out is closed for Base UI when its owner hears of it, at the glide's end: a press has
    nothing to send out then (`glidesByPress`), where a second glide brought the panel back first.
    On its glide out a sheet is closed for Base UI a frame behind the glide's start, and Base UI's
    closed look, faded and shifted, would show at once or ease in under the glide where "Panel
    animations" is above 0; a swiped sheet's own `transition` Base UI puts back as it was. So the
    sheet carries `data-glides-out` for the glide, whole and unshifted (`swipe-sheet.tsx`). The
    glide out has no end of its own: Base UI closes the sheet a frame or more behind it, and a glide
    that is over first (a short "Panel animations", or a fast finger's at the default) would let
    the sheet back in whole until Base UI took it away. So it stays on its glide's last frame, mark
    and dim with it, until Base UI has closed it (`endLeaving`, from `onOpenChangeComplete`), a
    glide in takes it over, or it leaves the page (`followPull`'s end, which Base UI never
    reports); where nothing glides (reduced motion) the mark alone waits for Base UI. Base UI's
    own wait for the sheet's animations counts a finished one as
    over. The panel's glide starts before its chat is asked, so a chat that keeps it open (no
    thread to close it for) has the sheet glide back in once it has answered (`glideBack`): open
    and out of sight, it would keep every touch from the page. The
    threads' owner is upstream's sidebar, whose close is about a frame later than it was. For that
    frame the two disagree, which the focus would show: the button pressed, left out by the page
    beside its open sheet, loses it, and upstream's search for a lost control and Base UI's own each
    make that good inside the sheet. So what had the focus is noted as the glide starts
    (`PressedFromContext`), a phone's sheet takes it then, and a closing one takes it from what it
    holds (`glideByPress`). A closing sheet gives the focus back by where it was at the press, not a
    frame later: upstream's close of the panel asks the focus for the chat, which answers in that
    frame. A sheet a finger let go of open has no such frame: its owner opens it a frame after the
    lift already, and Base UI with it. Until Base UI has it open and at rest it stays where its glide
    left it (`endLanding`), and not only until the glide's end: a glide over before that, as with
    reduced motion, showed Base UI's starting place for a frame. A sheet on its way out is no longer
    on its way in (`leave`), so a press that opens it again turns it round.
  - **What is noted of a sheet goes with it** (`followPull`, `restKept`): one taken off the page
    while open (a thread left with its panel open) would leave the next one there marked as still to
    be seen, so made in full and never asleep. And one let go of open whose owner closed it in the
    turn that opened it, of which Base UI hears nothing, rests once its glide is over. One let go
    of open that is another thread's a frame later, as its owner would open it, was never open: its
    glide is stopped and it rests at once.
  - **The page dims with the sheet's edge** (`sheet-dim`): a new look. Base UI draws these two sheets
    no backdrop, each being nested in the page's own dialog. The dim is the theme's background at the
    60 % of `ui/sheet.tsx`'s backdrop, without that one's blur, which a browser draws anew at every
    frame a sheet moves. It takes no finger: a tap on it closes the sheet as a tap beside did. At rest
    it has no box.
  - **A finger on a sheet that glides**: one drawn ahead and on its way back goes on from where the
    finger finds it (`caughtAt`); one its button opens under the finger that pulls it is the
    button's from then on, whatever that finger does next (`isTaken`); one a button sent in is there in a quarter of the time left, since
    Base UI moves an open sheet under the glide; a finger's moves on an open sheet are heard at the
    window (`hearFinger`), as Base UI stops each at the document, and so the closing glide has the
    finger's speed.
  - **What no longer restyles the page under a glide**, each found in Chrome's invalidation trace and
    held by "a move of the finger and its lift restyle the sheet…" and, from before the finger
    lands, by "… restyles nothing of the sheets drawn ahead" (a tap, a scroll's start): Base UI's five swipe variables
    are registered as the page loads (it does that at the first sheet's opening, which restyles the
    whole document); `--drawer-frontmost-height` is kept from being inherited as `--drawer-height`
    is; a sheet drawn ahead takes pointer events itself, where it would inherit the viewport's change;
    and the two rules of the Undo row match by the row's own class, not by `aria-hidden`, which Base
    UI sets on everything beside an open sheet. Still there: upstream's `popover.tsx` has a rule on
    `aria-hidden` that restyles every icon beside a sheet as it opens and closes.
  - **What a finger's move no longer paints**, held by "a finger pulling the … paints none of the
    sheet anew, and the threads keep the theme's grain" (the sheet's Paint events in the browser's
    trace, counted). The threads' sheet has the theme's grain (`surface-grain`) as
    `var(--surface-grain)`, of which Chrome makes a new image each time the sheet is styled again,
    and a finger's every move writes the sheet's place on it: the whole sheet was painted and drawn
    anew at each frame of a pull, the noise filter run over it. The sheet now inherits that image
    from its viewport, which holds it at no size and which no move restyles (`forkTouch.css`, under
    `pointer: coarse`: a mouse's sheet keeps upstream's). No
    pixel of it differs, in dark, light and `t3-chat`, closed, half-way and open. "with the grain as
    the sheet's own variable, a finger's moves paint the threads anew" holds what the rule is for:
    once that case fails, Chrome no longer does it and the rule can go. And the dim is a layer of its
    own while it has a box (`will-change`), where each step of its fade drew the viewport's layer
    again, the whole screen; half-way, the page under it is one or two of 255 steps off what it was,
    at rest none. At rest closed nothing is added; open, the dim's layer is one more, and the
    viewport's then draws nothing.
    Numbers, 130 threads, `a7015385087` → this. One pull at the Mac's own speed: the threads pulled
    closed drew 168 tiles anew (36 ms of raster) and painted 23 times → none; pulled open 423 tiles
    (132 ms) → 37 (31 ms: the rows and the wake, once). `scripts/fork/measure.ts`, slowed four
    times, 10 rounds, lowest / median, the page's thread in all: the threads open 235 / 276 → 214 /
    231 ms, close 356 / 408 → 325 / 356; frames over 8.3 ms 7 / 9 → 5 / 6 and 9 / 10 → 6 / 7. The
    panel, a tap and a scroll of the page are as they were.
  - **What the threads no longer do under a glide**, held by "the threads' first rows are drawn
    with the closed sheet, and those past the 30th only near the screen", "a computer's list of
    threads draws its rows as upstream has them (a … window)", "a finger taking a sheet that …
    styles the sheet, not the hundreds of things in it", "a sheet woken again in the frame it came
    to rest in is not left out under the finger" and "a sheet at rest and the one that takes its
    side in that frame are both left out". Upstream draws a thread's row only near the screen
    (`content-visibility: auto`, `SidebarThreadRow.tsx`), and a closed sheet is beside it: the rows
    of its first screenful were styled and drawn under the glide. The first 30 children of the list
    are now always drawn, in a finger's sheet only (`forkTouch.css`, under `pointer: coarse`: a
    phone, a tablet's narrow window; a mouse's narrow window has upstream's own sheet and rows);
    cards and rows in folders carry upstream's rule on the row, outline rows on their surface, and
    the rule names both. A list scrolled past them gets its rows as before. And `restKept` left the sheet out in the turn that
    made it `inert`, so the styling that asks for, of all the sheet holds, waited for the waking: a
    finger's first move did it. The sheet is now left out a frame later, and a waking in that frame
    takes it back; the sleep still owed is held by the sheet's element, not its side
    (`swipe-open.ts`). Not so with reduced motion: a sheet opened by its button is then never woken,
    so it is left out in the turn it closes and the next pull styles all it holds, once.
    Numbers, 130 threads, the Mac to itself, the build before → this, in turns, 6 rounds slowed four
    times (4 rounds slowed six times). First opening by its button: pictures of the glide with no
    rows 1 to 4 → none (1 to 4 → none), the task of 941 to 1,034 elements under the glide (35 to
    44 ms) gone, the task at the finger's landing 230 elements in 24 to 28 ms → 1,175 in 43 to 57
    (42 to 46 → 66 to 91). A later pull: worst task under the finger 27 to 33 → 5 to 15 ms (42 to
    48 → 10 to 22), its tasks of 301 and 936 elements gone. The price is at the button, where a
    press shorter than that task waits for it: in `scripts/fork/measure.ts` the edge first moved
    after 79 / 141 → 110 / 134 ms (lowest / median of 10), slowed six times 129 / 150 → 162 / 178
    (of 5). At rest a tap, typing and a scroll with a reply streaming are as they were (measured on
    a build that also had the drawing named below). One task still stands in a pull's glide in,
    1,284 elements in 50 to 57 ms slowed four times: read as `inert` going as its owner opens the
    sheet (a press, which takes `inert` off at the finger's landing, styles 1,175 there); not traced.
    Tried and not kept: the closed sheet awake for one frame in idle time after the load. It moved
    no picture, wait or task, by button or by swipe.

  _Rejected:_ the two other ways of the trial page (a spring, and the sheet glued to the finger with
  no glide). React's `startTransition` for Base UI's part: no gain past the spread between runs.
  Making the heavy tabs ahead as well: a terminal or a frame runs by being there. A blur behind a
  moving sheet.

  Numbers, on a production build as full as the owner's with the processor slowed four times
  (`scripts/fork/measure.ts`, 6 rounds twice, `c55a47fdb17` → this, the two medians, "Panel
  animations" at 0). The first frame after the finger's first move or the click: the threads by a
  swipe 50 to 65 → 21 ms, by their button 91 to 95 → 23 to 24; the panel by a swipe 157 to 159 → 65
  to 71, by its button 174 to 181 → 60. The closes' first frame is as it was (5 to 7 ms, or about
  32 where the frame falls late). Elements restyled in all: the threads' swipe 1,689 → 1,490, their
  close 1,668 → 961, the panel's button 3,120 → 1,855, its close 1,447 → 720; the panel's swipe
  3,194 → 3,570, more. A tap on the page restyles 90 elements before and now and draws in 11 ms
  before and now; a scroll's start 282, in 8.

  Frames the browser drew (its `DrawFrame`, a scratch script, 6 rounds). In the 400 ms after the
  finger lets go: the threads' swipe 7 frames with a wait of 171 to 199 ms between two → 18 to 23
  frames, the longest wait 25 to 29 ms; the panel's 4 to 5 frames and 197 to 223 ms → 13 to 23 and
  25 to 32; the closes 5 to 11 frames → 15 to 24, the wait about 30 ms as it was. Under the finger
  the longest wait is 34 to 42 ms before and 34 to 41 now, for each of the four. A drawn frame says
  that something moved, not what. The sheet's own edge, followed through the pictures the browser
  shows (17 to 33 ms apart, a scratch script of the speed work's, 3 to 4 rounds): the longest it
  stood still after the finger let go was 50, 50, 100 and 50 ms for the threads' swipe, 33 to 50 for
  their close, 33 to 34 for the panel's swipe and 34 to 50 for its close. The sheet rests as long as the
  finger does: that script's finger, like `measure.ts`'s and the scratch script behind the drawn
  frames above, waits for the page to answer each move before it lifts, so at four times slower it
  rests 32 to 36 ms, and the sheet with it. Lifted 8 ms after its last move, the wait to the
  glide's first picture is 0 in 10 of 11 rounds (14 in the other); the build without these sheets
  stands as long (50, 33, 100, 50) under the same finger.

  A sheet that is out stays out (828b861cec0 against 1d99fbfb84f, the production build, each frame
  of a close looked at by a scratch script, one round a row on a shared machine): closed by a tap
  beside, Back and its button with "Panel animations" at 20, 50, 100, 150 and 200 ms, at this speed
  and four times slower, the sheet was in sight again after it was out in 20 of 60 rows before
  (all 12 at 20 ms, 7 of 12 at 50, one at 200, for 3 to 14 frames) and in none of 60 now; at the default, a
  fast swipe among the four ways and three rounds each, in none of 48 before or now. Until the
  sheet is gone at 20 ms: the threads 243 to 342 → 35 to 139 ms, four times slower 368 to 477 →
  157 to 247; the panel 75 to 143 → 61 to 121 and 122 to 187 → 84 to 145. At 100 ms and above
  both are as they were. The default's first frame and longest wait did not move beyond the
  noise of two runs (`measure.ts`, 6 rounds, on ebdaadc23a1, which glides the same: the threads' swipe first frame 23 and 30 → 27 and 27
  ms, the panel's 65 and 78 → 65 and 70, its tap 49 and 60 → 48 and 60).

  `measure.ts`'s "worst" is the page's thread, not the screen: the threads' button 91 to 95 → 38 ms,
  the panel's swipe 157 to 159 → 103 to 105, its button 174 to 181 → 60, the threads' close 65 to 69
  → 45 to 48, the panel's 55 to 58 → 35 to 36; the threads' swipe 50 to 65 → 78 to 86, longer. That
  one is a single task after the finger lets go, in which the sidebar opens its sheet (about 1,185
  elements restyled, and React). Leaving the threads' sheet drawn at all times (no
  `content-visibility`, a layer of its own) took the wake off the first move and left this task as
  long as it was, with a longer wait between drawn frames under the finger (45 to 49 ms): not taken.

  The panel restyled whole at each node put into it or taken out, about 850 elements a time: at
  its button's click (the chat puts the panel's controls in) and a frame later (Base UI's focus
  guards among them), and at a pull likewise. The cause was upstream's: `SheetHeader`'s class
  `in-[[data-slot=sheet-popup]:has([data-slot=sheet-panel])]:pb-3` (`ui/sheet.tsx`) made the popup
  the anchor of a `:has()`, and Chrome restyles an anchor's whole subtree when anything in it
  changes. The rule matched nothing: no part of the app is a `sheet-panel`, and both headers are
  read by screen readers only. So it is cut from the class, a seam in `ui/sheet.tsx`. The numbers above are from before
  that cut. With it (`measure.ts`, 6 rounds twice, the two medians, the commit before → this): the
  panel by its button 54 to 57 → 36 to 38 ms to the first frame and 1,853 → 443 elements after the
  click; by a swipe 66 to 67 → 55 to 56, its worst 97 to 101 → 75 to 78, and 3,568 → 2,162
  elements. The threads and the closes are within the spread between runs.

  Limits: a sheet that still glides out covers the page where it is, and a finger that lands on it
  there catches nothing; one a button has sent out, pulled back from beside it before it is gone,
  starts again from the screen's edge. The page's own "Toggle main sidebar" is drawn again only once the threads have
  glided out (upstream's `mobileSidebarSheetMounted`), 350 ms after a close where it was at once. An
  iPad with a mouse opens and closes as upstream does. A panel opened by its button in its thread's
  first second, before it is made ahead, appears as upstream's does, without the glide; it glides
  out. What a tab made ahead keeps in
  its own state (tabs selected, a folder opened) now outlives a close, where it began anew. With
  "Panel animations" at 0 a browser floats at once as its panel closes, as upstream's does, while
  the sheet it was in still glides out. Tests: `ui/swipe-open.browser.test.tsx`, "a
  closed sheet drawn ahead is out of reach…", "…caught on its glide back…", "…brings back to where it was…", "a finger on the sheet's own button draws the sheet before the press…", "a swipe that starts on the sheet's own button…", "…its button opens under the finger…", "…is another's a moment after…", "…stays put until it is open" (a glide over at
  once, and reduced motion), "a sheet taken off the page while open…", "a sheet given no length of
  its own glides for the length of "Panel animations"", "let go of open fast… is there sooner than
  let go of slowly…", "…glides a frame before its owner opens it", the "with reduced motion…" cases and the "kept mounted"
  cases; `ui/swipe-sheet.browser.test.tsx`, "with panel animations off…", "with reduced motion…",
  "refused by its owner, … moves nothing of the sheet", "…glides a frame before Base UI hears of
  either", "a sheet that rests closed runs no effect…", "…pauses the sound and film it still holds",
  "…the sheet turns round each time", "opened again while it
  glides out…" and "a finger put on a sheet that still glides in…"; `ChatView.fork.browser.test.tsx`,
  "what renders the chat… renders nothing of the closed panel made ahead", "a terminal stays
  drawn while its panel glides out…", "with reduced motion the … and the dim behind move with no
  animation…", "with no idle callback, as on an iPhone…", "… a closing panel keeps its terminal
  while it slides away" (a mouse, and touch on a screen wide enough for the panel beside the chat), "a browser floated as its panel closed stays in sight…", "a closed panel is made
  ahead with a file of text or a picture…", "a closed panel that was left maximized is not made
  ahead", "closed by …, the panel glides a frame before the chat hears of it, on one glide", "the … closed
  by … at … ms, out before the page has closed them, are never in sight again", "a panel its chat
  keeps open glides out at a tap beside it, and is back once the chat has answered", "a closed
  panel made ahead takes a terminal's new name", "a closed panel made ahead drops a file's mark
  once the save that outlived the panel has ended", "… a closed panel's thread is
  waited on to rest … time" and "the page behind the … dims with the sheet's edge…"; a refused Android Back,
  `ui/swipe-sheet.android.browser.test.tsx`. A
  closed sheet is `isSheetClosed` in `test/touchDevice.ts`; "no animation" there is `sheetMotion`,
  which hears a CSS transition and a script's `animate` alike, since a transition's event alone says
  nothing of the glide; "a frame before" is its `frameOutBefore`, the order of a glide's start, the
  browser's frames, the first task after each and Base UI's marks, and no clock. A page slower than
  the glide is `heldFrames`, which keeps the page's frames waiting while the glide runs to its end,
  and `eachFrame` looks at every frame from there. Device only: whether the phone's own
  graphics keep 120 frames a second under it, Safari, and how it feels.

- **No sheet brings the keyboard up.** The owner (2026-12-30): "when I swipe from right to left to open
  the side panel, it automatically opens the keyboard, which is annoying". Upstream gives an opened
  panel's focus to what one types in: the side chat's message box, the terminal, else its first
  control, which may be a search. Where a text field's focus raises the keyboard
  (`focusRaisesKeyboard`), only a finger on the field does that now:
  - An area of the workspace that opens or comes back passes over its text fields to its next control, or
    takes the focus itself (`raisesKeyboard` in `lib/focusKeyboard.ts`, which
    `lib/workspaceFocus.ts` asks), so a screen reader still lands in
    it. That holds for a tab changed in an open panel too. F6 still goes to a text field: whoever presses
    it has a keyboard. A terminal opened by its own tab or button still takes the focus; one the panel
    comes to show by itself, as it opens or as the tab before it closes, does not
    (`focusActivePanelTerminal`).
    The message box's area takes none at all: closed, the box opens for any control in it that has the
    focus, which is where the focus went each time the panel closed. Focus lost inside the box, as when an
    attachment is removed, still goes to its text (`focusLostFrom`). A request for the content, as when the panel closes
    by its own button, goes on to the chat above the box: there a screen reader carries on reading, and
    a request nothing answers would look for two seconds with the focus nowhere.
  - The two sheets a finger can swipe take the focus themselves, Base UI's own default there
    (`swipe-sheet.tsx`), and the panel's button and swipe no longer ask for its terminal. That is
    faster too where the button opens them (a swipe asks for no focus yet): for a first control Base UI
    asks each one whether it shows, which laid out every row of the threads that is not drawn, half of
    the sheet's first frame.
  - A sheet that closes gives the focus back to what had it, and to nothing if nothing had, where Base UI
    goes on to whatever had it last. The
    message box gets it back only if the page has grown by a keyboard's height since: a field can keep
    the focus after Android's Back has put the keyboard away, and no phone's browser says which it is.
    So with a Bluetooth keyboard, or where the sheet's own field had the keyboard up to the end, the
    message box needs a tap. The closed box takes the focus by its button, which goes as the box opens,
    so the request stays open until its text has the focus (`focusTarget`): else upstream's search for a
    lost control, here the sheet's own button, takes it in between. It is dropped once the page is
    another one: who picks a thread or Settings in the sheet came to read, and opening a thread never
    brings the keyboard up.
  - No focus ring after a finger. The owner (2026-12-30), of the one on the first button of threads they
    had swiped open: "Why do I see this purple focus when I swipe right?" A browser draws it where a
    script gives the focus after any key, one of the on-screen keyboard too, until the next tap, and a
    swipe is none. So where a finger came last, a closing sheet and an area of the workspace give the
    focus with `focusVisible: false` (`focusOptions` in `lib/focusKeyboard.ts`). After a key it stays as
    it was, but for one that types into a text field, which the on-screen keyboard may have sent: F6,
    Escape or a shortcut is a real keyboard's. A popped-out window keeps its rings, since only the main
    window's fingers are listened to. The panel's button gets no focus back in either case:
    the header leaves it out while the panel is open, and draws another.

  An iPad with a mouse keeps upstream's way, but for how a sheet that closes gives the focus back. Tests: `ChatView.fork.browser.test.tsx`,
  "…leaves the phone's keyboard down…" (each tab that has a text field, by the button and by a swipe),
  "with the message box open and the keyboard down…" (the owner's recording: each way to open and to
  close), "…picked in the swiped threads…" and the cases after it, "when the swiped … close by…", "a page that is higher…" and "until the swiped … stay open…", "…draw no focus ring" and the case after it; `workspaceFocus.fork.browser.test.ts`; and
  `swipe-sheet.browser.test.tsx`, "…opens with the focus on itself…". Device only: the keyboard itself, which
  a test stands in for by the page's height.

- **The message box is one row.** The owner approved a drawing of it (2027-01-01): on a phone the closed
  box held a row for the message and a second for the model. At rest it is now one row of 52 px: a +, the
  message, the model's icon with a chevron, the microphone where there is one, and Send (or Stop, Resume,
  the spinner); typed in, the text stands over the +, the model with its name and effort, the microphone
  and Send. + and Send stay where they are as it opens. Only below 640 px (`max-sm`); wider, every pixel
  is upstream's.
  - _How:_ one word on the composer's surface, `data-phone-composer` (`row`, `open`, or none), from
    `phoneBoxOf` (`chat/PhoneComposer.tsx`). `forkTouch.css` lays the box out by it, over upstream's own
    elements, so upstream's markup, its height's transition and its focus rules stay. None, and so
    upstream's layout: a question or an approval that waits, a secret not yet saved, and at rest a
    recording or its model's download. A new state of upstream's that needs the second row belongs there.
  - _Where the second row's controls went:_ the model menu opens from the icon. Permissions are in that
    menu's foot, where upstream has them too; their own chip, which upstream shows for a mode that is not
    the default, is left out at rest and shown once the box is open (`permissionsShownInStrip`), and the
    shortcut for it then opens the model menu. The effort's sign and a model's "Unavailable" are shown
    open. With no provider the row has upstream's button for the settings, its icon alone.
  - _The + menu_ (`Attach`): Take photo, Photos, Files, Folder where the desktop's picker is there, Paste
    ("A Paste button") and Add secret where the server keeps one. Take photo and Photos share the
    image-only input of "A picture button on Android": `openPictures` sets `capture` or takes it off
    before each click, the picture button's too. That input is there wherever a file can be attached, on
    every screen: gone while the system's picker is up, because an approval came or the phone was turned,
    it would lose the picture without a word.
    With a mouse `capture` does nothing, so Take photo is left out. A menu opened over a message that is
    being typed gives the cursor back to it, and Add secret leaves it to its dialog.
  - _Several pictures_ at rest are the first with the edge of another behind it; it opens all of them, and
    the open box shows each. A message of several lines keeps the box open, as upstream has it (#10444).
  - The closed box's first button is now the +, so the search for where the focus goes (`focusArea` in
    `lib/workspaceFocus.ts`) passes over it: who was typing gets the message back, and not the +.
    The microphone, as the +, takes the focus at rest without opening the box, which would unmount it.
  - Send and Stop are drawn 34 px wide in a finger's 44, by a border nobody sees; they are found by
    `data-chat-composer-transition-actions`, since a voice recording has round buttons too. Forced colours
    draw a transparent border, so there it is the page's own colour, and the model's chevron the text's.
  - Tests: `chat/PhoneComposer.fork.browser.test.tsx`; `ChatView.fork.browser.test.tsx`, "Paste…" and
    "on Android…"; the screens `chat-composer*` and `chat-attach-menu` in `phoneScreens.tsx`.
  - _Speed_ (2027-01-02; `scripts/fork/measure.ts --only box --size 360x780`, 24 rounds with "Panel
    animations" at 200 ms, `7468f9da118` → this, median of the page's thread slowed four times): the worst
    frame as it opens 68 → 68 ms, typed in 31 → 28, as it closes 48 → 46; elements restyled as it closes
    130 → 65. Without the animation 38 → 39, 24 → 26 and 31 → 31 (8 rounds; two such passes differ by up to 9).
  - Device only: that Take photo opens the camera, and what the system's pickers do to the keyboard.
- **A Paste button.** The owner (2026-12-27): "I take a screenshot, it's already in my clipboard, and
  then I paste it". Their Brave answers the Samsung keyboard's own paste with "does not support image
  pasting here" (Chromium's `kAndroidMediaInsertion` is off by default). `ComposerPasteButton`
  (`chat/`) sits beside the paperclip; on a phone it is an item of the + menu (the item above). It
  shows on a coarse pointer where `navigator.clipboard.read` exists, wherever a file can be attached;
  on Android a picture button takes its place (next item). The read is the tap's first act, since a
  browser allows it only there. What it brings is handed to the editor as an ordinary `paste` event,
  so size limits, folding, links and the offer to store a key are the paste's own. _Rejected:_
  calling the attachment intake directly (text would need a second path). The browser's question
  blurs the editor, which closes the composer and unmounts the button, so the editor is looked up
  when the answer comes. A focused editor is left and entered again first, which ends a word the
  keyboard may still be composing (text put beside an open one garbles it); as any blur does, it also
  releases the typing guard. A send meanwhile is stopped with a line, as for any attachment on its
  way; one that already waits for another picture goes on. An empty clipboard, a refused read and a
  paste nobody took each say so in a line: the last is an editor closed to text, another chat by
  then, a page without one, or Firefox, which leaves out what a page puts in the event. Tests:
  `ChatView.fork.browser.test.tsx`, "Paste…" and "a picture that arrives after the browser asked…", most
  with Chromium's real clipboard; the offer to store a key was checked once by hand (2026-12-27: the
  fake environment does not offer it). Device only: whether a copied screenshot reaches the clipboard
  on an iPhone or iPad; the permission question; whether the leave and return makes a real keyboard
  flicker; Safari.
- **A picture button on Android.** On the owner's Samsung S23 Ultra, Paste right after a screenshot
  "pasted old text" (2026-12-28): the clipboard the page reads still held the last copied text.
  Samsung's keyboard probably keeps the screenshot in a clipboard of its own (not confirmed on that
  phone). The page cannot tell this from an ordinary paste, so on Android (`browserClientOs`)
  `ComposerPictureButton` ("Add a picture"; on a phone Photos, in the + menu) takes the Paste button's
  place; text pastes from the keyboard. It opens a second hidden input (`ComposerAttachInput`'s `onePicture`): Chromium's
  `SelectFileDialog.java` gives an input that accepts only images Android's own picture picker, not
  the file chooser the paperclip gets, and without `multiple` asks it for one picture. What is picked
  takes the paperclip's path. _Rejected:_ Paste beside it (it misleads after a screenshot); `multiple`
  (the picker then wants a Done; the paperclip takes several). Chrome's "Desktop site" hides Android
  from the page, which then shows Paste. With `enable-android-media-insertion` on, the keyboard's own
  picture paste works too (that phone, Chrome beta 161, 2026-12-28): the file arrives named `image`
  and takes the ordinary paste path. The flag is hidden in Chromium 159 (it expired at 155) and back
  from 160. Keep the button: the flag is off by default and can go away again. Tests:
  `ChatView.fork.browser.test.tsx`, "on Android…". The owner's phone: the button works (2026-12-28).

- **Touch targets of 44 px.** Upstream's Button already gives a touch screen a 44 px hit area (its
  `::after`), but the drawn box stayed 24 to 32 px, so neighbours' hit areas overlapped (a reply's
  actions sat 24 px apart). On a coarse pointer, `COARSE_POINTER_BUTTON_TARGETS`
  (`apps/web/src/lib/touchTargets.ts`) makes every button in a container at least 44 px square, in
  pixels so the app's text size does not shrink it; icons keep their size. Containers: a reply's and
  a sent message's actions (`TimelineAssistantRows.tsx`), a table's copy row (`MarkdownTable.tsx`),
  the question card's row (`ThreadDecisions.tsx`), and the composer's footer and resting controls;
  the collapsed composer's prompt row and send button grow to 44 px themselves (`ChatComposer.tsx`),
  and a phone's message box has its own sizes ("The message box is one row").
  Upstream's own controls grow in `apps/web/src/forkTouch.css` (seam: its `@import` in `index.css`, above
  Tailwind's; the built CSS has the same rules in the same order either way): a
  menu's rows, the command palette's rows and field, the sidebar's foot, a question's Submit on a phone,
  and Copy, Copy prompt link, Edit from here and Pin under a sent message. Beside the chat on an iPad the
  foot's items are 44 px tall and 35 wide, all that five of them have of 208 px; a sixth (Issues) leaves
  each 28.5 px, as upstream's 32 px buttons are squeezed there too. The foot's badges stay on their icons.
  The icons leave Undo ("Settled, ⌘Z to undo") no room, so on touch it has a line above them while it
  stands. A palette submenu's Back grows away from the field's text, so a tap on the text is no Back; for
  that the text starts 36 px into the field at every width on touch (upstream: 32 px from 640 px up).
  With the fork's two a reply has five or six such buttons, so on touch they stand without a gap, and
  where the lane is narrow its time wraps whole below them (`AssistantMessageMeta`); a sent message's
  time stands above its buttons there.
  Left as upstream has them: the sidebar's rows.
  Test: `ThreadDecisions.question-panel.browser.test.tsx`,
  "on a touch screen, a reply's actions, the question card and the composer are 44 px targets"
  (phone and iPad: every button at least 44 px, none overlapping) and "with a mouse, a reply's
  actions and the card's controls keep their size" (the answers too);
  `ThreadPinned.browser.test.tsx`, "on a phone a sent message's pin button is a 44 px target";
  `ChatView.fork.browser.test.tsx`, from "the dot of the sidebar's foot stays on its icon" to "a reply's
  time of today stands beside its five buttons", with "with a mouse the menus, the palette, the sidebar's
  foot and Copy are upstream's size" among them; and the
  rule "a finger has 44 px of it" on every main screen, below. Device
  only: how a real finger lands.
- **The header on a phone.** The four header toggles were 32 px, and the three on the right took
  104 px of the title's 96 px reserve (`ChatHeader.tsx`'s `pr-24`), so the details toggle lay over
  the title's end. On a coarse pointer under 640 px (`pointer-coarse:max-sm`), the sidebar toggle
  (`--workspace-titlebar-control-size`, `index.css`) and the right panel's are 44 px, and the
  details and terminal toggles move into a 44 px "More actions" menu whose items are 44 px tall
  (`PanelLayoutControls.tsx`; Thread details is a plain item, since the press that opens the menu
  dismisses the details' popover, so a check there would never show). Each item has its toggle's icon
  (the owner, 2026-12-27: "Why don't you add the icons to them nonetheless?"); the Terminal's check
  goes last, so the two icons and labels line up. The menu's button is dressed as a toggle, its
  `data-slot` included: a theme fills the header's buttons and menu triggers and leaves the toggles
  plain (`index.css`), so "…" stood in a grey box between two that had none (the owner's picture,
  2026-12-29). Two targets fit the reserve, and the title loses
  only the sidebar toggle's 6 px. _Rejected:_ four 44 px toggles, which leave a 360 px phone's title
  about 70 px. The Tracker's toggle stays out, being the one a question sends the owner to. A mouse,
  and any window 640 px or wider, keep the row; the menu's labels reuse catalog strings. Tests:
  `ChatView.fork.browser.test.tsx`, "… phone's touch screen the header's toggles are 44 px targets, clear of the title"
  (360, 412 and 639 px), "on a phone's touch screen the header's menu opens the thread details and
  closes", "on a phone's touch screen the header's menu opens the terminal, closes, …" (the Terminal item is `closeOnClick`, which Base UI's checkbox items are not by default),
  "… a theme leaves the header's menu button as plain as the toggle beside it" (at rest, open, closed again),
  "with no project, the header's menu offers no terminal", and "… the header keeps its toggles as they are" (a mouse in the desktop and in a phone-width window,
  an upright iPad's touch screen, a 640 px touch screen).
- **The title beside the origin chip.** The owner (2026-12-29), of the thread title's menu: "That menu
  is missing when the chip 'From T3 Code · <machine>' is there". The chip never shrank, so in a
  phone's row it took all the room and the title was 0 px wide (19 px beside the right panel of a
  1000 px desktop window). Now the chip gives way (`chat/ThreadLinkOriginChip.tsx`): it leaves the title
  8rem of the row the two share, is cut short with "…" to fit, and is gone where under 4rem would be
  left of it, as on a phone held upright. And the title's part of the row is at least 7rem, not
  upstream's 2.5rem, so a long project name is what gets cut. Both go by the row's own width, not the
  pointer or the window, since a right panel narrows a desktop's row the same way; a row with room is
  as upstream has it. Under 640 px the chip also keeps clear of the header's toggles, out of its own
  width: at 600 px it stood 3 px from "More actions" on touch, and 9 px under a toggle with a mouse.
  Seams in `ChatHeader.tsx`: the import of `Badge`, which is the fork's chip under
  upstream's name, and `min-w-28` on the title's breadcrumb item. _Rejected:_ hiding the chip under
  640 px, which leaves the desktop's narrow row broken. Tests: `ChatHeader.fork.browser.test.tsx` (a
  phone's rows, a long project name, beside a right panel, a desktop's) and
  `ChatView.fork.browser.test.tsx`, "a tap on the title opens its menu in a thread from another machine"
  and "… 600 px wide the origin chip keeps clear of the header's toggles".
  Conflict guidance: if upstream uses `Badge` for something else in that file, import its own beside the
  chip; if upstream lets the chip shrink itself, drop ours.
- **A long press on Send.** The owner's default is Steer: "How can I queue a message instead of steer?
  … I still want to be able to do both" (2026-12-29). A finger held on Send for 500 ms does the opposite
  of the default, which on a desktop a modifier-click does. Upstream's phone app opens a menu of the two
  at a long press; here the button itself changes to the other action's icon and name (with a short
  buzz where the browser has one, so not on an iPhone or iPad) and the lift sends it. Sliding off, a
  scroll or the system's own gesture drops it. The browser's own long press counts as the hold where it
  comes first (Android's, after 400 ms, which leaves no click for the lift). Before the hold nothing is
  kept from the browser: a tap that drifts a few pixels over Send's edge is still its click. The lift is
  a click with the desktop's modifier on it (`chat/useSendHold.ts`), so it means what a modifier-click
  means. Where Send has no other action it carries no modifier, and a held Send is a plain Send that
  shows nothing else: with nothing running, a command that runs in the app, a turn that takes no
  steering, and an edited queued message, which a modifier-click would also steer into the turn. That is
  read at the lift, since a turn can end under the finger. Resume resumes. A disabled Send does nothing.
  The button that answers a question is not Send and is as upstream has it. A mouse and a pen change
  nothing. The browser's menu, text selection and iOS's callout are off on Send, and
  the keyboard stays as it was.
  The closed composer's Send (`chat/HoldSendButton.tsx`) takes a hold too, but upstream disables that
  button while a turn runs (`collapsedComposerPrimaryActionDisabled`), so there it matters only while a
  turn starts: over a running one, open the composer first.
  Seams: `ComposerPrimaryActions.tsx` (the `useSendHold` call, `sendHold.held` in `alternateModifier`,
  `sendHold.props` on the button, after its own `onPointerDown`, which the hook takes over and calls) and
  `ChatComposer.tsx` (the closed composer's `button` is `HoldSendButton`, with its `action`; its
  `onClick` sends a hold's click through `handleSubmitMessage`). Tests:
  `ComposerPrimaryActions.fork.browser.test.tsx`, with a finger's own events, and
  `ChatView.fork.browser.test.tsx`, "a long press on the %s composer's Send…" and the cases after it
  (the closed Send with a mouse and while disabled, an edited queued message, `/fork` and `/clear`).
  Device only: the buzz, when Android's long press comes and that it shows no menu, that iOS shows no
  callout, that the on-screen keyboard stays, and how 500 ms feels.
  Conflict guidance: if upstream adds a long press to its web Send, take it and drop ours. Keep
  `sendHold.props` after any `onPointerDown` on the button, and pass that handler to `useSendHold`.
- **Cite with a finger.** The owner (2026-12-29, Chrome on a Samsung S23 Ultra): "How to cite on phone".
  Not at all until then: upstream's bar over a selection (Cite, Ask in side chat, Read from here) waited
  for a `mouseup`, which a long press never sends, and Android's `contextmenu`, which comes before the
  selection, switched it off. Now, after a finger's press in the chat, the selection alone decides
  (`observeSelectionActions`, `lib/selectionActions.ts`): the bar shows once the finger is up and the
  selection has stood still for 250 ms, whichever of `contextmenu`, `pointercancel` and
  `selectionchange` comes first or not at all, and each change of the selection hides it until the new
  one stands still, since a dragged handle sends the page nothing else. A tap elsewhere ends it; a scroll and
  a resize (the keyboard's leaving) bring it back. A tap that stops a glide counts as a tap elsewhere: the
  page hears the same press and lift for both. Under a finger on one of its buttons the bar stays, though
  the tap drops the selection, the turn ends or the chat scrolls, or the button would be gone before its
  click; 250 ms after the lift it looks at the selection again. A hardware key (an iPad's) puts
  the keyboard's road back: Shift+Arrow shows the bar at once, and the menu key ends it. A hold on a link or
  a picture selects nothing, so it shows none.
  It stands 36 px below the selection, under the browser's handles; where the composer leaves no room
  there, 64 px above it, over the browser's own bar; else, or when the selection has scrolled under the
  composer, at the foot of the open chat. Its buttons are
  44 px (`forkTouch.css`). The box for a comment that opens after Cite stands by the quote; when the
  keyboard scrolls the quote away it stands on the composer, closed or open (`AssistantCitationChip.tsx`:
  a closed composer hides the pencil it stood on, and the box went with it; each placement asks anew, as a
  phone turned upright closes the composer under an open box). A mouse, its right click included, and a pen
  are as upstream has them.
  The file viewer's Quote and Comment go by the same observer and get the same. An HTML preview's
  selection is watched inside its frame by its own script, so there only the buttons' size changes.
  Seams: `lib/selectionActions.ts` (`touch`; `selectionChanged` without an event, as the turn's end calls
  it, places the bar again and hides nothing), `AssistantSelectionToolbar.tsx` (`composerInset`,
  `touch`); both take a finger's place from the fork's `lib/touchSelection.ts`; `MessagesTimeline.tsx` (passes the inset), `FileSelectionToolbar.tsx` (`touch`). Upstream has
  the same fault; since 7032 (#67488) a bar of its may cover the composer, so `composerInset` is taken from
  the chat's end and not from the bounds upstream passes. Nothing here leans on the fork, so the first and its tests could be offered there.
  Tests: `selectionActions.fork.browser.test.ts` (each order of events, a handle, a tap that drops the
  selection or does nothing, a scroll, a resize, a blur, a hardware key, a link, a mouse, a pen),
  `selectionActions.fork.test.ts` (a selection that fills the chat, or lies under the composer), `ChatView.fork.browser.test.tsx`, "a long press on a reply…" and the cases after it, with
  Chromium's own long press, and `ReadOnlySourcePreview.fork.browser.test.tsx`.
  Device only: Android's bar and handles over ours, their real size, and all of it on an iPad.
  Conflict guidance: if upstream shows its bar for a finger, take it and drop ours.
- **Enter on an Android phone.** The owner (2026-12-27, Brave on a Samsung): "Enter on the phone
  actually sends the text, the prompt, and doesn't add a new line." Upstream knows an on-screen
  keyboard's Enter by its empty `code`, or by a keyboard it sees open, which it misses on Android; a
  keyboard app that names a `code` gets past both (inferred from Chromium's source, not seen on the
  phone). So in an Android browser (`browserClientOs`), Enter with neither Ctrl nor Meta never
  sends, whatever its `code` (the fork's `androidEnter.ts`, asked in `composer-logic.ts`): the send
  button does. A Bluetooth keyboard there sends with Ctrl+Enter, which in an idle thread also goes
  to the next one, as `mod+Enter` does everywhere; Meta+Enter sends and stays, if the phone passes
  it to the page. In Chrome on Android ProseMirror drops every real Enter and replays one for a
  change in the text, which Ctrl+Enter does not make, so it did nothing at all; the editor now hands
  it to the key handlers itself, and leaves plain Enter to the replay, as handling that early
  corrupts a keyboard app's input (`handleDOMEvents.keydown`, `ComposerPromptEditorTiptap.tsx`). An
  iPad and a computer are as upstream has them: a real keyboard's Enter sends. Limits: "Desktop
  site" hides Android from the page, so upstream's rule alone holds there; a citation's comment
  field still takes Enter as done, and the guest page's message box (`GuestPage.tsx`) still sends on
  it. Tests: `composer-logic.fork.test.ts`, "on %s, Enter with a key code…" (an Android
  phone, an iPad's own keyboard); `ComposerPromptEditorTiptap.android.browser.test.tsx`, real key presses on
  ProseMirror's Android path. Device only: the phone's own keyboard, and a Bluetooth one.
- **The question card on a phone.** Under 480 px, at any pointer (`phone` in `QuestionPanel`), the
  card's head is one row of 44 px, T3's own question's (the owner, 2026-12-30: two rows take "screen
  real estate from an already small space"). Open: `Q4 · key words`. Closed: `Q4 · the question`;
  `Q4 · ✓ In draft · the question`, without the ✕, which does nothing then; or, open for three days,
  `Q4 · Stale: drop or keep?`. The rest stands in the open card: One-way and "stale?" beside Blocks,
  the Tracker's button on the Context line, and in a foot, drawn only when it holds one, Yes to all,
  Drop, Keep, the pager (last, so Next stays under the finger) and, with no Context, the Tracker's
  button. At 360 px a stale one of several without Context needs a second line there. From 480 px up
  a mouse's card is as it was. A finger's row is the Mac's, 44 px tall, closed without Yes to all,
  and the card's own width decides, in CSS (`NARROW_CARD_GONE`): too narrow, as on an upright iPad
  beside the sidebar, the key words of a stale question, or of one of several, go, a closed stale
  one's arrows, and, beside Drop and Keep or "In draft", One-way; the open card has the notes beside
  Blocks. Known cuts, on a finger's open card, stale and one of several: its label under about 477
  px (a screen of 480 to 550 px) and, in the draft too, a few px of One-way from 584 to about 600
  px.
  - The card's toggle covers its whole row under its controls ("Questions and decisions", Display), so
    a control over the label answers a tap meant to close the card: at 412 px that once added every
    pick, as the label lay under Yes to all. No control lies over the row's words, which clip first.
  - The open card's foot, or its last answer, stands where the closed row was: a double tap's second
    tap dropped the question, or drafted every pick. A finger's press that begins within
    `OPENING_MS` of the opening does nothing there; a mouse and a key act at once.
  - The answers (`OPTION_ROW`) and every control take 44 px of a finger. A Tracker question's buttons
    wrap on a phone, the second line 16 px on: Dismiss took half of Not a decision.
  - Tests: `ThreadDecisions.question-panel.browser.test.tsx`, "at $size.width px the card's head is
    one row clear of its controls ($state)" and the cases after it.
- **Settings on a phone.** The owner (2026-12-27), of settings on their phone: "It is very hard to
  read on a phone". Below md (768 px) upstream keeps its nav beside the page as an icon rail; with
  names under the icons (this fork's first try) it took a quarter of a phone. Below md, at any
  pointer, `/settings` is now a page of its own, the list of sections with the search on top
  (`SettingsSidebarNav`'s `listShown`), and a section opens over it on the whole width:
  - `redirectSettingsEntry` leaves `/settings` alone there; `/settings#<setting>` still goes to the
    page that holds it. A window widened over the list goes to General,
    with the machine or project last chosen.
  - What the page adds for the list is in `SettingsListPage.tsx`: `_chat.settings.tsx` calls its hook,
    draws its two components, hands the hook's answer to the nav, and has `SettingsScopeBoundary` answer at
    once for the list: its notes of a project or machine that is gone would else stand under it.
  - A section is pushed over the list, so Back returns to it; the header's arrow
    (`useBackToSettingsList`, `settingsList.ts`) goes back to the list's own entry, or replaces a
    section that a link opened. The arrow stands for the breadcrumb's "Settings /". What each
    history entry showed is kept in session storage (`noteSettingsEntry`, called for every move in
    the history by `startMainAppLocationTracking`), since a reload keeps the history and a rotated phone turns the
    list's entry into General's. Known limits: after a reload, the close button still leaves the
    list one Back away, since upstream's own record of the page under settings is not kept; and a
    new page loaded in the same tab (a typed address) counts its entries from 0 over the old record,
    so after going back past that load the arrow can step to the wrong page. A reload on
    the list also forgets the scope the last section had.
  - The machine or project chosen in a section goes with the next section opened from the list
    (`sectionScope`): the list's own entry is older than the choice.
  - Opening a section moves the focus to it, and coming back moves it to the section's row, for a
    keyboard or a screen reader: what had it is hidden or gone. A setting opened from the search
    keeps the focus it was given, since its highlight ends with it.
  - The nav is hidden by visibility on a section's page, so the list keeps its scroll place. The
    search shortcuts (`/`, Cmd+F) still open it over the page; upstream's search icon went with the
    rail, so Escape returns focus to what had it when the shortcut was pressed.
  - Text is a size up: `forkTouch.css` sets Tailwind's `--text-sm` and `--text-xs` to 16 and 14 px
    below md on the page's two areas (`data-workspace-area`), which every settings page reads. `text-2xs`
    is inlined by the theme and has a rule of its own there, as the header's margin has. Text in a dialog
    or menu opened from settings sits outside and keeps its size.
  - `SettingsRow` puts a switch beside the setting's name below md; a select, an input or a button
    keeps the line of its own.
  - `EnvironmentRow` wraps its name and the line under it, so a machine's state, Routes and
    Permissions are never cut. "Linked environments" says at every width that they are what agents
    can work on, not this app's own connections.

  Tests: `ChatView.fork.browser.test.tsx` ("on a phone settings opens on its list…", "on a phone the
  arrow finds the list the app started on…", "on a phone the machine chosen in one section…", "on a
  phone 'All' chosen in a section…", "a setting found from the phone's list…", "Escape on the
  phone's settings list…", "on a phone a section opened by a link…", "on a small phone a saved
  machine's row…", "on a phone the settings list says nothing…", "on a phone a settings page's smallest
  text…", "settings opens on General with its sections beside it on the desktop…"),
  `SettingsSidebarNav.composition.fork.browser.test.tsx` ("the settings nav shows each section's name
  whole", "a search on the phone's list…", "a second tap on the phone's list…", "on the phone's list
  an MCP warning…", "beside a section, a click keeps…"), upstream's `SettingsSidebarNav.composition.browser.test.tsx` (its two compact-search tests
  open the search by its shortcut), `EnvironmentRow.browser.test.tsx` and
  `settingsList.test.ts` (the record over a reload).

- **Workflows in the phone's sidebar.** The page's one way in was "Open workflows" in the command
  palette, which opens by a shortcut a phone does not have. Below md the sidebar's footer has a
  Workflows button while a connected machine has workflows on (`sidebar/ForkUtilityItems.tsx`), unless it is
  hidden ("Navigation entries"); wider, the
  footer is as before, since its row is full at the narrowest sidebar. Below sm the page's top bar
  (`WorkflowsPage.tsx`) has a second row, for the server and "Needs you" / "All runs": in one row
  "All runs" was cut and Definitions was off the screen. Tests:
  `ChatView.fork.browser.test.tsx`, "on a phone the sidebar opens Workflows…" and "the sidebar has no
  Workflows link on…".
- **Every main screen at phone size.** The owner's ask (2026-12-29): each main screen photographed at
  phone size, with long names, before each build. `apps/web/test/phoneScreens.tsx` lists the screens;
  each is drawn 360, 412 and 820 px wide (the linked thread's chip also at 600, and at 1180 beside the
  open panel), with a touch pointer, with ordinary names and with long ones. They are always drawn in
  Inter, on every machine: the owner's Android phone shows the app in it (`appearanceFonts.ts`'s stack
  has Apple's font first, and that phone has none), and a Mac and GitHub's Linux then differ by 2 px at
  most: Linux rounds each text down, so a floor is what it measures.
  An iPad shows Apple's font, and is measured in Inter too.
  - _The rules_ (`phoneRules.ts`) need no old picture. Each control a screen promises is there, whole
    inside what scrolls it, and not covered at its middle, and a tap on the middle of any other control hits that
    control; a finger has 44 px of it (not asked while the
    fold cuts what the finger should have, and scrolling would show it); the name in it that
    a screen promises keeps its least width, over all its lines; controls and chips side by side keep 4
    px between them, and no chip lies under a button; nothing scrolls sideways. 4 px is the least the
    screens had when this was written. What is drawn counts, not the box: a chip or a text from its edge,
    an icon-only button from its box, or from its icon when both neighbours are icons. The rules run with
    the web tests on every push (`phoneScreens1.fork.browser.test.tsx` and `phoneScreens2…`);
    `phoneRules.fork.browser.test.ts` breaks each rule on a page of its own, one step past its limit, and
    steps outside each kind of exception, since the screens would also pass a rule that finds nothing.
  - _Settings._ Our version has 40 characters where upstream's has 28, and on a phone it ran past its card
    and made About scroll sideways (seen on the owner's phone). `VersionTitle.tsx` lets it wrap,
    after a dot and never inside a number (`forkVersion.tsx`), so it can be read whole and tapped on either
    line; a wide screen shows it as upstream does. That rule covers About alone, with the notes of
    `RunningAppNote.tsx`: Connections, the environments map and the triage page show a server's version
    as upstream does. The
    screens' build has a version of that length (`longVersion.ts`), and About is one of them. Every other
    section is opened once, 360 px wide with long names, for the sideways rule alone (`phoneCheck.ts`):
    more rules there would mostly judge upstream's rows. `UNSEEN` names the one that reaches past a box
    of its own out of sight. Secrets is left out: without a server flag its address opens General.
  - _A new screen_ is one entry in `PHONE_SCREENS`: what its thread holds, how to open it, and what it
    `promises`. A control under 44 px by design goes into `SMALL` with its reason, the width it starts
    at (`from`) and the screen that has it at its smallest (`at`): a floor over 2 px under what that
    screen has fails, and so does an entry the screen no longer needs.
  - _In an upgrade,_ a failure names the screen, width, names and control. Correct
    the screen where the merge broke it. A control upstream renamed or moved is a change to the entry. A fault is corrected, or it becomes an entry with its reason in `SMALL` or `CLOSER`; a rule
    is never loosened to pass.
  - _Not seen:_ Safari, a real keyboard (the window is only made shorter), Apple's font (an iPad's), text
    cut inside a control that promises no `name`, and any screen or state not on the list.
- **Maskable icon and Apple tags.** The manifest offered only `purpose: any` icons, so Android put
  the icon on a white plate. `assets/fork/tundra-maskable.svg` is the Peak for a launcher's mask:
  the sky fills the square and the peak is scaled (0.66) into the safe zone, the centred circle of
  80% of the width; its 512 px render (`rsvg-convert -w 512 -h 512`) is
  `assets/fork/tundra-web-maskable-512x512.png`, a `fork*` key in `scripts/lib/brand-assets.ts` that
  the production brand copies to `icon-maskable-512x512.png` like the other web icons. Development and
  nightly reuse their own 512 icon there (`apps/web/public/icon-maskable-512x512.png` is the
  development copy), since only the fork draws a maskable one; `scripts/export-brand-icons.ts`
  is untouched, as it never renders the fork's icons. `index.html` gains `mobile-web-app-capable`,
  `apple-mobile-web-app-capable`, `-title` (Tundra) and `-status-bar-style` (`default`: a
  `black-translucent` bar draws its clock white over the page, unreadable on the light theme). Tests:
  `branding.tundra.test.ts`, "offers launchers a maskable icon and Safari the Home Screen app tags",
  and `branding.tundra.browser.test.ts`, "the maskable icon fills its square and keeps the Peak
  inside the safe zone" (reads its pixels). Device only: each launcher's mask, and how Safari draws
  the status bar over the page.

### Phone alerts

The owner's ask (2026-12-24): with Tundra closed on the Android phone or the iPad, an alert arrives
when a thread waits for an answer, waits for an approval, or failed, and a tap opens that thread;
"finished" exists and is off until turned on. The road is the web app installed from Chrome or
Safari, so the alerts are Web Push from the fork's own server: no upstream relay, no Firebase, no
paid account. The lead's ruling on the plan (2026-12-24) and on review round 1 (2026-12-25)
settled the choices below; round 1's rule: an alert that never comes is the worst fault, a
needless one the second.

- **The sender** (`apps/server/src/push/webPush.ts`): RFC 8291 encryption (aes128gcm, one record)
  and an RFC 8292 VAPID token, on Node's `crypto`. _Rejected:_ the `web-push` package (its own
  `https.request` and five transitive packages, and the address rules below need our own request).
  RFC 8291 Appendix A's vector pins the encryption byte for byte.
- **Where it posts:** a subscription's address comes from a client, so `refusePushEndpoint` allows
  only HTTPS, port 443, no user info, and a host on `PUSH_SERVICE_HOSTS` (Google, Apple, Mozilla,
  Windows; `*.` matches a subdomain, never the bare name). The request goes through
  `FetchHttpClient` with `redirect: "manual"` (a 3xx is a failure), no trace headers
  (`TracerPropagationEnabled` false) and no span (`TracerDisabledWhen`), so the address is in no
  span; a failure's reason names no address either, since it is logged and sent back. _Rejected:_
  a private-address DNS check (the ruling: with a fixed host list and a checked certificate it
  guards a state the list rules out). Google has two hosts: stable Chrome subscribes at
  `fcm.googleapis.com`, every other channel at `jmt17.google.com` until Chromium turns
  `kPushMessagingGcmEndpointWebpushPath` on (`push_messaging_utils.cc`); drop this host then. It was
  missing at first, and the owner's phone, on Chrome beta 161, was refused (2026-12-28). _Rejected:_ `*.google.com` (a browser could then name any Google
  host). Known limit: the settings row says "Not reachable" for a server that answered and refused
  too; the reason is only in the server's trace.
- **`sub`:** `VAPID_SUBJECT`, `mailto:alerts@example.com`, a reserved address (RFC 2606), names no
  one. RFC 8292 §2.1 makes it optional (a `mailto:` or `https:` URI). It was
  `mailto:alerts@tundra.invalid` until the owner's first iPad got no alert (2027-01-01): Apple
  answers 403 `BadJwtToken` to `.invalid`, `.test` and `localhost`, and takes `example.com`;
  Google's two hosts answered the same to all of them. The tests' stand-in for Apple's service
  refuses those contacts too (webPush.test.ts has the list).
- **Answers:** 2xx sent; 404 and 410 gone (the row goes); 403 refused: the rows made with another
  server key go (the push service will never take them), one made with this key stays and is
  logged; the one word Apple gives with a refusal (`BadJwtToken`) is logged and sent back with it; a network error, a 10 s timeout, 429 or 5xx is tried again after 2, 4, 8, 16 and 32 s
  (past a minute: a Mac that just woke has no network yet); any other answer is final. `Topic` (a
  hash of the thread, at most 32 base64url characters) makes the push service replace an alert not
  yet delivered instead of stacking it. TTL one day, urgency high.
- **What alerts** (`push/PhoneAlerts.ts`):
  - **Waits** (`consider`, for every `run.updated`, `runtime-request.updated`, `subagent.updated`,
    `provider-thread.updated` and `turn-item.updated` that `turnItemCanChangeUserWait` passes, as
    upstream's relay filters it): upstream's `projectThreadAwarenessV2` sorts the thread; waiting
    for input is "answer", for an approval "approval", keyed by the request or a background task's
    mark. A secret card and a link card are such requests (`userOnly`), written only as
    `turn-item.updated`. A subagent's or side chat's request alerts on, and opens, the top-level
    thread.
  - **Questions** (`considerQuestions`): from the Tracker's rows as they appear, not from a run's
    end: `ThreadDecisions.changed` names every thread whose rows changed, and the alerts read
    `snapshot` and alert each open question not alerted yet, keyed `q:<label>:<source message>`.
    That holds mid-run, while background work holds the run open, and after another run started.
    Questions asked together settle 5 s (`QUESTION_SETTLE_MS`) and make one alert: the first one's
    label, key words, whole text and choices (a line each), and how many more. The hub slides at 256
    and is lost on a restart, so a run's end and the start-up catch-up look at the thread's questions too. The alerts never call
    `sync`.
  - **Results** (`consider` at a run's end): "failed" and "finished" wait 30 s (`RESULT_WAIT_MS`),
    and say nothing if the thread ran again by then (an automatic retry, an account switch, an
    answer from the Mac). "Finished" is silent when a question asked since the run was requested
    (`orchestration_v2_projection_runs.requested_at`) is open: its question alerts on its own.
- **Whose threads:** results and questions only for the owner's own threads (listed, no
  `delegatedFrom`, not archived; `projectThreadAwarenessV2` gives no result for a subagent, a
  workflow step or a delegated task); a result inside a snooze, and a question while snoozed, alert
  nothing. There is no other mute. Nothing reaches a device from before its subscription's
  `created_at`, and "finished" only a device that turned it on.
- **Once, and held while the owner is at Tundra:** keys and rows are read first (a failed read
  loses nothing; rows without a key is a warning), then each key is recorded in `fork_push_alerts`
  in one transaction before any POST, so a restart or a second event sends nothing again. While any
  device is in use, every alert, for every thread, is held: the app shows waiting threads itself
  while it is in use, and the phone is for when the owner has left. "In use" is a lease (round 2's
  ruling: a stream ends only when someone closes it, a lease unless someone renews it): the device
  calls `phoneAlerts.inUse` (operate scope) on every connected server at once when the use begins,
  then every 30 s, and the server holds until 45 s after the last one from any device
  (`IN_USE_LEASE_MS`). Nothing is sent when the use ends, so a dead socket, a shut lid, a reload, a
  network change and a killed app need no line of their own, and a reconnect inside 45 s sends
  nothing. The server starts as if one had just come: nothing goes out in its first 45 s.
- **Seen** travels on the same call: the thread whose chat got a deliberate input (a key, press,
  touch or wheel inside `data-phone-alerts-chat`: the chat canvas, with its messages, question card
  and composer, one attribute in `ChatView.tsx` that holds that thread's environment and id), and when, converted to that server's clock (`toServerClock`). The input
  belongs to the thread whose chat it landed in: a side chat, a subagent or a workflow's thread
  counts for itself or, with no attribute, for nothing, never for its parent. The server takes the
  earlier of that moment and its own now, and records each key of that thread held up to it, in one
  transaction; a key held again keeps its first time. A pointer move, a modifier key or a key held
  with meta or ctrl, the sidebar, the terminal and the click that leaves the thread only extend the
  use. A seen goes to its own server at once, at most every 2 s; the one still pending goes on a
  change of thread, and when Tundra is hidden, in one last call that renews nothing
  (`active: false`).
- **Held keys outlive the server:** `fork_push_held` (thread, source, key, kind, when). The release
  reads it, and so does the start, after its 45 s, whatever the age; the 15-minute catch-up stays
  for what was never held. Held threads are released in the order first held, 16 at a time
  (`RELEASE_CONCURRENCY`).
- **The release** (`releaseThread`), for one thread, one alert at most per device:
  1. Read its held rows: these keys, and no others, are what this release ends.
  2. Decide each candidate as it stands now: the waits from the rows' sources (a child's wait counts
     only while it still stops this thread), the questions, and a result only for the run a held
     `run:<id>` names, if it is still the latest. A row of an earlier run decides nothing; the
     latest run keeps its own 30 s.
  3. One transaction records the keys of every candidate decided and deletes the rows read in 1; a
     key held meanwhile keeps its row (a tap opens the thread, where the rest stands).
  4. Drop every key that transaction found recorded: an alert before, or one going out at this
     moment, has it. A candidate with none left is out, so a wait that alerted before cannot win
     again.
  5. Per device, the first candidate left that it qualifies for (by when it turned alerts on, and
     "finished"): a wait, else the questions, else the result. An open question older than the
     phone does not swallow the failure after it.
  6. Then the POSTs, forked: one device's retries hold up no thread.

  A failed read or a missing push key records and deletes nothing. While rows remain the release is
  scheduled again after 30 s, doubling to 15 minutes (`RELEASE_RETRY_MIN_MS`, `RELEASE_RETRY_MAX_MS`),
  back to 30 s after one that worked; one warning per cause, not one per try. The schedule is free
  again before the release reads, so a key held during a release gets its own.

- **Questions newer than the device:** each device's question alert names, and counts in "+N
  more", only the questions asked after it turned alerts on.
- **Storage:** fork migration 016 (`fork_push_subscriptions` with the auth session that last sent
  it and the server key it was made with; `fork_push_alerts`, pruned past 30 days at start). 016
  was changed (the key column, the comments) in round 1, before any database ran it, as 007 was.
  The VAPID pair is the secret `fork-web-push-vapid`, made by the first `phoneAlerts.publicKey`
  call; `consider` returns at once while no subscription exists, so a server no device turned
  alerts on reads no key and makes none.
- **The subscription and the session.** The Mac Tundra is installed from gets a
  `browser-session-cookie` session from its pairing code (`EnvironmentAuth.createBrowserSession`):
  30 days from pairing, not renewed; pairing again replaces it and revokes the old one. A second
  Mac added in the app gets a `dpop-access-token` from a pairing link (`renewable`: the token lasts
  an hour, and each renewal moves the session row's expiry to 30 days ahead, the same session id).
  Upstream never deletes a session row, and a revoke sets `revoked_at` on an expired row too. So a
  subscription goes when its session is revoked or gone (a device removed in Settings, `t3 auth
  session revoke`, a replacement), and when it was not sent again for 30 days
  (`SUBSCRIPTION_MAX_IDLE_MS`); a session that merely ran out keeps it. The client sends its
  subscription again on every start and each time a server (re)connects, so a new session takes
  it over. `test` and `unsubscribe` act only on the caller's own row.
- **Restart:** `listen` prunes old keys, then considers every thread the awareness snapshot gives
  for runs that ended in the last 15 minutes (`CATCH_UP_MS`), waits and questions alike. A failed
  event stream starts again from the last event it handled, after 1 s, doubling to a minute.
- **The device's side** (`apps/web/src/pushAlerts/`): `public/sw.js` is one service worker
  registered once per server, scope `/push/<environmentId>/`, each registration subscribed with
  that server's key (a subscription belongs to a registration, not to an address: two
  registrations with two keys on one origin gave two endpoints in Chromium, 2026-12-24). No fetch
  handler. Each opening also calls `update()` (`registerWorker`): `register()` keeps the worker it
  finds, and no page opens inside that scope, so a new `sw.js` otherwise reached a device only after
  a push more than a day after its last look. A push always shows an alert (WebKit revokes a
  subscription whose pushes show nothing), titled with the thread (cut at 120 characters) and worded
  from `kind` in the app's language (the page stores its words in Cache Storage, `/push/copy.json`;
  English otherwise), a question by its own words (below), tag per thread with `renotify`, its
  kind's own mark as `badge` (next item). A tap posts the thread to an open Tundra window
  (`matchAll` with `includeUncontrolled`), which navigates and is focused; with none open it opens
  the route.
- **Its own marks** (the owner, 2026-12-30: Chrome's bell in Android's status bar "kind of can mean a
  reminder"): `BADGE_OF_KIND` in `sw.js` gives a question and an answer, an approval, a failed and a
  finished run a mark each, and anything else Tundra's peak. They are `data:` in the worker, as Chrome
  fetches a badge when the alert comes and shows its bell for one it cannot reach (the phone off
  Tailscale). An `img-src` rule on `sw.js` would have to allow `data:`; it is served with none.
  Sources: `assets/fork/tundra-alert-*.svg`; redraw with `rsvg-convert -w 96 -h 96`, paste as base64
  (here in a palette of white at 16 alphas, 3.6 KB for the five, 9 KB as drawn).
- **The whole question** (the owner, 2026-12-27: "Show everything", for every server, the work Mac's
  included; before, the label and key words alone). It may hold words no outside service may read,
  which rests on the encryption above: the push service gets the device's address, the topic (a
  hash), the VAPID token, the size and the time. `fitQuestion` cuts the question's text alone, on a
  whole character, to what one push holds (`MAX_PUSH_PLAINTEXT`); the choices come last, so a cut
  drops them first. `detail` still goes along, for a worker from an older server, and a push with no
  `question`, from an older server, is worded as before. `detail` is cut at 120 characters, since a
  reply's key words have no limit of their own and would push the body past what is taken.
  _Left out:_ the agent's pick and each choice's detail (one tap away), and the words of a provider's own question card ("answer"): the
  thread's awareness row does not carry them. The official app's alerts are another road, through
  T3's relay, which reads the thread's and the project's names (never the question): "Publish agent
  activity" turns it on.
- **No withdraw push** (Chrome may show its own "updated in the background" notice for a push that
  shows nothing). A thread's alerts close when it is shown on this device while in use; on every
  start and return
  to the front Tundra closes alerts whose thread was visited since (on any device), is gone or
  archived, or whose own request was answered (`isStaleAlert`; a child's approval or a background
  task's wait, `waitsOn: "other"`, stands until visited).
- **Turning it on** (Settings → Notifications, "Alerts on this device", on a touch screen or in an
  installed web app only; never in the desktop app): the tap asks for permission, then
  `syncSubscription` registers, subscribes and calls `phoneAlerts.subscribe` on every connected
  server; a server in the catalog not connected (a Mac asleep) is named "Not reachable" and
  subscribed when it connects. "Also when a run finishes" (off) and "Send a test alert" (which says
  which servers sent it, and when none has this device) follow. The switch is per device
  (`localStorage` `t3code:fork:phone-alerts`).
- **"Turn off alerts on my other devices"** (Settings → Notifications, shown in the desktop app
  too, while a server holds a subscription to remove; it names no number, since one phone has a
  subscription with each server and no server can tell which rows are one phone): one RPC,
  `phoneAlerts.others` (operate scope, as `test`), counts and then deletes every subscription on
  each connected server but the caller's own (its endpoint, sent by its own session); a device
  with none (the desktop app, a browser) clears them all. The toast says how many went and names a
  server that did not answer; the row is counted again after a press, and stays while a connected
  server refused or did not answer, to press again. With nothing removed and a server failing,
  the title says no server answered. A failed read of this device's own subscription skips that
  server, counted as unanswered, so the button never removes this device. A device still paired turns its alerts back on at its next start, as
  the row says; a lost phone whose session is live is removed in Sharing & access, as the row
  points. _Rejected:_ a list of devices with alerts on, each with Remove (the lead, round 1, Q1):
  it needs device names, a row each and its own states, for something that happens once in years.
- **In use** (`isLooking`), one rule for every device: Tundra on screen, and a key, press, touch
  or wheel, or a pointer move, in the last 2 minutes; never a `scroll`, which a streaming reply
  makes by code and Chromium marks trusted, nor an event a script dispatches, nor a move that left
  the pointer where it was: WebKit 26.4 (Playwright's) sent 21 trusted `pointermove`s for 20
  scrolls by code under a resting pointer, all at one screen position; with the guard none counted.
  A last input in the future (a clock set back) counts as none.
- **Limits:** a subscription the browser replaces by itself (no `pushsubscriptionchange` handler)
  is sent again only at the next start; a tap with no Tundra window open loads the address Tundra
  was installed from, so an alert from the other Mac opens nothing while that one sleeps; "finished"
  can come before its run's question when the Tracker reads the reply more than 30 s after the run
  ended. Codex emits the last agent message, whole, before `turn.terminal` (`CodexAdapter.ts`, the
  `turn/completed` handler), so the Tracker does not wait on a streaming reply there. A phone whose
  session ran out is not listed in Settings → Sharing & access (upstream lists unexpired sessions
  only), so only `t3 auth session revoke` or the 30-day limit ends its alerts. An agent that drives a browser on the live Tundra (through
  its debugging protocol) sends trusted events, so it counts as a person for 2 minutes after its
  last action. A key held at the very end of a lease can reach a second release a moment later, as
  its own alert. A crash between the release's transaction and its POSTs, or between a direct
  alert's record and its POST, loses what was recorded and not yet posted. A window popped out of
  Tundra does not count as in use. After a reload the page is not in use until its next input. A
  server whose clock is set back holds alerts for that long.
- **Tests:** `webPush.test.ts` (the vector; the stand-in push service, `push/testkit/
  standInPushService.ts`, as `FetchHttpClient.Fetch`, checks the ES256 token, decrypts the body,
  and asserts no trace headers; retries and a reason without an address; gone; no redirect; the
  host list); `PhoneAlerts.test.ts` (the whole question with its choices, none of it in the
  address, headers or body the push service receives; the exact header names and Topic; a cut on a
  whole character, and none at an exact fit of 4096 bytes; long key words;
  every kind, the cards and the events that carry them, the
  turn-item filter, questions mid-run and together, whose threads, finished beside a question,
  failed and a retry, the lease held, renewed, run out and at start, seen before and after its
  moment, a seen ahead of the server's now, a key held again, a seen elsewhere, each step of the
  release (a wait alerted before beside a new question, rows deleted with nothing to send, an
  earlier run's row, an old question beside a failure, a question held while a send retries, a key
  held during a release, a child's wait that moved), a failed read and a missing key retried with
  backoff and one warning, a child's wait from its source, a 40-minute hold across a restart,
  twenty threads with one device failing, once across
  a restart, 410, 403 with an old key, retries, revoked / gone / ran out / idle 30 days, the
  refusals, a missing key, nothing older, snooze, own device only, the listener starting again,
  the catch-up, and every `phoneAlerts.*` RPC through `phoneAlertsWsHandlers` against the real
  service); `PhoneAlertsStore.test.ts` (on a file database behind the writer worker: two racing
  `record`s never split their keys, a read beside `seen` never finds a key neither held nor
  recorded, a release ends only the rows it read, held threads in the order first held);
  `ThreadDecisions.test.ts` "phone alerts announce a question an agent asks mid-run,
  from the Tracker's own rows" (the real Tracker and its hub); `RpcAuthorization.fork.test.ts`
  (`inUse` and `others` need operate scope); `http.fork.test.ts` (the server serves `sw.js` as
  JavaScript, revalidated); `phoneAlerts.logic.test.ts` (in use, the clock set back, the pointer
  guard, scopes, keys, the row's visibility, `syncSubscription`, `isStaleAlert`);
  `phoneAlerts.browser.test.ts` (the real `startPhoneAlerts` with a thread route, fake servers and
  fake timers: in use at once, renewed at 30 s, ended 2 minutes after the last input, a chat input
  as seen in the server's clock and a sidebar one not, another thread's chat for itself, a modifier,
  a shortcut and a hover not seen, the pending seen on a thread change, a server that connects in
  and after use, hidden sends a last seen; the listener's pointer guard on trusted moves;
  `closeStaleAlerts`; a look for a newer worker at each registration, never waited for, warned of when it fails; the endpoint "my other devices" sends; a redundant worker; on and off);
  `PhoneAlertsSettings.browser.test.tsx` (no number, counted again, the three toast titles);
  `ChatView.fork.browser.test.tsx` "tells the server a press in the chat is a seen of the thread it
  shows" (the real chat and the app's own presence); `serviceWorker.test.ts` (the real
  `sw.js`, each kind's mark included, in full Chromium with
  `--disable-features=NativeNotifications,SystemNotifications`, without which Chrome on macOS posts each alert to the system's Notification Center).
- **Whether a push service takes the token** is asked without a device: POST to its host with
  throwaway keys and a made-up address. Apple answers 400 `BadWebPushToken` and Google 410 once the
  token is good, 403 before.
- **Only a real device shows:** the iPad's permission prompt from the Home Screen app, the mark in Android's status bar, a tap opening Tundra with no window open, and
  delivery while the phone dozes.
- **Seams in upstream files:** `ws.ts` (the service, and `phoneAlertsWsHandlers`, which `layerWsRpc` spreads), `server.ts` (the layer,
  merged with ThreadDecisions', and the listener), `RpcInstrumentation.ts`, `rpc.ts`,
  `clientRpcPermissions.ts`, `packages/contracts/package.json`; `AppRoot.tsx`, `SettingsPanels.tsx`,
  `settingsSearch.ts`,
  `packages/client-runtime/src/state/server.ts`, and `ChatView.tsx` (one `data-phone-alerts-chat`
  attribute holding the thread's key). The fork's own seam:
  `ThreadDecisions.changed`.

### Early resume on room

A thread a usage limit stopped, armed to resume (`autoResumeLimitedThreads`), resumes as soon as the
account now signed in for its provider has room, not only at the reset it was stopped with. The
owner's accounts are switched outside T3 within minutes of a limit; the reset is hours away.

- One answer to "has room": `DelegateLaunches.roomSince(instance, model, since, cwd)` returns the login's
  key (the instance's binding with the email, profile and workspace id of the login its complete
  report names) or nothing; a login switched under one instance is another key. A report that names
  a field it lacked before (a workspace id, say) is a new key too, one extra try; a report with no
  email, profile or workspace id shares the binding's own key. Yes needs a complete usage report
  (not partial, windows present, none unavailable) of the login signed in now (`accountSnapshots`
  keeps only that login's reports), checked after the stop; no exhausted window for the model in it
  or in any newer report, a running thread's partial one included (`exhaustedUsageWindow`, so an
  account limit and a model's own both count); a status other than `unauthenticated` (a usage read
  alone can leave `unknown`); and no hold left on the account or the model (read from the account
  itself: `quotaBlocks` names only the holds a new delegate would wait out, five minutes at most, and
  no Claude account). Anything else is no. A new login is not room: it can be full too.
- A folder whose settings carry a Claude token of its own has no room before its reset: its turns run on
  that token (`usageLimitKeyForCwd`), no usage check reads it, and a refusal there would hold the machine
  login's other threads for 30 minutes. `cwd` is the thread's checkout, else its project's folder, from the
  candidates query. Such a thread still counts as waiting, so the machine login's usage is read every
  5 minutes for it.
- Through a hub (a login with an endpoint) a refusal holds that one model, and an open usage report does
  not lift it: only the hub naming an open route, a finished turn on that model, another login or the
  reset does (read in the code, not tried on a hub).
- `UsageLimitRecoveryWorker` asks it for each armed thread before its reset (`earlyResumeSince` in
  the fork's `earlyResume.ts` says which), with the thread's own model. The candidates query passes
  `includePendingResumes`, or no armed thread is seen before its reset. An early resume has its
  own command id (`limit-early:`), so its refused receipt cannot refuse the resume at the reset.
- Pacing, in memory, by the login's key: the first early resume goes alone for a minute (again
  after ten minutes with no start), then one every 10 s; only a dispatch that started a run takes
  the slot, and a thread whose early dispatch failed waits 15 minutes. An early run limited again
  within 10 minutes of its start was refused: that login gets no early resume for 30 minutes from
  the stop, a fixed wait. A login that refuses all night costs one thread one try each half hour
  until its reset. A run limited later than that was no refusal and marks nothing. Another login
  is another key and is free at once. A restart forgets the marks: one more try per login. A
  room check that fails reads as no room; the thread keeps its reset.
- An early resume refused with no reset named keeps its source run's reset while that is ahead of
  the refusal (`usageLimitRecoveryResetAt` in `packages/shared/src/orchestrationV2ThreadError.ts`),
  instead of the 2, 5, 15 minute retries that end in giving up. Refusals that ended before that
  reset spend none of those retries: one at the reset retries after 2 minutes however many early
  ones came before. `usageLimitContinuationChain` walks back to the run that began the chain,
  ending at a run seen twice (upstream stopped at four). The candidates query computes a refused
  continuation's retry time with that same function, so the decider and the query agree,
  remembered by the run's id (a pure function of a history a later run would change). Only a
  read that worked is remembered: a thread whose history does not read is left out of that sweep
  only, logged once per run, and the others go on. A thread row or failure item that does not
  decode, or a thread row that is not JSON at all (read as null in the query, so `json_extract`
  cannot fail the sweep), is left out the same way, and the other threads still restart. When the
  query reaches it, it is logged once with its thread's id until it reads again (upstream's #65251,
  in 6859, warns on every sweep). With auto-resume and snooze both off the query's own filters drop
  a thread row that is not JSON before the decode, so it is left out silently. A provider session
  whose payload is not JSON reads as no last error rather than failing the sweep, and a subagent whose
  parent's row is not JSON is a candidate like any other: only a parent that reads as settled or archived,
  or is deleted, holds it back (upstream's query fails there). Since 7085, as upstream
  has it (#66019): a thread with an earlier run or error whose payload is not JSON is left out too, logged
  once, since resuming reads them all; reads with `activeLimitsOnly` (which logins are limited) keep it.
  Where the damaged one is the latest run itself, or its latest error, the query drops the thread and
  nothing is logged. A cancelled run is never damaged so: an index of migration 084 reads the same field,
  and SQLite stores no such row. The query hands over only the thread's fields it needs (#69480).
- A resume the user asked for (`limitRecovery.explicitResume`) outlives a refused early resume, whatever
  reset the refusal names: none, the same, or another (a new login's own, a gateway's "in 1 h 2 m").
  The query and the decider ask one thing, whether the resume ended before the reset the thread was
  armed with (`endedBeforeReset`; in SQL in `refusedContinuation`). A limit after that reset is a new
  one, and the choice does not cover it. Upstream carries it only over its own timed retries, and never
  resumes a workflow step nobody asked to resume. Where the armed reset is itself a retry time (2, 5 or
  15 minutes after a refusal), an early resume refused before it keeps the choice for the reset that
  refusal names.
- Known limit, once per thread: a server before 7058 stored no `explicitResume`. A workflow step whose
  early resume it had already seen refused and armed again is read as armed by the server, so the
  user's choice is lost at the first start on 7058.
- Who looks while every thread is idle: the provider probes run only for a foreground client, so
  while a thread waits the worker calls `refreshUsageLimits(instance)` at most every 5 minutes.
  For Claude each call is a usage-only SDK probe (one process start and one usage request, no
  tokens) and, with usage access on, a reset-credits request (`ClaudeResetCredits`). Its wake
  time is the earliest of the reset, the next read, the next paced start and a refusal's end.
  `providers.streamChanges` also wakes it while a thread waits; after a change it sweeps for 10 s
  before it sleeps, since `DelegateLaunches` handles the same change on its own fiber.
- A snooze the arm set (ending at the reset) does not hold an early resume; one set by hand does.
- Known limit: the banner still says "Resumes {time}" with the reset time
  (`UsageLimitRecoveryBanner.tsx`); the thread can resume before it.
- **Tests:** `apps/server/src/orchestration-v2/DelegateLaunches.test.ts` (what is and is not room,
  and the login's key); `UsageLimitRecoveryWorker.fork.test.ts`, "earlyResumeSince" and "early resume
  when the account has room": pacing, the 30-minute hold after a refusal and what is no refusal,
  another login, the kept reset, a dispatch that dies, both snoozes, provider changes, the 5-minute
  read, and one test on the runtime's own wiring (`layerUsageLimitRecoveryWorker`), all through the
  real candidates query and decider. `ProjectionStore.fork.test.ts`, "a refused continuation's retry
  time" (read once per run, a given-up thread, a history that does not read, a thread row or
  failure item that does not decode, a row that is not JSON, a parent's that is not, and a thread that
  reads, then breaks again, a damaged earlier run, a cancelled run SQLite refuses to damage, and the
  query's plan);
  `packages/shared/src/orchestrationV2ThreadError.test.ts` (the kept reset and the retries).
  `apps/server/testkit/FakeProviderInstances.ts` registers instances for `accountSnapshots`;
  `makeMcpTestBaseLayer` now hands `providerRegistry` to the runtime and takes `providerInstances`.
- **Seams in upstream files:**
  - `apps/server/src/orchestration-v2/Orchestrator.ts`: the `usageLimitContinuationOfRunId`
    check in the message decider (no refusal before the reset; an arm's own snooze does not
    count), and one condition where `thread.metadata.update` carries `explicitResume`
    (`endedBeforeReset`).
  - `apps/server/src/orchestration-v2/ProjectionStore.ts`: the candidates' row type
    (`ForkLimitRecoveryRow`: `resumeModel`, `latestRunContinuationOfRunId` and `cwd`) and the service's
    `getLimitRecoveryCandidates` entry. The query and its loop are the fork's copy in
    `forkLimitRecoveryCandidates.ts`: refused continuations are timed by `usageLimitRecoveryResetAt`,
    not counted in SQL, and a damaged thread warns once. Upstream's own stays in place, unused, so git
    merges an edit to it without a word; `ProjectionStore.fork.test.ts` "upstream's candidates query is
    the one the fork's copy was made from" fails then, as it does on an edit to `LimitRecoveryThread`, the
    fields that query decodes: carry the change over, then take the new hash.
  - `packages/shared/src/orchestrationV2ThreadError.ts`: the kept reset and the chain's bound.
  - `apps/server/src/orchestration-v2/DelegateLaunches.ts`: `roomSince`, which reads
    `accountSnapshots`, `accountKey`, `launchKey`, `quotaDeadline`, `modelReset` and
    `exhaustedUsageWindow` as they are.
  - `apps/server/src/orchestration-v2/UsageLimitRecoveryWorker.ts`, which takes `limitRecoveryCommand`
    from the fork's `earlyResume.ts`: upstream's own (`usageLimitRecovery.ts`, untouched), and with room
    the resume it would send at the reset, under the id `limit-early:`. `Orchestrator.ts` takes
    `isArmSnooze` from there, by an import beside `threadGroups.ts`'s: right above the one of
    `usageLimitRecovery.ts`, which upstream changes, mergiraf kept that one twice.
  - `apps/server/src/orchestration-v2/runtimeLayer.ts`: `layerUsageLimitRecoveryWorker`, given
    the same `DelegateLaunches.layer` the run path observes through.
- **Conflict guidance:** if upstream restores a reset check in that decider branch, early resumes
  are refused silently and the arm stays; keep the exemption. If upstream changes
  `refusedContinuationRetryAt`'s steps, the kept reset still comes first. If upstream resumes on
  room itself, drop this.

### The catch-up page

The owner reads no replies and asks for status instead (2026-12-25, MAIN-285: "new things that could
speed up my flow"). One page answers it from stored data; it starts no agent turn and calls no model.

- **Where:** `/catch-up`, `mod+shift+u` (`catchUp.open`), "Open catch up" in the palette, an icon in the
  sidebar's footer (the phone's way in; it can be hidden, "Navigation entries"), and `t3code://catch-up` (`promptLinkAppPath`, the one gate the
  desktop's link handling asks). Upstream's app drops that link and passes on
  `t3code://threads/fork/catch-up`, which opens the page in both apps ("The official app").
- **One machine's page** (`catchUpMachine.ts`): this machine's (`localEnvironmentIdAtom`: the one that serves
  the app, or with Local environment off the desktop app's own service). The first connected machine stands in
  where there is none (the hosted app), while this one's connection is switched off, and until its threads
  have loaded once or were kept from before. One that only drops or retries stays, with "Not connected"; with
  no machine to show the page says so. The others are named as not counted.
- **`/` shows it only as the first address of a page load** (`launchesToCatchUp` in `lastShownThread.ts`;
  the lead's ruling, Q1). About 17 callers use `/` to mean "a fresh draft" (archive, delete, the wordmark),
  so every later visit still opens one. The page takes over where the draft would start, so the hosted
  app's and an empty workspace's own screens show as before. _Rejected:_ the page on every `/`.
  Upstream's scenarios that open `/` and wait for the composer (96 files in `scripts/scenarios`) meet
  the page instead; the fork runs none of them.
- **From what the client holds** (`catchUp.logic.ts`, no request): requests, failed runs and runs
  that ended on blocked tool calls, both until the owner opens the thread (the sidebar row's own rule,
  `resolveThreadListRowStatus`; a failure with no failed run to date it stays), unread replies and
  running threads from the thread list, workflow questions from `workflowsLive`, which
  "Workflow notifications" already subscribes. A request counts wherever its thread sits, settled or
  delegated from another machine too, since it stops an agent. A reply left unread by a quiet
  scheduled check is dated and compared with the mark by `lastResultAt`, not by the check's end.
- **From the server** (`catchUp.subscribe`, `apps/server/src/catchUp/`): what no client holds: the open
  questions of every thread, choices made without asking, questions the agent answered, merged pull requests,
  the start of each last reply (upstream's shell sends `latestVisibleMessage` as null, always). It listens and
  reads only while a page is open, settles changes for 500 ms and sends a reading only when it says something
  new. A reading that fails is logged, told to the page (`behind`) and tried again after 10 s, one retry at a
  time for each page, and lost events are listened for again: the stream never ends by itself. The page says
  it is not up to date, with the time of its last reading, while it is behind or not connected. Pull requests
  come from `getThreadsWithPullRequests`, whose index and decode cache upstream keeps; the Tracker's own
  readers of a question's row and of `Veto:` lines moved to `decisions/questionRows.ts`, so both pages say the
  same of one question.
- **Whose a question is:** `questionOwner` in `packages/contracts/src/catchUp.ts`; any other count of
  "questions for the owner" uses it. A question of a settled thread, or of a helper that ended, is not the
  owner's, and nothing is written: its row stays `open`, the Tracker shows it as before, and it comes back
  when the thread is unsettled or the helper runs again (the lead's ruling, Q2). That keeps "Stale
  questions" whole: only the agent's word or a press closes one. _Rejected:_ closing the row on settle.
- **"Since"** is one stored mark (fork migration 017, `fork_catch_up`), so the phone and the Mac agree.
  "I've seen this" stores the moment the page was read, not the press, so what came between stays; its Undo
  (10 s) puts the old mark back; a device showing an older mark is refused. With no mark: the owner's last
  own message before a gap of 4 hours in the last 3 days ("since your last break"), else a day ago.
- **The mark hides only what the page showed.** Some rows tell a time before this server learned of them: a
  choice is dated by its reply, which is read once its run ended, and a moved thread's rows keep their old
  times. So choices and answers carry `recorded_at` where that is later, and the mark compares with it; the
  page still shows the row's own time. GitHub tells when a pull request merged, not when it was read as
  merged, so the mark keeps the merges its reading knew of the last 3 days (`merges`), and one it did not
  know still shows once. _Rejected:_ the time of the pull request's last reading, which moves each time it
  is read and would bring back what was seen.
- **Answered while its agent still works:** the Tracker reads a message sent during a run once that run ends,
  so the question's row stays `open` until then. The page and the check before a send count it as answered
  already (`stillWaiting` in `questionRows.ts`): the owner's messages the Tracker has not read yet, by its own
  rules for an explicit answer (`closingFor`). Nothing is closed early. So a question answered on another
  device, or typed in its thread, leaves the page about a second later, and no second answer goes out. That
  holds for an answer those rules read. Three ceilings, all the Tracker's own, leave the question on the page
  and let a second answer go out: an option they do not read as one ("Keep both?", 2 of 1,079 options asked so
  far); an answer typed without its label ("use Postgres"), which only the judge reads, once the run ended;
  and an answer on the agent's own card, which also counts once the run ended.
- **Acting:** a press names what it chose, and the server writes the message from its own row
  (`catchUpAnswerMessage`, `catchUpWrongMessage`); a choice the question does not offer is refused.
  `catchUp.send` takes no text, since it needs only `orchestration:operate`: with free text it was a way to
  send `/logout` without `providers:manage`. `RpcAuthorization` still asks for that scope if any of its fields
  says so. An answer button sends `Q7: <option>` to the question's thread, the text the Tracker's own button
  writes, so the Tracker closes it as if typed. "Wrong" shows its message first (`catchUpWrongMessage`): the
  Tracker's `Veto: <choice>` line, then a line telling the agent to stop. An answer the agent took for the
  owner has "Bring back", the Tracker's Reopen, with no turn. It works, and has its button, only once the
  Tracker has read every message of the owner in that thread, so not while the agent still works on one: that
  message, or the judge's reading of it, may close the question again. Until then the row says so, and a Bring
  back held for it is refused. The Tracker tells the page once it has read one, also one that closed nothing.
  Two ceilings: if the Tracker missed the run's end (a restart then, or another build ran the thread), the row
  keeps saying "once its agent is done" and refuses, until the thread is opened, which reads it; and an answer
  given on the agent's own card, which the Tracker reads apart from messages, can close a question brought
  back before it was read. A workflow's choice answers its run; one that wants a reason opens the run. A
  one-way question has no answer button, and approvals, cards and failed runs only open: the page does not
  hold what they need read.
- **Each press waits 10 s for its Undo** in `pressedActions.ts`, above the page, so moving inside Tundra
  keeps the seconds and the toast (the lead's ruling, Q4). Its clock is its own, since a toast stops
  counting while the window is in the background and the agent would wait. A row says "Sent" for 10 s more,
  then has its buttons again: the same asking can come back (Reopen, a rewind).
- **A press goes out only if it still stands**, whichever way it goes: the timer, the next load, a page shown
  again. The client drops one over 5 minutes old (a phone locked or a lid closed within the 10 s wakes hours
  later). The server decides the rest in `catchUp.send`: the question still waits and is still that asking
  (`source_message_id`), a workflow's wait is the one asked then, a choice is not yet vetoed, a question to
  bring back is still its agent's answer, and the owner's messages there are read. It checks and sends under
  one lock for a thread, so of two devices' answers one goes out. Between the check and the send an agent can
  still ask anew, or the owner answer in the thread: milliseconds. The same press sent twice acts once: a
  message by its receipt, a workflow's answer and a Bring back by the last 100 ids the server remembers until
  it restarts. A dropped press says so in a toast, and its row has its buttons back. _Rejected:_ the check in
  the client, which may hold no snapshot then and does not know the other device's answer.
- **A page that goes** (`pagehide`: a reload, a quit) cannot send any more: a command takes tasks the browser
  no longer runs, and a live check on 2026-12-26 saw nothing arrive. So it adds what it held to local storage,
  and the next load, or the page itself if the browser shows it again, sends it once its server is connected
  (`startLeftPresses`, from `AppRoot`). A press whose time passed is stored too while it is on its way, for a
  page that goes in that moment. Each stays stored until the server answered or it was dropped, and Web Locks
  let one tab send what was left; over plain HTTP, without locks, the server acts on one message id once. A
  storage that is full or closed is logged: a press on its way still goes out, one held as the page goes is
  lost. The Tracker's held Reopen (`useReopenWithUndo`) still sends from `pagehide`. _Rejected:_ the hold on
  the server, and a new HTTP route that a closing page could still reach.
- **Merged pull requests** fill the rows the replies leave: those with an agent's plain words (`headline`)
  first, then the others by their title (the lead's ruling: a panel that only counted them told the owner
  nothing).
- **Headlines** are an agent's plain words for one row: a field of `t3_question`'s `ask` and `decided` and of
  `link_pull_request` and `pull_request_create`, whose texts say what plain means and turn one builder's line
  into a plain one. Always asked for, never required: a session from before them still works, and the page
  then falls back to the question's asking sentence (a dot in `notes.md` or `e.g.` ends none), the choice's first
  sentence or the pull request's title.
  `decided` answers how many it missed. A poor headline is trimmed to one line (`headlineOf`), never refused,
  so it cannot cost the question it came with. A revision keeps its own, so a rewind brings the earlier one
  back; a moved thread carries them. A pull request's is stored by pull request
  (`fork_pull_request_headlines`), since several threads link one, and linking it again replaces it.
  Questions and choices written in a reply have no field, so they always use the fallback. _Rejected:_ a
  model that words the rows, since the page calls none.
- **The tool list grew by 832 bytes** (68,852 to 69,684). The four `headline-*`
  cases in `questions.ndjson` were built with `--dry-run` only: there is no API key here.
- **Cost** (2026-12-25, a copy of the live database, through T3's own client): 8 to 15 ms a reading, the
  median of 25 back to back. In a running server 32 readings took 11 to 290 ms, the median 100, and the first
  540, at a load of 21 on 11 cores. None of their statements waited over 6 ms for a connection, and the same
  reads outside the server, one each 1.2 s, slowed the same way with 5 to 13 ms of CPU: a slow reading is a
  busy Mac. The messages the Tracker has not read yet add 2 ms (2026-12-26). A partial index on the questions
  changed nothing past noise, so there is none.
- **Counts are honest:** what a panel leaves out is named there with its number, and other machines are
  named as not counted. "Pull requests open" leaves out those only an archived thread links: upstream's
  sweep reads them no more, so "open" there may be long past.
- **"Silent"** is no update for 15 minutes, of the thread and every live helper. It does not say
  "stuck": a long test run looks the same.
- English only, as the Tracker ("Translation"). Neither mobile app has it (rule 5).
- **Seams in upstream files:** `_chat.index.tsx`, `routeTree.gen.ts` (generated), `keybindings.ts` in
  contracts and shared, `promptLinks.ts`, `commandPaletteCommands.ts`, `CommandPalette.tsx`
  (one call: the rows are in the fork's `forkPaletteActions.tsx`), `KeybindingsSettings.logic.ts`,
  `ThreadPopoutHost.tsx` (`catchUp.open` in the loop over upstream's `MAIN_WINDOW_COMMANDS`, which stays
  upstream's; held by "the page's key pressed in a thread pop-out …" in `ChatView.fork.browser.test.tsx`),
  `SidebarChrome.tsx` (one line: the buttons are in the fork's
  `ForkUtilityItems.tsx`), `AppRoot.tsx`; `ws.ts`,
  `server.ts`, `RpcAuthorization.ts`, `RpcInstrumentation.ts`, `rpc.ts`, `clientRpcPermissions.ts`,
  `packages/contracts/package.json`, `packages/client-runtime/src/state/server.ts` and `src/rpc/client.ts`;
  `McpHttpServer.ts` and the pull request toolkit's `tools.ts` and `handlers.ts` (the headline's schema
  and store are in the fork's `forkHeadline.ts` beside them);
  `SidebarUpdatePill.browser.test.tsx` (the footer's button count, plus our one);
  `apps/web/test/openApp.tsx` imports the fork's `forkAfterLaunch.ts`, which ends the launch first, so
  upstream's `ChatView.browser.test.tsx` "a draft opened with a pull request chip …" passes run alone; that file's
  "the Cite shortcut quotes HTML preview text …" presses Ctrl+Shift+I, not U: off a Mac U is our default, and a
  chart forwards no chord that is another command's, the app's own defaults included.
- **Tests:** `CatchUp.test.ts` (every open question in one place and the places adding up, settle and
  unsettle with the row unchanged, the mark, the gap, what is learned after the mark shown once, a merge
  counted once, vetoes, each event that is read for, a failed reading told and caught up, nothing read while
  nobody looks, a workflow's answer that goes once though its page closed on it
  and pressed again, each kind of press sent once and only while it stands, its message written by the server, a
  question answered while its agent still works); `RpcAuthorization.fork.test.ts` "requires provider management to
  send /logout through a catch-up press"; `ForkMigrations.test.ts` "017 …";
  `ThreadDecisions.test.ts` "(fork) records when it learned of a choice …" and "(fork) keeps an agent's
  plain words …"; `core.fork.test.ts` and `pullRequests/handlers.fork.test.ts` (a call without a headline still works);
  `catchUp.logic.test.ts`; `CatchUpView.browser.test.tsx` (four full panels fit 1366 x 860 beside the
  sidebar; one column and 44 px targets at 390 px; no answer button on a one-way question; Wrong's message
  before Send); `CatchUpPage.local-machine.browser.test.tsx` (which
  machine it reads with none serving the app: this Mac second in the list, switched off, never reached and
  then retried, the only one, dropped); `pressedActions.browser.test.tsx` (nothing before 10 s, once after, none after Undo, left
  for the next load on `pagehide`); `ChatView.fork.browser.test.tsx`, the tests from "a page load at / shows the
  catch-up page …" to "sends an answer still held as the page goes …"; `promptLinks.fork.test.ts`.

### Navigation entries

Settings, General, Sidebar, "Navigation entries" lists the fork's own footer buttons with upstream's three,
and shows and hides them the same way (the owner, 2026-12-30: "Let's put the options we added there").

- **One module holds what is ours** (`apps/web/src/components/settings/forkNavigationEntries.ts`): the names,
  labels and icons, what is hidden, and which entries this window can have. `ForkUtilityItems.tsx` draws the
  footer's buttons from it and `forkNavigationSetting.ts` gives upstream's row its list, so an entry and its
  button cannot differ. Ours come first, as in the footer.
- **Listed only where its button can appear.** Workflows is there below md while a connected machine runs
  workflows; a Mac's wider window draws no such button. Upstream's own entries do otherwise: Pull requests and
  Issues are listed also where no machine supports them, and the footer then has no such button.
- **What is hidden of ours has its own key**, `t3code:fork:hidden-navigation-entries`. Upstream's decoder
  refuses a list with a name it does not know, and then hides nothing, so ours never go into
  `t3code.hiddenNavigationEntries`. A list is written only when a choice changes it, judged by what is stored
  at that moment and not by what was drawn: another window may have changed it since, and either list may hold
  a newer app's name, which this build reads as an empty list and leaves alone.
- **Our buttons are drawn again only for a change of ours:** `useShownForkEntries` reads our key alone, and
  `ForkUtilityItems` is a `memo`, since the footer around it is drawn again for upstream's entries.
- **A Workflows hidden on a narrow window** stays stored while the window is wide. The row does not show it
  there, nor its reset button for it alone; Restore device defaults counts and clears it, and the row's own
  reset, there for another entry, clears it too. A settings search for "workflows" finds the row in a wide
  window as well, though Workflows is not listed there: accepted, since search terms do not depend on the width.
- **Hidden, Catch up is still reached** by `mod+shift+u`, by the palette and as a launch's first page. An
  installed app on a phone starts on its last thread and has no keys: there the way is Projects, Add project,
  Back, which leaves the whole palette open, or Settings. Hidden Workflows has the same way. No test holds
  that way: it was walked once for each at 412x915 (2026-12-30, a scripted browser over a fake server).
- **Seams in upstream files:** `SidebarNavigationSettings.tsx` (three places, +3 −6: the import, the icons, the hook),
  `SettingsPanels.tsx` (one import: the hook that Restore device defaults reads), `settingsSearch.ts` (one
  search term). Mounted outside Settings (`useOptionalSettingsScope`), upstream's row lists upstream's entries
  alone, so its own `SidebarNavigationSettings.browser.test.tsx` stays as upstream wrote it: upstream
  changed that file between 6800 and 6952, and an edit to it alone took the replayed
  conflicts from 336 to 345. Without one they stayed 336 with mergiraf on the day this came (2026-12-30, on 7032); with git alone
  the row's import and hook lines took them from 615 to 624, and `CEILING` (`scripts/fork/surface.ts`) was
  raised for that. _Rejected:_ a copy of the row, which would have avoided those nine but would miss
  upstream's changes to it (its summary changed between 6800 and 7032).
- **Conflict guidance:** if upstream renames or splits the list, the labels or the hook, wrap the new ones in
  `forkNavigationEntries.ts`; if it lists an entry of its own named as ours, drop ours and its key. The
  phone's width is stated twice, `max-md` there and `SIDEBAR_MOBILE_QUERY` in `ui/sidebar.tsx`: if upstream
  moves the second, move the first. Upstream's storage key is copied there too, since its hook does not export it.
- **Tests:** `SidebarNavigationSettings.fork.browser.test.tsx`; `settingsSearch.fork.test.ts`, "search finds
  Navigation entries by our own"; the buttons themselves in `ChatView.fork.browser.test.tsx` ("Tundra on the
  phone").

### Own messages

The owner's own messages are found at a glance in a thread where other threads' agents write most of them (the
owner, 2026-12-31: "Sometimes I find it hard to find my messages from messages from other threads!").

- **One module holds it** (`apps/web/src/components/chat/ownMessages.ts`): who a message is from, the classes of
  its row, the steps and the pointer on the rail, and the classes of a line.
- **Whose a message is** comes from upstream's `resolveUserMessagePresentation`: no attribution means the
  owner's, whichever device it was typed on, queued, a steer, an answer from the Tracker, or not yet confirmed
  by the server. One exception: a workflow step's prompt (`createdBy: "system"`) has none either, and keeps
  upstream's bubble and a grey line.
- **The bubble** is the theme's `--primary`, a fifth of it in `--message-surface`. No theme solves its link, muted
  and chip colours against that mix, so on it they take the message's text colour, and links an underline. File
  cards take the same surface; a message of media alone has no bubble, and so no accent. A code block in the
  bubble and the actions beside a grouped one do not stand on it, and keep the page's muted colour.
- **Another agent's message, folded,** is a grey line without a bubble. Opened, it is upstream's bubble. With a
  finger the line is as tall as before, so it is as easy to hit. Guests, automations and T3 Code's own stay
  upstream's.
- **The rail's lines** (`TimelineMinimap.tsx`) are in the accent and longer where one of the messages a line
  stands for is the owner's, and the pointer there means the nearest of those. They are 14 px long: a longer one
  touches the text beside the narrowest gutter that shows the rail. Only transform and opacity move, as
  upstream's.
- **The arrows beside the rail and `thread.previousTurn` / `thread.nextTurn`** go from one of the owner's to the
  next; in a thread with none loaded, from message to message. The focused rail's own arrow keys still go
  through every message. Scrolled into the answer to one of theirs, up goes to that message first. One of theirs
  that has only come into view, further down than a step lands, is where down goes first; so a press while a
  step still glides goes where that one does. Left so: in a side chat the "Context from" divider holds the
  first message below that place at the very top, so there the first press of down moves 16 px only, and the
  second goes on. Down stops at the last of theirs.
- **Up goes on past what is loaded.** With none left above, it goes to the thread's first message, and there
  the arrow is off. While the thread has older pages, it goes to the very top of the loaded part instead, which
  loads the next page; the place is held as it arrives, and the next press goes on from there. A press while the
  page loads stays at that top. In a gap that a jump left between two loaded parts nothing is looked for.
- **The reader's place** is the number the timeline gives the rail: the current message's index, a half more once its
  start has gone off above, a quarter less while its start is still below where a step lands, and -0.5 above the
  first (a loaded part may begin inside a long answer), where both arrows work. `currentAt` gives the index back:
  upstream's current item, and the steps in a thread without any of theirs, stay as they were. Rows put in
  above move it along at once (`useHeldPlace`): the timeline measures only a frame later, and an arrow turned off for
  that frame dropped the keyboard's focus.
- **While older pages or a gap may still load, every jump from the rail is at once:** the arrows, a click on a line,
  Enter. Rows that arrived above a gliding scroll's target carried it to another message (probes, 2027-01-01). In a
  thread that is all loaded they glide as upstream's do.
- **Many messages on one line:** with about 2,000 loaded, a line stands for some 17, and where one in ten is the
  owner's most lines are in the accent. Left so: it takes many pages to get there, and the arrows still stop at
  theirs alone.
- **What it costs** (2027-01-01, on a quiet Mac; `scripts/fork/measure.ts`'s build, 2,000 user rows, one in ten the
  owner's, the processor slowed four times, in turns with the build before and with a copy of that one): scrolling
  takes 3 % more of the page's thread on a desktop (100 rounds, 95 in 100: 1.4 to 5.4) and 5 to 7 % more on a phone's
  screen (50 rounds, 2.9 to 8.0), about half a millisecond of a frame: 18.5 and 19.0 ms, 14.4 and 15.0. The same
  build twice differs by -0.4 and 1.5 %, and may be 0. The chat first appears as soon as before (2.5 s, on a phone
  too). That run scrolled by 300 px at a time alone. With eight steps from 173 to 510 px the phone's is 2.4 %
  (50 rounds, 0.6 to 6.1; the same build twice 0.1, -2.0 to 2.0): how the rows' heights fall on the step is part of
  such a number, so measure with several. Its cause is not found. The height of an agent's grey line, 1.44 px
  under the bubble's on a phone, does not explain it: with a line height that gives it back, 2.1 % (-0.1 to 5.6). Without the rows' classes
  it is 1.6 % (-0.8 to 2.5), too near to tell the rows from the rail. Neither the ring nor `:has()` is it. No test
  holds this: only a clock sees it.
- **Seams in upstream files:** `TimelineMinimap.tsx` (the import, the whole index of the place, the two steps,
  what the pointer means, a line's classes), `TimelineUserMessageRow.tsx` (the import, the row's
  classes), `timelineMinimapItems.ts` (the import, the two fields, the argument and the two values),
  `MessagesTimeline.tsx` (the import, whether the thread goes on above, the reader's place, and a jump at once).
- **Where the lines stand matters:** the rail's `currentIndex` state, its handle and the handle's type stay as
  upstream's (an edit to any of them made two to seven replayed conflicts); the import after `./MessagesTimeline.logic`, and the pointer read once in
  `resolveActiveIndexFromPointer`. Beside `observeResize` and at the click the same edits made seven more
  replayed conflicts. With git alone seven are left, and `CEILING` (`scripts/fork/surface.ts`) was raised for them,
  568 to 575 (2027-01-01, on 7085): the next step's line and a line's classes in `TimelineMinimap.tsx` stand among
  lines upstream changed since those Nightlies. Mergiraf merges all seven, so its count stayed 271.
- **After a merge, check** that a message's surfaces are still `bg-message` and a folded agent's row still has its
  `button.py-2` and `.text-sm`, which the classes name; that the strip's shortest scale is still a third; that the actions
  beside a grouped bubble still have `end-full`; and
  that `resolveUserMessagePresentation` has no new sender without an attribution (the table in
  `ownMessages.fork.test.ts` lists them).
- **Tests:** `ownMessages.fork.test.ts` (whose a message is, the steps, the pointer) and
  `ownMessages.fork.browser.test.tsx` (the contrast of all on the bubble and its ring in every built-in
  theme, the grey line, its one tap and its height for a finger, the rail, a line's length, a jump and the
  focus as a page arrives); `ChatView.fork.browser.test.tsx`, "the up arrow goes on past what is loaded, …"
  and "the down arrow goes first to a message of the owner's that has only come into view".

### The use counter

The owner decides which of the fork's features go, and most leave a trace to count (a row, an event, a
tool call). This counts the rest, on each Mac, until that is decided; then it goes too. It is no
telemetry: the counts stay in one file beside the server's logs, and nothing sends them on.

- **What is counted:** `FORK_USES` (`packages/contracts/src/phoneAlerts.ts`), each at the owner's own
  press or look. `countUse` (`apps/web/src/forkUse.ts`) sits in the feature's handler;
  `forkUseWatch.ts` tells the Tracker, Parked and Artifacts tabs from the right panel store's mark of
  an owner's action, and the catch-up page and the phone's settings list from the router. So a panel a
  reload restores, an agent shows or a closed neighbour uncovers is no use, nor is the catch-up page a
  launch shows. `cache-tooltip` is the Cache row's tooltip, not the row: the row is read without a
  press, so a low count is no evidence against it, and a pointer that rests there counts one.
- **How it travels:** as the optional `uses` of `phoneAlerts.inUse`, which the app already sends every
  30 s in use, and once more as Tundra is hidden. It goes to one server (`localEnvironmentIdAtom`): the
  primary environment, which serves the app; else, in a desktop app with Local environment off, the
  service that shares its T3 home. That app asks which service it is as it starts (upstream's own
  lookup), and holds its uses until it knows. An older server drops the field, an older client sends
  none.
- **Where it lands:** `apps/server/src/push/forkUse.ts` adds them to
  `~/.t3/userdata/logs/fork-use.json`, by day (UTC), `phone` (a finger is the main pointer, so an iPad
  too) or `desktop`, and feature. No text, thread, session or host is in it. A name outside the list,
  or a number that is not whole and from 1 to 1000, is dropped; a file it cannot read is moved aside as
  `fork-use.broken-<ms>.json`. _Rejected:_ a table, whose migration would outlive the counter.
- **Read it** on either Mac, one line per feature and device. A feature of `FORK_USES` with no line has
  no counted use, which is not yet "not used": read "Known limits" and "Not counted" before deciding. A
  Mac that was used for a day has a `desktop` line for that day; with none, its app is not sending.

  ```sh
  ssh <mac> cat .t3/userdata/logs/fork-use.json | jq -r '[.[] | to_entries[] | .key as $device
    | .value | to_entries[] | {use: "\(.key) (\($device))", n: .value}]
    | group_by(.use)[] | "\(map(.n) | add)\t\(.[0].use)"'
  ```

  Here, the same with `cat ~/.t3/userdata/logs/fork-use.json`. `jq` runs on the Mac that asks and comes
  with macOS.

- **Known limits:** a use still held when the app is killed, or whose message is lost, is not counted. A
  thread that opens with its Tracker already in front counts none. In a browser the hosted app has no
  server on its own computer, so it counts nothing; nor does a desktop app that is not connected to the
  service sharing its T3 home. Back to the catch-up page counts the page again. A Tracker opened on a
  tab chosen earlier counts as `tracker-open` alone, so read the tabs' counts beside it. A guest's page
  counts too, but it connects to no server, so nothing of it is sent.
- **Not counted:** what happens without a press (the last thread reopened at launch, the New divider's
  jump, a workflow notification shown but not opened); what has no moment of its use (44 px targets,
  Enter on an Android phone, an iPad's mouse and keyboard); what would need more edits in upstream's
  files (the phone header's menu, an Update of a provider, a message link into a thread that opens
  through a linked machine, `lib/sideChatPane.ts`).
- **Take it out:** revert its commits, then delete `fork-use*.json` in that folder. Without git: delete
  `forkUse.ts`, `forkUseWatch.ts` and their tests on both sides and `apps/web/test/forkUses.ts`, take out
  every `countUse`, `CountShown`, `takeUses`, `watchUses`, `recordUses` and `addUses`, and `uses`,
  `ForkUses` and `FORK_USES` in the contract, and `local` in `phoneAlerts.ts`. The type check finds
  what is left. No order between devices matters.
- **Tests:** `forkUse.test.ts` (the file: sums, days, devices, names and numbers, a broken or blocked
  file, calls at once, a caller that hangs up, an older side); `PhoneAlerts.test.ts` "answers every
  phoneAlerts RPC …" and "writes the uses of an in-use to the counter's file" (`PhoneAlerts.layer`,
  whole); `phoneAlerts.browser.test.ts` (when they go, against made-up servers: once, as Tundra
  hides, held while that server is away); `phoneAlertsUses.browser.test.ts` (to which server, through
  the app's own catalog and RPC: the primary; with Local environment off, the service on the computer
  once it is known; no other server; none from a guest); `forkUseWatch.test.ts`;
  `ChatView.fork.browser.test.tsx` "Paste attaches …" (from the whole app to its server), "counts a
  panel the owner opens or goes back to …" and "a page load at / …", where opening the app counts
  nothing; every other name in its feature's own browser test, found by the name.
- **Seams in upstream files:** `ThreadDetailsUsage.tsx` (one line in the Cache row's tooltip, and its
  import, each marked `Fork (use counter)`).

### Usage limits of many accounts

Usage → Limits lists an account's name and what is left under its number once a provider has more than
three accounts, on a wide page too. Upstream writes them into the bar's own pieces there, beside the
percentage and the reset. In the narrowest wide bar (672 px) three names of some 15 letters fit whole;
with eleven accounts a piece shows none.

- **Where it lives:** one class in `PoolBar` (`UsageLimitsPooled.tsx`), marked `Fork (Usage limits of
  many accounts)`: without the container's name upstream's own narrow form stays.
- **Tests:** `UsageLimitsPooled.fork.browser.test.tsx`.
- **Goes when** upstream shows the names of that many by itself.

## Before a change goes out

Upstream's bots hold each pull request to written rules. Check them here first, for a fork change as
for a fix sent upstream (the owner, 2026-12-29, on CodeRabbit's remarks: "Can you fix them and enforce
them locally from now on?").

1. **Find the pages.** `.coderabbit.config.ts` names, per path, the page of `docs/internals/` a
   changed file is held to (`DOC_RULES`); `.macroscope/check-run-agents/` holds one check a file, its
   paths under `include`. Take every page and check whose paths match a changed file.
2. **Hold the changed lines to them**, before the review, and name the same pages in each reviewer's
   brief: a break is a finding that quotes the rule.
3. **Fix it, or say in the commit why not.** The fork's own standing exceptions: finger sizes sit in
   `forkTouch.css`, so upstream's components stay untouched; a fork test may guard what upstream would
   not test, since it is what notices a merge that broke the feature; a fork feature is for the web
   client alone; `scripts/fork/` uses Node's own modules, not Effect.
4. **A visual change follows the theme** (the owner, 2026-12-29: "We should make sure that any visual
   change we do always follows the theme set by T3 code globally."). Where T3 Code draws the same thing,
   ours looks the same, in place and in every theme, through the same component or the same variables;
   everywhere else a colour of ours comes from a role a theme sets (`APP_THEME_VARIABLES`,
   `packages/shared/src/themePalettes.ts`). So look at the change with a theme set, light and dark,
   beside the T3 Code control next to it. `scripts/fork/themeColours.test.ts` fails on a line of ours
   with a fixed colour: hex, `rgb()` and its like, a CSS colour name in a class's brackets (`bg-[…]`,
   `[fill:…]`; not a mask's), and every variable of upstream's `index.css` that leads to a colour and that
   no theme sets, worked out from that file. What stays fixed is counted there with why. It cannot see a
   role used where T3 Code uses another. It needs the upstream tag this file names ("Today that is"): on GitHub a missing one fails.
5. **What moves is measured before the review** (the owner, 2026-12-30, on the swiped sheets: "still
   some lag. It's not smooth."): anything that follows a finger, animates, or draws a long list.
   - First look at how the library in use does it itself, and at what the browser can do alone (its own
     scrolling, a transition of `transform` or `opacity`). Code of ours beside that needs a reason.
   - Measure with `scripts/fork/measure.ts`, which says how to run it: a production build, as full as
     the owner's (64 threads, 1,176 agents, a chat of 100 turns), a phone's screen, the processor
     slowed four times. A new gesture is a line in `GESTURES`. Give it the build before and the build
     after together: it takes them in turns, so what else the computer does falls on both.
     `--only card` measures the gestures whose name starts so (`--only box`, the message box, also at
     another phone's `--size`); an open needs its close, which starts
     where it ends. Beside the page's thread it prints how often ChatView was drawn anew, and what the
     screen drew: the frames and the longest wait between two, under the finger and in the 400 ms after
     the lift. A long task on the page's thread is a hitch only where that wait shows it. A wait that
     outlasts the 400 ms counts where the page's thread was busy through it; else the glide was over.
   - **A glide is judged by how long the sheet's edge stood still**, under the finger and after the
     lift. A frame says that something was drawn, this that the sheet moved. It is read from the
     browser's pictures, in rounds of their own, since taking them holds a swipe up by about a frame.
     0 is a sheet that never stood still, 17 is one picture. It starts with the sheet's first movement;
     how long that took, from the finger's first move or the tap, is printed before it.
   - **A round that could not see is in no number, and the line says so.** The last number is the
     longest gap between two pictures of any round. Where it is over 40 ms, a stop may have gone unseen:
     that round is left out of what the pictures say. "None seen in 1 of 6 rounds" is a round that saw
     no wait or no second movement, as of a sheet that arrives in one. `NaN` is that in every round.
     Measure again only where the line says so: there no round saw enough.
   - Of the two numbers judge by the lowest: other work on the computer adds to a time that was seen. A
     median far above it is that work, or a hitch that comes and goes: measure again. The counts of
     frames drawn read the other way round, for there the lowest is the worst round.
   - The script stops, and names the gesture, where a sheet or the card does not come to rest, or where
     the browser's pictures do not show the sheet there within some two seconds.
   - **After a change to `measure.ts` or `recording.ts`, before its review:** on a Mac that does nothing
     else, run it against a page with planted stops, some five minutes:
     `T3_FORK_MEASURED=1 vp test run scripts/fork/measure.test.ts`. A push does not: on a busy machine a
     real page draws late in more ways than a test can allow for. There made-up recordings test the
     numbers (`recording.test.ts`), and the browser that a gesture is made, traced and seen.
   - The script's finger lifts 8 ms after its last move. Until 2026-12-31 it first waited for the page
     to answer its moves, rested about 35 ms for that at a quarter of the speed, and the sheet stood
     still with it. Swipes measured before that do not compare with later ones; taps do.
   - The aim is 8.3 ms of the page's thread a frame (the owner's phone draws 120 a second under a
     finger), and the shortest time to the first frame: that one mounts what opens, and is felt as lag.
     A change stays only if its lowest is the better one in two runs, by more than the two differ.
   - Leave a test that holds the main cost by counting it, not by time: elements restyled at a move
     ("restyle the sheet, not the hundreds of things in it"), rows asked whether they show ("asks no row").
   - Not measured: the phone's own graphics, Safari, and how it feels. Those need the phone.

## Rules an upgrade must keep

1. **Storage never touches upstream's migration ids.** Fork tables are created by a second
   `effect/sql/Migrator` run with its own ledger, `fork_sql_migrations`
   (`apps/server/src/persistence/ForkMigrations.ts`, run from `Sqlite.ts` after upstream's).
   - The Migrator skips every id at or below the highest recorded, so a fork id in upstream's table
     would silently block upstream's next migrations.
   - Fork migrations are idempotent, with no foreign keys or triggers on upstream tables.
   - New fork state goes in a new numbered fork migration. Never edit a committed one.
   - 006 (`ThreadArtifactTypes`) is also a replay: it resets every thread's artifact item
     watermark, so the sync reads old Artifact calls again and fills the new columns and type names
     through its own idempotent upserts, rather than parsing provider JSON in SQL. Threads replay
     as they next sync (a subscribe or a run event), not at startup. A later replay like it rebuilds
     nothing from calls upstream has since deleted or emptied (`deleteOldToolCalls`; Artifacts,
     "With "delete old tool calls" on"), so it must only add to the rows it finds, never clear them.
   - 007 (`ThreadParkedSends`) maps the old parked kinds (`prompt` to `agent`, `todo` and `later`
     to `me`), adds `sent_message_id` and creates `fork_thread_parked_set_aside` (Parked items, "Add
     to draft and Sent"). It was rewritten before any database ran it (the owner's live ledger was at
     005), and the lifecycle's 008 dropped; round 1 of PR #9's chip review changed it in place again
     before it merged. The owner's live ledger recorded this 007 on 2026-11-20, so it is now as fixed
     as the rest: never edit it.
   - 008 (`ThreadDecisionAgentSettlements`, MAIN-127, MAIN-129) adds
     `fork_thread_decision_questions.settled_by` and `fork_thread_decision_sync.read_back_at`
     (Questions and decisions, "Settled by the agent" and "Read-back"). The lifecycle's dropped 008
     above never ran anywhere, so the number was free: this Mac's ledger has no migration above 7
     (checked read-only 2026-11-26); the work Mac's is unverified. A ledger that recorded the old
     008 would skip this one, and every snapshot would fail on `settled_by`.
   - 009 (`ThreadPinnedMessages`, MAIN-144) creates `fork_thread_pinned_messages` ("Pinned
     messages"). This Mac's ledger was at 8 (checked read-only 2026-11-29) and no `origin` branch had
     a 009; the work Mac's is unverified.
   - 010 (`ThreadDecisionFinderLines`, MAIN-149) creates `fork_thread_decision_finder_lines`
     (Questions and decisions, "Label lines the pattern cannot read"); its `dismissed` and `found`
     states need no migration of their own, as `state` is TEXT with no CHECK. This Mac's ledger was at 9
     (a copy read 2026-11-30) and no `origin` branch had a 010; the work Mac's is unverified.
   - 011 (`ThreadDecisionToolAsks`, MAIN-149) adds the columns and the revisions table of `t3_question`'s
     `ask` and `decided` (Questions and decisions, "Asked through t3_question"); existing questions and
     choices read `origin = 'reply'` (the column's default). It was planned as 010 and renumbered when
     the finder's 010 merged first. No ledger was read for it (the brief kept this work off `~/.t3`).
   - 012 (`ThreadHandoffRows`, MAIN-152) creates `fork_thread_handoff_rows`, the record that a move's
     rows were written to a thread ("Tracker rows on a handoff"). No branch in `~/repos` had a 012
     (checked 2026-11-30); no ledger was read (the brief kept this work off `~/.t3`).
   - 013 (`ThreadArtifactHidden`, the owner's Q565) adds `fork_thread_artifacts.hidden_at`
     (Artifacts, "Manual links and hiding"); every existing row reads null, shown. No ledger was
     read (the brief kept this work off `~/.t3`), and no branch of this checkout had a 013.
   - 014 (`ThreadDecisionStaleQuestions`, the owner's Q578) adds `fork_thread_decision_questions`'s
     `settled_how`, `settled_in` and `kept_at` (Questions and decisions, "Stale questions"); every
     existing row reads null, neither. No ledger was read (the brief kept this work off `~/.t3`), and no branch of this
     checkout had a 014.
   - 015 (`ThreadPinnedBy`, Q682–Q686) adds `fork_thread_pinned_messages`'s `pinned_by` (default
     `user`) and `kind` (default `message`) ("Pinned messages", "Agents pin"); every pin before it
     reads as the person's pin of a message. No ledger was read (the brief kept this work off
     `~/.t3`). A later migration that resets the artifact item watermark, as 006 did, would make
     the walk read every send_to_user call again and re-pin those the person unpinned: give such a
     migration a guard for `pin` first.
   - 016 (`PhoneAlerts`) creates `fork_push_subscriptions` and `fork_push_alerts` ("Phone alerts").
     It was changed in review round 1 (the `public_key` column) before any database ran it, as 007
     was. No ledger was read (the brief kept this work off `~/.t3`), and no branch of this checkout
     had a 016.
   - 017 (`CatchUp`) creates `fork_catch_up` and `fork_pull_request_headlines`, adds `headline` to the
     questions, their revisions and the choices, and `recorded_at` to the questions and the choices ("The
     catch-up page"); every existing row reads null. It was changed in review round 1 (`recorded_at`, the
     mark's `merges_json`) before any database but copies ran it: this Mac's ledger was at 15 (a copy read
     2026-12-26), and no pushed branch held a 017 (`git ls-remote`).
   - A new value in a TEXT state column needs no migration: `dismissed` (Questions and decisions,
     Dismissing) went into `fork_thread_decision_questions.state`, which has no CHECK.
   - _Rejected:_ new orchestration event types, since official builds reject unknown events on
     server replay.
2. **The fork refuses a database ahead of it.** On startup the fork refuses when
   `effect_sql_migrations` holds ids above its own head (an official build migrated further). Keep
   that guard. Official builds before 6145 only warned on a newer database. Since 6145 upstream's
   `checkMigrationHistory` refuses one too (an unknown id from 55 up), and with a `-wal` file beside
   the database its read-only pre-check (`checkDatabaseFile`, in `Sqlite.ts`'s
   `makeLayerFromPath`) refuses first with upstream's words, before the fork's guard runs; the
   service preflight refuses the same way. Either refusal holds this rule; the fork's guard only
   gives its own advice (merge that release into the fork, or keep the official build) where it runs
   first.
3. **Before the owner installs a newer official Nightly, merge it and rebuild the fork.** The newer
   Nightly migrates `~/.t3` past the fork's head, and the fork then refuses to start until rebuilt
   from an upstream that has those migrations.
4. **The reply.ts and judge.ts copies stay byte-identical** (see Shared logic). If upstream's tooling
   starts formatting them, keep them exempt in `vite.config.ts` and `knip.jsonc`.
5. **Mobile stays untouched** except the `/park` refusals in `use-thread-composer-state.ts` and
   their test, and the same refusals in upstream's second mobile client, `apps/mobile-nitro`
   (`composerParkRefusal.ts`, called first in `Composer.tsx`'s `performSend` (called from `send`; one function before 6559), and its test): `/park` must
   never reach the provider from any client, and neither has a Parked tab.
6. **Every telemetry and trace sender stays off by default** ("Telemetry off by default"): a
   level the owner picks in Settings, `T3CODE_TELEMETRY_ENABLED=true` or `T3CODE_TELEMETRY_TIER`
   is the only way on (`DEFAULT_TELEMETRY_TIER` is `off`).

## Merging upstream

An upgrade merges the target Nightly's tag into `fork/main`: one merge commit that holds the
conflict resolutions and nothing else, then a commit for each thing the merge broke. Nothing pushed
is rewritten, so every push is a plain one. `scripts/fork/upstream-sync.ts` does the parts of this a
script can; run it with node under the target's Node. Its `USAGE` line names the commands and flags;
`targetProblem`, `mergeRefusal` and `verifyRefusal` say the main refusals.

- `plan` reads only and judges nothing safe: each `[ ]` line is a file or fact to read. After the
  merge, before anything is pushed, `verify` catches only what its checks reach (step 5). What to do
  with each kind of line:
  - **Node:** install the target's `engines.node` and run every step under it (step 2).
  - **Migrations:** read each migration the target adds, removes or renames, and every other file
    upstream changed under `Migrations/`: does it reshape a table the fork reads (rule 1), and does
    the fork's code still match? A manifest row the script cannot read means reading the manifest
    by hand: the head is then unknown, and the added, removed and ledger lists can miss entries.
  - **Upstream queries on the fork's tables:** read each listed change beside the fork's queries on
    that table. When the script finds no table in the fork's SQL, read the fork's queries by hand.
  - **`~/.t3`'s migration ledger:** read what each listed build's `Migrations.ts` does at startup
    with the ids listed (step 1); the script does not say.
  - **Upstream files the fork changes:** re-apply each seam from the line of this file the item
    names (step 3's list); for a path this file does not name, keep both sides, then add its seam;
    for a file one side moved or deleted, or both added, follow step 4.
  - **Upstream files fork code imports:** read upstream's change against what the listed fork files
    use from it. File level only: packages and a barrel's forwards are left to the typecheck.
  - **Lint:** a rule source or a lint tool's version changed upstream, or the script cannot find
    where the target pins it; `verify`'s `check:changed` lints the fork's files against it
    ("Translation" says how the fork answers rules it cannot follow).
  - **Commits:** an upstream commit that may be its own version of a fork feature: read it, and ask
    the owner before merging (step 4).
  - **Release notes:** pass `--notes` to print each Nightly's notes in the range. A
    `gh release view … failed` item means they were not read.
- `preview` reads only: the files a merge would stop on now, each with its seam's lines in this file,
  and those mergiraf merges alone. With no flags it tries `upstream/main` as last fetched.
- `merge` makes the merge commit, or stops with git's own conflict state (step 2).
- `verify` checks the commit that is checked out and names it in the push command (step 5).
- `surface` lists the upstream files the fork edits, and counts the conflicts its present shape has
  with ten past Nightlies. `surface --check`, which `verify` runs, fails when that count is above
  `CEILING` (`scripts/fork/surface.ts`). The count belongs to one base tag, so each upgrade records
  it anew: `verify` stops with the new base's numbers; write them in `CEILING` in a commit of their
  own. Any other raise needs its reason in this file.
- `scripts/fork/changes.ts <from> <to>`, a script of its own, prints what an upgrade added or changed, for
  the owner: what is new, and the rest as counts. `--page` writes every commit of the range, linked and
  grouped, and compares the finished page with git's own list: one commit off, and both say "incomplete".
  `--summary` takes an agent's lines in place of what is new: ten at most, each of words and then its
  commits in brackets, five at most. One that names none, or none of the range, is refused, and so is a
  link, a tag or an address among the words, with the piece it stumbled on. A path of the Mac, `/tmp/x.md`,
  passes: the client makes it a link to the owner's own file. A line that starts with `[beta]:` is refused
  though it is good, as is one with `x<y`. Headings are the groups' names, each with a line below it; only under "Checked, still works" two lines at most need no commit. A commit
  whose files change nothing that runs is under the hood, whatever its subject says; a merge is shown if a
  file in it is as neither side had it. Our own are listed by the feature their row under "The changes"
  names, or without a row by the word after "(fork)". A revert is paired with what it names by the numbers
  in brackets at the subjects' ends, in GitHub's quotes too, or by one that stands before its words:
  `revert: #15464 (…)`. One that names no number and no commit, as GitHub titles it, is paired by the title
  it quotes, with the last such commit before it, and so is `revert: "…"`. With words after the quote, or
  in words of its own, it is paired with nothing. One that takes back a commit from before the range, and is itself taken back in it, is still
  listed twice: as taken back, and as new.
- `scripts/fork/trial.ts <archive> <a night's folder in ~/.t3/fork-night>` starts a build on a clone of
  the running T3's database, before anything is stopped for it. It passes when the build answers with its
  own version, lists every thread that T3 shows, shows a message of five of the newest that something was
  said to, and no thread of the database is gone or has fewer messages than before, archived ones and
  subagents' included (their number is compared, not their words). Exit 0 with its line: passed. 3: the
  build failed. Any other: no trial, which says nothing of the build; so ends one whose server did not
  start in 30 s. A thread that does not open in 30 s is passed over, up to the 25th. If fewer than five
  open, it is the build's fault only where the last run of those passed over had succeeded: after another,
  `thread show` is slow with a good build too.
  - The build runs in a sandbox (`profileOf`), which alone keeps it from the owner's agents, phones and
    linked machines: the copy holds their queues as they were, and the one setting that the trial writes
    keeps it from the runs that a restart goes on with, no more. It starts no program, reaches its own
    port only, writes only in its box, can neither read a terminal nor write to one, and opens nothing in
    the home, in the temporary folders and on other disks. `trial-probe.ts` first tries each of these,
    outside the sandbox too, and one line off means no trial. The keychain service, LaunchServices and
    Apple events are refused too, but not tried: a try could open a window on the owner's screen. The names
    and sizes of files stay visible to it, and so do other places, such as `/Users/Shared`; none of it can
    leave but into the log.
  - One trial runs at a time (`trial.lock`, SQLite's own lock, which ends with its process). SIGTERM,
    SIGINT and SIGHUP end one with its server and its copy; what it could not clear it names. One that was
    killed leaves both, and the next trial, of whichever night, ends the first and deletes the second.
  - `trial.log` stays, for its owner's eyes alone: the server's own output, which names threads and
    projects and can quote what it could not read. It goes with the night's folder.
  - A copy with another number of threads than the database is no trial, nor is one with less than 6 GB
    free. The database is not looked through for damage, as `official.sh` does that before an install.
  - A start that hangs before its shell gave way to the server is ended by that shell alone: what the shell
    had started (`/bin/ps`) can live on. Nothing of the build runs yet, and it holds none of the owner's data.
  - The port is chosen about a minute before the server listens. Another program that takes it then ends
    the server, and that reads as the build's fault: one night lost.
- `merge`, `preview`, `verify` and `surface` resolve text with [mergiraf](https://mergiraf.org)
  where it starts (`MERGIRAF` names it, else PATH) and answers a small known conflict rightly, for
  these commands only; else they say why, and git's own merge runs. A file it fails on gets git's
  own merge, and `merge` says so: a failed driver leaves the fork's side whole, without a mark. It
  merges by syntax tree, so it settles two lists that grew at one place, and can also settle what a
  person would not: `merge` and `verify` name each file it merged alone, to be read. It knows no
  CSS. rerere is on for the merge: an answer given to the same conflict before is filled in, never
  staged.
- A file a generator writes whole (`GENERATED` in `scripts/fork/merge.ts`: the web app's route tree)
  never conflicts: the merge keeps the fork's copy. `vp test list` writes it again, as it loads the
  web app's Vite config with the router's plugin; commit that. `verify` does the same, and stops when
  the commit's copy differs or the plugin wrote none.
- `verify`'s modules are beside it: `verify.ts` (what to read, the quick checks, the tests that must
  run), `merges.ts`, `losses.ts` and `stopped.ts` (what an upgrade lost, and what `--dropped` accepts), `checks.ts`
  (check:changed and the catalogs), `suite.ts` (the suite, its width, whose failure it is), `report.ts`
  (the Vitest reporter both that and GitHub's run use) and `ci.ts` (GitHub's run of the commit in the
  suite's place).

Read the plan before every upgrade. Its test, `scripts/fork/upstream-sync.test.ts`, runs from the
repo root (`vp test run scripts/fork/upstream-sync.test.ts`) or from `scripts/` through the
package's own command (`vp test run --config ../vite.config.ts --dir . fork/upstream-sync.test.ts`;
without the root config the replay outlasts Vitest's 5 s default). It holds each check to synthetic
input and replays the 4825 → 4864 upgrade (a rebase), whose plan must list the two breaks it had
(`settingsSearch.ts`, which `DecisionJudgeModelRow.tsx` imports, and the new
`no-untranslated-copy.ts` rule). Without `fork/main-pre-4864`, the tag and `upstream/main` (CI's
checkout) the replay skips and says why; `verify` sets `UPSTREAM_SYNC_PROOF=required`, under which
it fails instead. The steps below are what the script encodes and what stays a person's job.

1. **Pick the target: the official Nightly the owner runs, not `upstream/main`.** The Nightly is their
   fallback; `upstream/main` may carry migrations the Nightly lacks, and a fork built from it would
   migrate `~/.t3` past what the Nightly knows. An official build does not refuse such a database:
   4825 logs recorded ids unknown to it as a divergence warning and starts anyway
   (`Migrations.ts` ~L338-355 at that tag), running code older than the schema. Use that Nightly's
   tag (`v<version>-nightly.<date>.<n>`, `git fetch upstream --tags`) and check its migration head:
   the last entry in `apps/server/src/persistence/Migrations.ts` at the tag.
   - For each build `plan`'s ledger section lists, read that build's `Migrations.ts` at its tag for
     what it does at startup with the ids listed: a refusal (newer builds refuse to skip some ids,
     e.g. `skippedV2Migrations`), a warning, or a reconciliation, and decide before running it on
     `~/.t3`. That includes the installed Nightly once the fork at the target has run the target's
     migrations (the ids above the ledger's last, the only ones upstream's migrator runs): that is
     the database it falls back to. `plan` also says when the target is not the installed Nightly.
   - A ledger with ids above the target's head (an official build newer than the target already
     migrated `~/.t3`) stops the fork itself, not upstream's warn-only code: the rebuilt fork
     refuses to start (`assertDatabaseNotAheadOfFork`, `ForkMigrations.ts`; rule 2). Pick a
     target at least as new as that build (rule 3).
2. **Merge:** `node scripts/fork/upstream-sync.ts merge --target <tag>` on a clean `fork/main` that
   holds origin's. It runs `git merge --no-ff` with the subject `(fork) merge upstream <tag>` and, on
   a conflict, stops and lists each file with its seam's lines here. Resolve (steps 3 and 4),
   `git add`, then `git commit --no-verify --no-edit`.
   - `--no-verify`, for this commit only: the pre-commit hook lints every file upstream changed and
     stops on what the next commits fix, and its reset of the tree clears rerere's list, so no
     answer is remembered (333a8db24ab: 2m45s and none recorded, against all eight without the hook).
     `merge` commits one with no conflict the same way; `verify`'s check:changed lints the same files.
   - Nothing but conflict resolutions goes in the merge commit, and the line at the top of this file
     on the Nightly the fork sits on ("Today that is"), which `merge` moves and stages itself, as
     `scripts/fork/ownDocument.test.ts` reads it. `verify` lists any other file in it. What the merge
     breaks elsewhere is fixed after it, one commit per fix, so `git show --remerge-diff <merge>`
     shows how each conflict was settled, and `git log -p <merge>..` each fix.
   - The old head is the merge's first parent. Undo an unpushed merge with the `git reset --hard`
     line `merge` prints.
   - The base tag is `git describe --tags --abbrev=0 --match 'v*-nightly.*' fork/main`, which after a
     merge names the merged Nightly. Never add `--first-parent` to it: that walks past the merge to
     the tag before.
   - Node comes from the **target's** `package.json` `engines.node` and may change between releases:
     `mise install node@<v>`, run git through `mise exec node@<v> -- git …` (the pre-commit hook of
     the fix commits runs `vp staged`), and `node_modules/.bin/vp i` once the merge is committed.
3. `git diff --name-status <tag> fork/main` lists every upstream file the fork modifies (`M`) and every
   file it adds (`A`). The modified ones are where conflicts happen.
   - Every upstream file the fork modifies, by its seam. `plan` looks for these full paths: a file
     it reports that is missing here gets "keep both sides"; add it with its seam once resolved.
     - Thread decisions over RPC (the fork's methods beside upstream's, each list growing at once):
       `packages/contracts/src/rpc.ts`, `packages/contracts/package.json` (since 6800 its exports
       replace the deleted `src/index.ts`: one line per fork module, in one block at the top),
       `packages/contracts/src/clientRpcPermissions.ts`, `apps/server/src/auth/RpcAuthorization.ts`,
       `apps/server/src/observability/RpcInstrumentation.ts`, `apps/server/src/ws.ts`,
       `apps/server/src/server.ts`, `packages/client-runtime/src/rpc/client.ts`,
       `packages/client-runtime/src/state/server.ts`; and in tests
       `apps/server/testkit/McpToolkitSupport.ts` (an import and one layer). Each fork method is in the
       `forkGuardedMethods` of the fork's `packages/client-runtime/src/state/commandPermissions.fork.test.ts`,
       checked as upstream's `CommandPermissions.story.ts` checks `scheduledTasksDelete`: allowed on
       the target, denied on the other host.
       Since 6253 (5a1f427aae) `ws.ts` builds its handlers in split groups, and the fork's `threadDecisions*` handlers sit in
       `layerWsRpc`'s remaining group (`RemainingWsRpcGroup.of`) after `scheduledTasksUpsert`, with
       `threadDecisions` taken beside `toWorkflowRequestError`; upstream's tests and wire benchmark
       build only the split groups, so `ws.test.ts` and the benchmark need no fork mock. Since 6872 the
       fork's services reach `layerWsRpc` through one `Layer.provide(Layer.mergeAll(…))`: `pipe` takes
       at most 20 arguments, and one more breaks type inference across the whole server (194 errors,
       none at the cause). Upstream's list has 19 at 6872, 6992, 7032, 7058 and 7085, and the fork's entry is the 20th. A new fork
       service goes in that `mergeAll`; when upstream adds one more, fold the fork's entry into one of
       upstream's `Layer.provide` calls. The MCP
       tests run on upstream's real service graph, `McpToolkitSupport.ts`'s
       `layerMcpToolkitSupport`, which takes `layerForkToolServices` from the fork's
       `McpToolkitSupport.fork.ts` in `layerWorkspaceServices` (below `ThreadHandoff`, which reads it):
       the real `ThreadDecisions` with its `DecisionJudge` (whose `TextGeneration` is that level's own,
       memoized by reference) and `CatchUpStore`. So `linkOrigin.test.ts`,
       `PeerForwarding.test.ts` and `ThreadHandoff.test.ts`'s box tools need nothing of their own.
     - `t3_park` and `t3_question`, the MCP thread toolkit:
       `apps/server/src/mcp/toolkits/thread/tools.ts`,
       `apps/server/src/mcp/toolkits/thread/handlers.ts`, each spreading the fork's (`forkTools.ts`,
       `forkHandlers.ts`) last, so agents see the fork's tools after upstream's (those two carry copies
       of upstream's private `commandTool` and `required`, which `core.fork.test.ts` compares);
       and the budget they grow,
       `apps/server/src/provider/agentContextBudget.fork.json`, added to upstream's by
       `agentContextBudget.fork.ts`, which `apps/server/src/provider/AgentContextBudget.test.ts`
       imports in place of upstream's `agentContextBudget.json` (and whose real graph takes `ThreadDecisions`
       with its judge in `layerRepos`, beside `TextGeneration`); and how the transcript shows a
       `t3_question`, `t3_message_pin` or `t3_park` call ("Asked through t3_question"): the fork's entries at the end of
       `packages/shared/src/t3McpToolPresentation.ts`'s `T3_MCP_TOOL_DEFINITIONS` (`T3_MCP_TOOLS` before
       6253), `ACTION_TOOLS` and summary action union, their cases in
       `packages/client-runtime/src/t3ToolSummary.ts`, and the fork cases
       in `packages/shared/src/t3McpToolPresentation.fork.test.ts` and
       `packages/client-runtime/src/t3ToolSummary.fork.test.ts`.
     - Storage: `apps/server/src/persistence/Sqlite.ts` (fork migrations after upstream's, and the
       ahead-of-fork guard; rule 1) and `apps/server/src/persistence/Sqlite.test.ts` (one case runs the fork's migrations too;
       the fork's own case, on a home a running server owns, is in `Sqlite.fork.test.ts`). Rule 2's refusal
       is held by `ForkMigrations.test.ts` "refuses to start on a database a newer official build
       migrated". Since 6145 upstream's setup reads the ledger with `checkMigrations` and migrates
       only while it is behind `BUILD_MIGRATION_HEAD`, and `runMigrationsAsOwner` always takes the
       ownership lock: `Sqlite.ts` takes `checkMigrations` and `runMigrations` from
       `ForkMigrations.ts`, which wrap upstream's: the first refuses a database ahead of the fork and
       reports one behind when only fork migrations are left, so upstream's setup migrates (telemetry's
       `dbMigrated` is true then too); the second runs the fork's after upstream's.
     - The deleted-thread sweep on each compaction pass (Parked items):
       `apps/server/src/persistence/DatabaseStorage.ts`'s layer line, `withForkSweep(make)`: the fork's
       `decisions/withForkSweep.ts` runs `sweepDeletedThreads` right after upstream's `pruneEventStore`,
       with its case in the fork's
       `apps/server/src/persistence/DatabaseStorage.fork.test.ts`. If upstream moves the pass, follow it.
     - `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts`: the `T3CODE_OWNS_BOARD` line,
       in the query `env` beside `PortScanner.AGENT_THREAD_ENV`.
     - `/park` in the composer send path: `apps/web/src/composer-logic.ts` (`park` in its
       `ComposerSlashCommand`; since 6360 `detectComposerTrigger` lives in
       `@t3tools/shared/composerTrigger` and knows no command names; since 6559 upstream's
       `slashCommandItemsForPromptPosition` lets only skills, `/model` and `/secret` inside a
       message, so `composerSlashCommandSearch.ts` keeps `/park` to the start with no fork line),
       `apps/web/src/components/chat/composerSend.logic.ts`,
       `apps/web/src/components/chat/composerSend.logic.test.ts`,
       `apps/web/src/components/chat/useComposerMenuItems.ts`,
       `apps/web/src/components/chat/useComposerSend.ts` (the park branch before a send reaches
       the provider), and mobile's refusals, `apps/mobile/src/state/use-thread-composer-state.ts`
       (a send's right before upstream's `/side` handling, which 5024 moved below the attachment and
       context checks; a queued message's save right before its `/side` check in
       `saveQueuedRunEdit`), with their case in the fork's
       `apps/mobile/src/state/thread-task-permissions.fork.test.ts` (its `queued-run-edit` mock is a copy
       of upstream's); and
       `apps/mobile-nitro/src/features/thread/Composer.tsx`, whose `performSend` (called from `send`) asks the fork's
       `composerParkRefusal.ts` first (rule 5).
     - The right panel's surfaces: `apps/web/src/rightPanelStore.ts`,
       `apps/web/src/closedViewStore.ts`, `apps/web/src/components/RightPanelTabs.tsx`,
       `apps/web/src/components/chat/RightPanelSurfaceContent.tsx`,
       `apps/web/src/components/chat/useRightPanelActions.ts`, and
       `apps/web/src/components/CommandPalette.tsx`. Each keeps a few marked lines; the code is in the
       fork's own files: the kinds and surfaces in `apps/web/src/forkRightPanelSurfaces.ts`; the
       titles, icons, add-panel actions, counts and shortcut in
       `apps/web/src/components/forkRightPanel.tsx`; the panels in
       `apps/web/src/components/chat/ForkSurfaceContent.tsx`; and the palette's Show Tracker, parked
       and Artifacts actions, with the catch-up page's, in
       `apps/web/src/components/forkPaletteActions.tsx`, no parked one in a side chat, a subagent or a
       workflow step (MAIN-114; its cases are in `ChatView.parked.browser.test.tsx`). That file puts
       each group after the upstream row it follows, by the row's `value`, or at the end of the list
       when upstream has dropped that row, which the case "lists the panel rows after Show subagents, …"
       in the same test catches. Since 5024 upstream's thread surfaces are `thread` and
       `linked-thread` (7c6e889ddb renamed `side-chat`, and `decodeThreadSurface` still reads a
       saved `side-chat`). The fork's kinds `decisions`, `parked` and `artifacts` sit right after
       `issue` (before `thread`) in `RIGHT_PANEL_KINDS`, and among the singletons in
       `closedViewStore.ts`'s check. `rightPanelStore.ts`'s `singletonSurface` and the tab's title and
       icon switches in `RightPanelTabs.tsx` hand their `default` to the fork's files, so a kind
       upstream adds and forgets there is a type error; `RightPanelSurfaceContent.tsx` names the three,
       first in its switch, since upstream leaves kinds of its own unhandled in that switch. Since 5967
       upstream's `subagents` surface has its own palette action (`activeThread != null`, before
       the fork's) and a tab activity state, `tabActivityState`; a fork tab's count names it in the
       tab's accessible name only when that state is null. A surface letter picks the first
       available action that has it, so the fork's add-panel letters, Q (Tracker), K (Parked) and
       R (Artifacts), must stay unique against upstream's in both lists, `RightPanelEmptyState`'s
       `actions` and `addSurfaceActions`; `RightPanelTabs.fork.browser.test.tsx` "surface letters" fails
       on a repeat. An upstream action whose `onAdd*` prop is absent is left out of both lists, so at each
       upgrade pass every new upstream `onAdd*` (and its `…Available`) prop in that test's render,
       or a letter colliding with it passes. Since 5954 upstream can draw a thread in a pop-out
       window (a desktop lab, off by default), and since 6145 (f301016c74) a pop-out draws its own
       right panel, fork tabs included, in its own window (`ThreadPopoutHost.tsx` renders ChatView
       without `embedded`; `ChatView.tsx`'s `poppedOut` drops conversation tabs from what it
       shows). So fork code under ChatView reads focus from its owner window's document
       (`useOwnerWindow`, or an element's `ownerDocument`) and tells elements apart with
       `isElementOfAnyWindow` (`lib/ownerWindow.ts`), never the globals `document` or
       `instanceof Element`: the Tracker's, Parked's and Artifacts' focus moves, and
       `decisions.toggle`, which reads ChatView's `activeRightPanelSurface`. A pop-out's links go
       through `createPopoutRouter`, which for a popped-out thread only raises its window and runs no
       route, so a message link into one starts its jump on the click
       (`startPoppedOutMessageJump`, "Message links"). `ThreadPopoutHost.tsx` and
       `apps/web/src/threadPopoutStore.ts` are seams to re-read at each upgrade. Since 5864 upstream lazy-loads its panels in
       `RightPanelSurfaceContent.tsx` behind `Suspense` (`apps/web/src/components/chat/rightPanelSurfacePreload.ts`); the fork's
       panels stay eager imports, and `preloadRightPanelSurface` leaves their kinds to its default.
     - The `decisions.toggle` shortcut: `packages/contracts/src/keybindings.ts`,
       `packages/shared/src/keybindings.ts` and `apps/web/src/components/settings/KeybindingsSettings.logic.ts`
       (MAIN-104 kept the chord, `mod+shift+y`).
     - The composer seams below: `apps/web/src/components/chat/ComposerBannerStack.tsx`,
       `apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx`,
       `apps/web/src/components/chat/ChatComposer.tsx`, `apps/web/src/components/ChatView.tsx`,
       `apps/web/src/components/ui/toggle.tsx`, `apps/web/src/components/ui/radio-group.tsx`, and the
       Tracker's colours in `apps/web/src/index.css`.
     - Parked's chip (its note below): `packages/shared/src/composerContextReferences.ts`,
       `packages/contracts/src/composerContext.test.ts` (one line; the cases are in the fork's
       `composerContextReferences.fork.test.ts` and `composerContext.fork.test.ts`),
       `apps/web/src/composerDraftStore.ts`, `apps/web/src/lib/composerContextRecords.ts`,
       `apps/web/src/lib/contextChipAccents.ts`,
       `apps/web/src/components/composerContextPresentation.tsx`,
       `apps/web/src/components/contextPresentationRegistry.ts`,
       `apps/web/src/components/ContextChip.tsx`, `apps/web/src/components/composerInlineTokenPaste.ts`,
       `apps/web/src/components/ComposerPromptEditorTiptap.tsx`,
       `apps/web/src/components/ChatView.logic.ts`,
       `apps/web/src/components/chat/UserMessageContextChips.tsx`,
       `apps/web/src/components/chat/CollapsedComposerPromptPreview.tsx`,
       `apps/web/src/components/chat/chatViewSend.ts`,
       `apps/web/src/components/chat/composerContextUndo.ts`,
       `apps/web/src/components/chat/useComposerStash.ts`,
       `apps/web/src/components/chat/useQueuedRunEdit.ts`,
       `apps/web/src/components/chat/useQueuedRunEdit.browser.test.tsx` (the `parkedContexts` slot), and
       on mobile `apps/mobile/src/lib/composerContextClipboard.ts`,
       `apps/mobile/src/components/ComposerEditor.tsx` and
       `apps/mobile/src/components/ComposerContextSheet.tsx`, with the first two's cases in the fork's
       `composerContextClipboard.fork.test.ts` and `ComposerEditor.ios.fork.test.tsx`.
     - The background service ("Background service" above): `apps/server/src/cloud/pinnedRuntime.ts`;
       and the grant holder (its section, Seams): `apps/server/src/cloud/serviceProtocol.ts` and
       `apps/server/src/cloud/bootService.ts`.
     - A shared shell cache (its section): `apps/web/src/connection/storage.ts`.
     - The decision judge's setting (below): `packages/contracts/src/settings.ts`,
       `packages/shared/src/serverSettings.ts` (its cases in the fork's `serverSettings.fork.test.ts`),
       `apps/web/src/components/settings/settingsSearch.ts`,
       `apps/web/src/components/settings/TextGeneratorsSettings.tsx`,
       `apps/web/src/components/settings/SettingsPanels.tsx`, and since 6559 the policy baseline
       `apps/server/src/policy/fixtures/current.json`.
     - `packages/shared/package.json`: the fork's subpath exports, in one block at the top of `exports`.
     - Tundra branding (its section, "Seams in upstream files"): `apps/desktop/src/app/DesktopEnvironment.ts`,
       `apps/desktop/src/app/DesktopAppIdentity.ts`, `scripts/build-desktop-artifact.ts`,
       `scripts/lib/brand-assets.ts`,
       `apps/web/src/components/chat/TimelineToolActivityIcon.tsx`,
       `apps/web/src/components/chat/V2LifecycleRow.tsx`,
       `apps/web/src/components/sidebar/SidebarChrome.tsx`,
       `apps/web/src/components/ui/standalone-page.tsx`, `apps/web/src/branding.ts`,
       `apps/web/src/branding.logic.ts`, `apps/web/vite.config.ts`, `apps/web/index.html`,
       `apps/web/public/manifest.webmanifest`, and in tests
       `apps/web/src/components/chat/McpAppFrame.browser.test.tsx` (its unsupported-server sentence
       says Tundra), `apps/desktop/src/app/DesktopAppIdentity.test.ts`,
       `apps/desktop/src/app/DesktopPreReadyPlatform.test.ts`, `scripts/build-desktop-artifact.test.ts`.
     - App identity ("App identity" above): `packages/contracts/src/ipc.ts` (the `Fork` stage label),
       `apps/desktop/src/app/DesktopEnvironment.ts`, `scripts/build-desktop-artifact.ts`, and their
       tests `apps/desktop/src/app/DesktopClerk.test.ts` (since 6145),
       `apps/desktop/src/app/DesktopAppIdentity.test.ts`,
       `apps/desktop/src/app/DesktopPreReadyPlatform.test.ts`, `scripts/build-desktop-artifact.test.ts`.
     - Mark unread from here (its section above): `packages/contracts/src/orchestrationV2.ts`,
       `apps/server/src/orchestration-v2/Orchestrator.ts`,
       `packages/client-runtime/src/operations/commands.ts`,
       `packages/client-runtime/src/state/threadStatus.ts`,
       `packages/client-runtime/src/state/threadCommands.ts`,
       `apps/web/src/components/chat/TimelineAssistantRows.tsx`,
       `apps/web/src/components/chat/MessagesTimeline.tsx`, and `apps/web/src/components/ChatView.tsx`.
     - Pinned messages (its section): the RPC files above, and
       `apps/web/src/components/chat/TimelineAssistantRows.tsx`,
       `apps/web/src/components/chat/TimelineUserMessageRow.tsx`,
       `apps/web/src/components/chat/AssistantCitationSource.tsx` (one line) and
       `apps/web/src/components/chat/MessagesTimeline.tsx`.
     - Own messages (its section): `apps/web/src/components/chat/TimelineMinimap.tsx`,
       `apps/web/src/components/chat/TimelineUserMessageRow.tsx`,
       `apps/web/src/components/chat/timelineMinimapItems.ts` and
       `apps/web/src/components/chat/MessagesTimeline.tsx`.
     - Tracker rows on a handoff (its section, "Seams in upstream files"):
       `packages/contracts/src/environment.ts`, `packages/contracts/src/orchestratorMcp.ts`,
       `apps/server/src/environment/ServerEnvironment.ts`,
       `apps/server/src/peer/handoff/ThreadHandoff.ts`,
       `apps/server/src/orchestration-v2/ThreadImportService.ts`,
       `apps/server/src/mcp/toolkits/project/handlers.ts`,
       `apps/server/src/mcp/toolkits/project/tools.ts`, `apps/server/src/server.ts` (where
       `ThreadDecisions.layer` is provided), and one line of
       `apps/server/src/peer/handoff/ThreadHandoff.test.ts`: its `box` reads the rows, so upstream's
       moves carry them.
     - Workflow notifications (its section, "Seams in upstream files"): `apps/web/src/AppRoot.tsx`,
       `apps/web/src/components/workflows/useWorkflowEnvironmentIds.ts`,
       `packages/contracts/src/settings.ts`,
       `apps/web/src/components/settings/settingsSearch.ts`,
       `apps/web/src/components/settings/SettingsPanels.tsx`.
     - Run now (its section, "Seams in upstream files"):
       `apps/server/src/workflows/WorkflowEngine.ts`, `packages/contracts/src/workflow.ts`,
       `apps/web/src/components/workflows/WorkflowsPage.tsx`,
       `apps/web/src/components/workflows/WorkflowInbox.tsx`, and the RPC files the thread decisions list
       names.
     - Tundra on the phone (its section): `apps/web/src/components/ChatView.tsx` (imports the
       fork's `chat/ForkChatRightPanel.tsx` as `ChatRightPanel`, and from the same file
       `useForkPanelPresence` as `usePanelPresence`; that file has `useBackClosesSheet`
       and `useCloseOnNavigation`; and `rightPanelPresence.shown` where the floating browser asks
       what is on screen), `apps/web/src/lib/assistantCitationNavigation.ts` (one line in
       `openAssistantCitation`: `makeRoomForChat`), `apps/web/src/lib/assistantTextSelection.ts`
       (`HIDDEN_SELECTOR`: an open sheet hides the page from screen readers, and a quote behind it
       is still marked),
       `apps/web/src/lib/navigationBlockers.ts` (`blockLast`, and
       whether a navigation is still being asked), `apps/web/src/routes/_chat.tsx`
       (`noteFirstLoad`, `rememberShownThread`), `apps/web/src/routes/_chat.index.tsx` (the launch
       to the last shown thread and its one deadline), `apps/web/test/openApp.tsx` (one
       import, `forkAfterLaunch.ts`; a test's browser history and leftover sheet entries are in
       `forkApp.tsx`),
       `apps/web/src/components/chat/ThreadDetailsCard.tsx` and
       `apps/web/src/components/ui/sidebar.tsx` (`useBackClosesSheet`, `useSwipeOpensSidebar`; the
       sidebar also has the `touch-below-md` row), `apps/web/src/components/chat/MarkdownTable.tsx` (finger-sized
       buttons), `apps/web/src/components/settings/SettingsSidebarNav.tsx` with its test
       `apps/web/src/components/settings/SettingsSidebarNav.composition.browser.test.tsx`,
       `apps/web/src/routes/_chat.settings.tsx` (one line each: the hook, its two components, the nav's
       props, and `isSettingsList` in `SettingsScopeBoundary`; the rest is in `SettingsListPage.tsx`),
       `apps/web/src/components/settings/settingsScopeNavigation.ts` (the settings list on a phone),
       `settingsLayout.tsx`, `SettingsBreadcrumb.tsx`, `EnvironmentRow.tsx`,
       `SavedEnvironmentRows.tsx` and `LinkedEnvironmentsSettings.tsx` beside it (classes below md,
       and one description), `apps/web/src/state/shell.ts` (`useEnvironmentCatalogComplete`),
       and for Android's Enter `apps/web/src/composer-logic.ts` and
       `apps/web/src/components/ComposerPromptEditorTiptap.tsx` (`browserClientOs`).
       For the swipe, `apps/web/src/components/ui/sheet.tsx` (the import of `SheetPrimitive` from the
       fork's `ui/swipe-sheet.tsx`, and `SheetHeader`'s class without its `:has()` rule), with `swipeToClose` in
       `apps/web/src/components/RightPanelSheet.tsx` (and `restsClosed` on the line after it) and
       `ui/sidebar.tsx`: after a Base UI
       upgrade rerun `ui/swipe-*.test.tsx`, as they rest on the drawer's behaviour, and look whether
       it still registers the five variables `ui/swipe-open.ts` registers ahead of it. For the glide,
       `apps/web/src/components/settings/AppearanceSettingsPanel.tsx` (the import of `GLIDE_MS` and the description of "Panel
       animations").
       For the Paste button and Android's picture button, `apps/web/src/components/chat/ChatComposer.tsx`
       (`composerTouchButton`, in the closed composer's row and beside the paperclip, and the picture
       input). For the phone's message box, the same file: `phoneBox` and what reads it (the second row,
       the permissions' chip, `PhoneAttachButton` in the paperclip's place, `PhoneRowControls`, and
       `data-phone-composer` on the surface); after a merge look at the pictures of `chat-composer*`, as
       `forkTouch.css` goes by upstream's `data-chat-composer-*` names; and `fallback` in
       `apps/web/src/lib/workspaceFocus.ts`. Also `apps/web/src/components/chat/ComposerAttachmentStrip.tsx` (`onePicture`).
       For the origin chip, `apps/web/src/components/chat/ChatHeader.tsx` (the `Badge` import and
       `min-w-28`); for a long press on Send, `apps/web/src/components/chat/ComposerPrimaryActions.tsx`
       and `ChatComposer.tsx`'s closed Send. For Cite with a finger, `apps/web/src/lib/selectionActions.ts`,
       `apps/web/src/components/chat/AssistantSelectionToolbar.tsx`,
       `apps/web/src/components/chat/MessagesTimeline.tsx` (its `composerInset`),
       `apps/web/src/components/files/FileSelectionToolbar.tsx` and
       `apps/web/src/components/chat/AssistantCitationChip.tsx` (`closedComposer`).
     - Prompt cache row (its section): `apps/web/src/components/chat/ThreadDetailsPanel.tsx`,
       `apps/web/src/components/chat/ThreadDetailsPanel.browser.test.tsx` (`ThreadDetailsContext`
       needs `cache`, so an upstream test that renders it gets `cache={null}`).
     - The use counter (its section): `apps/web/src/components/chat/ThreadDetailsUsage.tsx`
       (`CountShown` in the Cache row's tooltip).
     - Usage limits of many accounts (its section): `apps/web/src/components/usage/UsageLimitsPooled.tsx`
     - The catch-up page (its section, "Seams in upstream files"), where the RPC files above do not
       cover it: `apps/server/src/mcp/McpHttpServer.ts`,
       `apps/server/src/mcp/toolkits/pullRequests/tools.ts`,
       `apps/server/src/mcp/toolkits/pullRequests/handlers.ts`, `apps/web/src/routeTree.gen.ts`
       (generated: keep both routes, then let a web run write it), `apps/web/src/components/CommandPalette.tsx`,
       `apps/web/src/shortcuts/commandPaletteCommands.ts`, `apps/web/src/components/ThreadPopoutHost.tsx`,
       `packages/shared/src/promptLinks.ts`, and
       `apps/web/src/components/sidebar/SidebarUpdatePill.browser.test.tsx`, which adds the
       fork's one button to upstream's counts where it compares them.
     - Navigation entries (its section, "Seams in upstream files"):
       `apps/web/src/components/settings/SidebarNavigationSettings.tsx`,
       `apps/web/src/components/settings/SettingsPanels.tsx`,
       `apps/web/src/components/settings/settingsSearch.ts`.
     - The official app (its section): `apps/web/src/state/desktopUpdate.ts` (`forkUpdateBridge` around the
       desktop bridge, which is what turns the app's own updates off in upstream's app),
       `apps/web/src/components/ServerUpdateAction.tsx` (`OtherTrackNote` in place of the advice for a
       server on the other track), `apps/web/src/lib/bootError.ts` (the failed start's page offers no
       update there), and in `SettingsPanels.tsx` and `settingsSearch.ts`, listed above, the version's title
       and the rows that upstream's app does without.
     - An iPad's mouse and keyboard, and touch ("Tundra on the phone"): `apps/web/src/env.ts`
       (`hasOwnAppWindow`), which these read for `isDesktop`: `apps/web/src/keybindings.ts`,
       `apps/web/src/components/ChatView.tsx`,
       `apps/web/src/components/Sidebar.logic.ts`, `apps/web/src/components/issue/IssuesPage.tsx`,
       `apps/web/src/components/pullRequest/PullRequestsPage.tsx`,
       `apps/web/src/components/workflows/WorkflowReferences.tsx`, with `docs/user/keybindings.md`;
       `focusRaisesKeyboardQuery` in `apps/web/src/components/chat/composerEventScope.ts`,
       `apps/web/src/components/chat/ModelPickerContent.tsx`,
       `apps/web/src/components/chat/ProviderModelPicker.tsx` (as upstream's `isCoarsePointer`, whose
       new uses broke the merge under a name of ours),
       `apps/web/src/components/chat/useFocusComposerOnThreadOpen.ts`; `focusRaisesKeyboard` in
       `focusActivePanelTerminal` (`apps/web/src/lib/terminalFocus.ts`, whose test
       `apps/web/src/lib/terminalFocus.test.ts` stands in for the window it asks), and what `apps/web/src/lib/workspaceFocus.ts`
       asks of `lib/focusKeyboard.ts` (ten marked places); `pointer-coarse`
       classes in `apps/web/src/components/chat/ModelListRow.tsx` and
       `apps/web/src/components/pullRequest/ThreadPullRequestsPanel.tsx` (`PreviewRecentUrlCard.tsx`'s
       and `DiffCommentAnnotation.tsx`'s are upstream's own since 6872, `ProjectScriptsControl.tsx`'s
       (#68559) and `PreviewChromeRow.tsx`'s (#68566) since 7032); the header's menu in
       `apps/web/src/components/chat/PanelLayoutControls.tsx`; and the settings list in
       `apps/web/src/components/sidebar/mainAppLocation.ts` (`noteSettingsEntry`),
       `apps/web/src/components/settings/settingsLayout.tsx`,
       `apps/web/src/components/settings/SettingsBreadcrumb.tsx`,
       `apps/web/src/components/settings/EnvironmentRow.tsx`,
       `apps/web/src/components/settings/SavedEnvironmentRows.tsx` and
       `apps/web/src/components/settings/LinkedEnvironmentsSettings.tsx`.
     - Early resume on room (its section): `apps/server/src/orchestration-v2/UsageLimitRecoveryWorker.ts`,
       `apps/server/src/orchestration-v2/UsageLimitRecoveryWorker.test.ts` (`ProviderRegistry.layerEmpty`)
       and `apps/server/src/orchestration-v2/ProjectionStore.test.ts` (two fields a candidate row has, first in it).
     - Tests on GitHub (no feature): `apps/web/src/components/chat/MessagesTimeline.browser.test.tsx`
       ("MessagesTimeline citations"): a slow page can scroll too late after one wheel, so the test sends more.
     - Slow machines (no feature): `apps/web/vite.config.ts` names one more setup file for the browser
       tests, the fork's `apps/web/test/forkBrowserSetup.ts`. `vi.waitFor`, `vi.waitUntil` and
       `expect.poll` get five seconds from it where the caller names no limit; Vitest gives one, which cases of
       upstream's own overran on a busy Mac. `expect.element` needs none: it waits for as long as its case
       has left. A caller's limit still wins (`apps/web/src/forkWaits.browser.test.ts`). If upstream sets a
       default of its own, drop ours.
     - Tooling: `vite.config.ts` and `knip.jsonc` (rule 4's exemptions, `knip.jsonc`'s in the root `ignoreIssues`;
       it also lists the
       upgrade workflow as an entry of `evals`; since 6559 the lint exemptions sit at the end of
       `vite.config.ts`'s exported `lintIgnorePatterns`, which `vite.i18n-audit.config.ts` shares),
       and `AGENTS.md` (the pointer to this file).
   - Where a fork module stands in for an upstream one (a swap: upstream's file stays as it is, and its
     importers name the fork's), a new importer upstream adds merges clean, type-checks and lacks the
     fork's behaviour. So each such upstream module goes in `SWAPS` in
     `apps/web/src/forkSwaps.test.tsx`, with the module to use and the files that may still import the
     original, usually the wrapper alone. When that test names a new importer, point it at the fork's
     module.
   - Seams the fork added to upstream files: `ComposerBannerStack.tsx`'s optional `content`, the
     first field of a stack item, away from the ones upstream adds, drawn in place of the notice row
     inside the same card (the decisions panel uses it so it keeps its place in the stack with no notice
     header; `ComposerBannerStack.fork.test.tsx` names it; upstream's row is split out as `NoticeRow`,
     which holds its own `useGT()`); and `ComposerPendingUserInputPanel.tsx`
     exports `OptionRadio`, so the decisions panel's rows look like the native ones; and
     `ChatComposer.tsx`'s handle has `submit()` (the seam adds only `submissionBlocked` and
     `submitComposerStable` to its dependency list, as upstream already lists `voiceInputActive`),
     the send button's `submitComposer` (it reports
     whether it refused without a word), which the Tracker's Send draft calls (ChatView wraps the
     composer's `onSend` in `useForkChatView.ts`'s `trackSend` to keep the send in flight, so it can wait
     for the outcome). The Tracker's Edit and Remove use the handle's upstream `focusAt` and
     `resetCursorState`, and its "show in the chat" upstream's `assistantCitationNavigation`. The
     handle's `insertTextAtEnd` takes a fork option, `focus: false` (passed on as
     `focusEditorAfterReplace: false`), so the Tracker can add a line without moving focus.
     `radio-group.tsx` has a fork `segmented` variant of `RadioGroup` and a fork `SegmentedRadio`, the
     same look keyed on a radio's `data-checked` (Parked's add field; the lint forbids borrowing
     `toggleVariants` and restyling a `RadioGroup`). `toggle.tsx` has a fork variant,
     `segmented-bordered` (segmented, with a `muted-foreground`
     border on the selected item), which the Tracker's tabs use: the lint's `no-restyle` rule keeps
     colours out of a Toggle's className, and the approved design asks for that border. If upstream rebuilds the
     banner stack, give the panel the new stack's way to draw a custom card; if it renames the
     composer's submit, follow it; if it rebuilds citations, give "show in the chat" the new way to
     reveal a message.
   - The decision judge's setting, `decisionJudgeModelSelection`, is built like upstream's
     `speechPostProcessingModelSelection` and sits beside it in each place: the schema and the patch
     in `packages/contracts/src/settings.ts`, `resolveDecisionJudgeModelSelection` and its patch line
     in `packages/shared/src/serverSettings.ts`, the `decision-judge-model` entry in
     `settingsSearch.ts` (the row takes it through upstream's `useSearchableSetting`), the "Decision
     judge" task in `TextGeneratorsSettings.tsx`'s `TASKS`, and
     `<DecisionJudgeModelRow />` alone in a fork `tracker` section right after the `text-generation`
     section in `SettingsPanels.tsx` (`ThreadsSettingsPanel`). If upstream reshapes the cleanup setting, reshape this one the same way.
     Since 6800 `useScopedModelDisabledReason` takes the setting's key first, and `DecisionJudgeModelRow.tsx`
     passes `decisionJudgeModelSelection`. Since 6992 the picker takes a `settingLabel`
     (`ChatView.fork.browser.test.tsx` "the Decision judge's model picker says which setting it is").
     `apps/server/src/serverSettings.ts`'s `NULLABLE_MODEL_SELECTION_KEYS` names it too, so removing a
     custom provider clears it (`serverSettings.fork.test.ts`).
     Since 6559 (#57987) `ManagedPolicy.test.ts` wants every manageable setting in
     `apps/server/src/policy/fixtures/current.json`, so the setting has a line there, after
     `continueThreadsAfterServerUpdate`.
     `server.ts` provides `DecisionJudge.layer` to `ThreadDecisions.layer`; the judge calls
     `TextGeneration.generateTranscriptionPostProcessing`, so a rename of that operation lands here.
   - Parked's chip is a composer-context kind added the way upstream added `environment`
     (5e9d56416f): `parked` in `COMPOSER_CONTEXT_KINDS` and `ParkedContextRecord` in
     `KnownComposerContextRecord` (`packages/contracts/src/composerContext.ts`), shaped as
     `UnknownContextRecord` so official builds keep it; its provider text in
     `composerContextReferences.ts`'s `formatComposerContextProviderPayload`, which `formatEnvelopeEntry`
     and the web's `asKnownContextRecord` reach through a `parked` exception to their `"payload" in
     record` test (a new upstream reader of known records needs the same); and on the web a
     `parkedContexts` slot beside `environmentContexts` everywhere that one goes
     (`composerDraftStore.ts`, `composerContextRecords.ts`'s `buildMessageContext` and its
     `parkedContextRecord` and `parkedContextReference`, which stay there though upstream moved
     `environmentContextRecord` to `@t3tools/shared/composerContextReferences` in 6559, when the
     web's `lib/composerContextReferences.ts` and `composer-rich-text-doc.ts` also moved to
     `@t3tools/client-runtime/composer-editor/*`,
     `composerContextPresentation.tsx`, `contextPresentationRegistry.ts`, `UserMessageContextChips.tsx`,
     `CollapsedComposerPromptPreview.tsx`, `ContextChip.tsx` and `contextChipAccents.ts`,
     `apps/web/src/components/chat/ChatComposer.tsx`'s send context, pruning, copy and its detached
     dictation send, `apps/web/src/components/chat/useComposerSend.ts` (with the send context it
     re-reads after an image hold), `ChatView.logic.ts`'s send snapshot, `chatViewSend.ts`,
     `useQueuedRunEdit.ts`, `composerContextUndo.ts`, `composerSend.logic.ts`, `useComposerStash.ts`
     and `composerInlineTokenPaste.ts`, which drop the chip). Most hunks are a `parked` line beside
     its `environment` twin, or set apart from it where upstream's newer lines would conflict; the rest
     carry a `Fork (Parked)` comment, as the lines set apart do. `ParkedContextChip.tsx` is
     drawn as `EnvironmentContextChip.tsx` is, its tooltip through `SharedTooltipTrigger`
     ("Tooltips").
     `chatViewSend.ts` restores a refused send's parked chips through upstream's `withRestored`,
     keyed on `contextId`, as it restores the other kinds. Since 5024 a `/side` command starts its
     side chat with the draft's context (upstream refuses context only while answering a pending
     question); `useComposerSend.ts` still refuses one carrying a parked chip, since the chip marks
     its item sent in the parent thread and Parked stays out of side chats. If
     upstream adds a kind in a new place, add `parked` there too; if upstream reshapes how kinds are
     declared, follow it. Beyond the kind's slots: `ComposerPromptEditorTiptap.tsx` takes a fork prop,
     `restoresParkedChip` (the undo gate), and calls `removesRefusedParkedChips` (which runs the
     fork's `removeParkedChips` from `composer-parked-chips.ts`) at the top of `onSelectionUpdate`
     and of `onUpdate`, before upstream's stale-skill check, whose condition also counts
     `PARKED_CHIPS_REMOVED` as part of the undo; its `insertClipboardText`, which upstream's
     `handlePaste` and (since 5191) `handleDrop` call, strips parked chips right after its code-block
     and (since 6872) inline-code branches (a paste into code stays literal, as upstream has it), so a dropped chip goes the way a
     pasted one does. Since 5319 both it and
     `composerInlineTokenPaste.ts`'s `importPastedComposerText` take upstream's parsed
     `PastedComposerClipboard` (`readPastedComposerClipboard`), and strip its `text`; upstream's
     paste-to-focus, `ChatComposer.tsx`'s `pasteTextAtEnd`, passes that `clipboardPaste` on its
     plain-text exit (the fork's hunk until 6683, upstream's own since), so a paste into a blurred
     composer strips them as well (its case in `ChatView.parked.browser.test.tsx`). If upstream rewrites any of these hooks, keep each call in the same place;
     "Parked items" (Undo) says why.
     `ChatComposer.tsx` builds that prop from the record it kept on delete (its label cleaned, equal
     to the chip's) and `parkedChipRestorable`, and restores the kept record of every returning chip
     the editor lets through. What the chat view runs for the fork is one hook,
     `apps/web/src/components/chat/useForkChatView.ts`: `ChatView.tsx` calls it once and hands each
     result on in a marked line, so few of upstream's lines have the fork's beside them.
     `useForkChatView.browser.test.tsx` runs the hook alone, on an input of its own; the "… the fork's
     hook …" cases of `ChatView.fork.browser.test.tsx` hold what ChatView gives it. The hook
     calls `useParkedDraft` (`ThreadDecisions.tsx`) and passes its
     `actions` to the Tracker and its `chipRestorable` to the composer as `parkedChipRestorable`.
     It also puts `useReopenWithUndo` and `useDismissWithUndo` in the Tracker's actions (`reopen` and
     `dismiss`, so their toasts outlive the panel), and `questionsHeld` (from `threadDecisions`,
     `serverConversationRows` (since 6683, when upstream dropped `serverVisibleTurnItems` for
     per-kind row selections; the hold reads only user messages), `serverProjection`'s messages and
     runs, and `optimisticUserMessages`; "Hidden while a send is judged"), and keys the composer menu's `parkAvailable` and the panel's
     Parked add action on `threadParks` (contracts) of the thread; `threadParks`
     reads `isDelegatedAppThread`, whose parameter `packages/contracts/src/orchestrationV2.ts`
     widens to take the null `delegatedFrom` of client-runtime's `EnvironmentThreadShell`.
     `useComposerSend.ts` passes the thread to `composerParkDecision` (`composerSend.logic.ts`),
     which refuses `/park` on any `parkRefusal` (contracts: why a park is refused, `threadParks`'
     reasons and a move) in `parkRefusalWords`' words, which the Parked panel shows too.
     `apps/web/test/forkFixtures.ts` gives a thread `workflowStep` for the step's cases.
     `packages/shared/package.json` exports the fork's `./parkedReferences` beside its `sessionKit`
     entries; web (`useComposerStash.ts`, `composerInlineTokenPaste.ts`, the editor's paste) and mobile
     strip pasted chips through it. On mobile: `composerContextClipboard.ts`'s import and
     `ComposerEditor.tsx`'s plain-text fallback strip parked chips, `ComposerEditor.tsx`'s
     `pasteContext` ignores a paste of parked chips alone, `ComposerContextSheet.tsx` shows one's words
     before its unknown-kind branch, and `apps/mobile/vite.config.ts` lists its case,
     `ComposerContextSheet.parked.test.tsx`, among its React tests, beside
     `ComposerEditor.ios.fork.test.tsx` (that paste). `t3_park`'s `kind` in
     `thread/forkTools.ts` takes `ThreadParkedKindWord`. In tests: `answerStreamRpc`
     (a subscription the test pushes snapshots into), `runningRun`, `userItem`, `threadWithQuestion`
     and `emitThreadEvent` are in the fork's `apps/web/test/forkEnvironment.ts`, and a thread's
     `delegateOf` (a subagent `delegate_task` started, which has a composer, unlike
     `providerSubagentOf`) in `apps/web/test/forkFixtures.ts`, which upstream's
     `apps/web/test/fakeEnvironment.ts` calls in three lines;
     `core.fork.test.ts`'s `t3_park` case holds its own refusal (a delegated child) and the server's it passes on (a side chat, a
     placeholder), and reads the stored kind through `parkKind`, and `composerSend.logic.test.ts`,
     `useQueuedRunEdit.browser.test.tsx` and `apps/web/src/components/ChatView.logic.test.ts`'s
     `snapshotComposerSend` case
     (since 5864) carry the `parkedContexts` slot, and since 6872
     `apps/web/src/questionAttachments.test.ts`. Since 6872 (#65359) a queued edit's context goes
     through upstream's `queuedMessageEdit.ts`, which the fork's
     `apps/web/src/components/chat/parkedQueuedEdit.ts` wraps: it loads a queued message's parked
     records, lists them with the draft's others and tells when they changed. `useQueuedRunEdit.ts`
     imports the wrapper, `HydratedQueuedEditContext` too (since 7058, #69653, upstream's own no longer
     needs it there, and mergiraf drops it), and writes them back with `setParkedContexts`; `canMoveEditToStash` still keeps an edit with a parked chip out of
     the stash. `ContextHandoffService.ts`'s `"payload" in record` test needs no `parked` exception:
     it reads only comments, annotations, elements and terminals.
   - Most conflicts are two lists growing at once (imports, surface kinds, layers, test cases):
     keep both.
   - `apps/server/src/provider/agentContextBudget.json` is upstream's: take theirs whole. What the
     fork's tools and instructions add is `agentContextBudget.fork.json`; an upgrade
     changes it only when a fork tool or its schema changes. When `AgentContextBudget.test.ts` still
     fails, first look for text of ours that was lost or doubled, then set it: measured minus theirs.
   - Lint rules bind fork files as they bind upstream's. Since 6068: `t3code/no-mock-soup-in-tests`
     (upstream #53201) bans `vi.mock`, `vi.doMock` and `Layer.mock` in tests, and upstream exempts
     its own older tests through `oxlint-plugin-t3code/legacy-mock-soup-allowlist.json`. A fork test
     that mocked before the rule carries one file-level
     `oxlint-disable t3code/no-mock-soup-in-tests -- …` instead (a lowered bar: the allowlist is
     upstream's file, and editing it would conflict at every upgrade). This lists them:
     `git grep -l 'oxlint-disable t3code/no-mock-soup-in-tests' -- '*.ts' '*.tsx'`. A new fork test follows the rule.
     `t3code/require-suppression-reason` refuses `@effect-diagnostics`, so the fork's directives are
     `oxlint-disable[-next-line] effecttsgo/<rule> -- <reason>`.
   - Since 6800 `@t3tools/contracts` has no root export (upstream #64051) and the lint refuses named
     imports from Effect's barrels (#64050): fork code imports `@t3tools/contracts/<module>` and
     `import * as X from "effect/<area>/X"`. A new fork contracts module needs its line in
     `packages/contracts/package.json`'s `exports`, in the fork's block at the top.
4. **On a conflict, re-apply the intent, not the old hunk.** If upstream rebuilt a seam the fork used
   (for example, the right panel's surfaces or the composer's slash commands), attach the feature to
   the new seam the way upstream's own features now do, and record the change here.
   - If upstream shipped a native version of a fork feature, stop and ask the owner; if they agree,
     prefer upstream's and delete the fork's, keeping the owner's decisions above as the acceptance test.
   - Seams already moved: MCP tools that act as their calling thread must carry
     `.annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients)`, or every
     toolkit layer dies at build ("t3_park acts as its calling thread, so outside clients must not be
     offered it"). `t3_park` has it since v0.1.11. Since 5024 `t3_park` sits after upstream's
     `t3_submit_output`, which carries the same annotation: a keep-both resolution that puts the
     fork's tool inside the other tool's `.annotate(...)` chain still parses (ASI) and silently
     drops that tool's last annotation. `AgentContextBudget.test.ts` caught it in the 5024 rebase.
   - **An upstream commit that rewrites thousands of files by script** (6800's #64051: 4184 files'
     imports): put the fork's tree through the same rewrite in a plain commit on `fork/main` first, then run
     `merge`. Both sides have the rewrite then, so git stops only where they differ otherwise, and fork
     files that commit never touched have the new form too. The commit alone need not build, so push it
     with the upgrade, not before. If the upgrade has to be made anew (step 5), run those commands one by
     one: pick this commit onto `fork/main` before the one that runs `merge`, and where the last one stops
     at it, as it is empty by then, go on with `git cherry-pick --skip`. _Not tried yet:_ 6800 did it in
     three rebases. Prove the rewrite first: on upstream's files before that commit it must give upstream's
     files after it.
   - A fix is a commit of its own after the merge, never folded into the commit that wrote the code.
     `git log -S '<text>'` does not see a line changed inside a merge commit: add `--remerge-diff`.
     `git blame` names the merge.
5. **Check:** with everything committed, push the commit to a branch of its own,
   `git push origin HEAD:refs/heads/upgrade/<n>`, where the fork's own test run
   (`.github/workflows/fork-tests.yml`, through `scripts/fork/ci-tests.sh`) takes about 8 minutes;
   `ci.yml` never runs on a push to `fork/main`. Then run
   `node scripts/fork/upstream-sync.ts verify --target <tag>` with that commit checked out, on any
   branch or none. The commit it tested is the one its line "Build with …" names for the push, and nothing
   that `fork/main` has, here or at origin, is missing from it: it fetches origin's first, and refuses
   when that fails. `--head <ref>` only asserts which commit is checked out. It must exit 0. Push and run it again
   after each fix, and delete the branch once `fork/main` is pushed
   (`git push origin --delete upgrade/<n>`). In order:
   - **What is lost fails it,** and so does what cannot be compared: nobody reads a list at night. Put
     it back, or name it as meant to go, one flag each: `--dropped <path>` for a file, or one side's
     whole edit to it; `--dropped '<path>::<test>'` for a test, by the name `verify` prints. A test
     that stopped running can also be named by its `describe`, or by its table's title when that has a
     word of its own (`row %s`, not `%s`). What was accepted is listed at the end: give each a reason
     in the upgrade's report. A name that took nothing is said there too, and fails nothing. `verify`
     asks too often rather than too seldom: a change you made on purpose can be on its lists.
   - **One merge, and plain commits after it.** `verify` judges an upgrade that is one merge of the target
     into what `fork/main` was, and refuses any other before it asks anything: a second merge after that
     one, one before it that origin's `fork/main` does not have (push that upgrade first if it passed; else
     this one stands on one that never did), the target merged with another head or the other way round, and
     one that lacks a commit of `fork/main`. So when something landed meanwhile, do not merge it in: make the
     upgrade anew with the commands the refusal prints, which are the same for every case, in the checkout
     that has `fork/main`. Take them from the newest refusal, as an older one does not bring over what was
     committed since on the upgrade's own branch, which still holds it, or on a detached HEAD, where only the
     reflog has it. Where they stop at the switch ("already exists", "already used by worktree"), nothing has
     moved yet: delete the keep/ branches just made, and take the lines of a new refusal. Only there: once the
     switch ran, a keep/ branch may be all that holds a commit. They keep the old ends by name, each with its commit's id,
     run `merge` on origin's `fork/main` and bring every plain commit over. Where `merge` stops, settle and
     commit, then run the last line. rerere fills in the conflicts it knows; `git show --remerge-diff <old merge>` shows each answer, and what else that merge commit
     held is brought over by hand. Where origin's `fork/main` itself has such a second merge, the commands
     end in the same refusal. Nothing here makes that history: all but the upgrade lands by fast-forward.
   - **What each commit may do,** up to HEAD (`scripts/fork/merges.ts`):
     - The merge changes only the files git did not settle itself, or that stand as mergiraf left them;
       of any other, HEAD needs all that git's own merge had. Any other change is a commit after it, but for
       this file's line on the Nightly. So never fix something else in the merge commit.
     - What the old head (the merge's first parent) and the target have is at HEAD, wherever the file is
       by now, but for what the other took away. A file that is gone is named; so is a test, by its title;
       and a side's whole edit, when the file is as if that side had never made it: the edit is undone in
       it, or it is the other side's copy. A file that a side removed and that is back, or moved, and
       that stands at its old place beside the new one, is such an edit too, whatever its text.
     - One side removed a file and the other changed or moved it: keep it or remove it, and name it with
       `--dropped <path>` either way. Nothing else is asked about that file. One `--dropped <path>` takes
       every loss in the file at that path, and the list of what was accepted has a line for each.
   - **Left open,** what `verify` does not see:
     - The upgrade's own work: a commit may take it back unnamed.
     - An edit that is gone in part, or that another edit replaced, of the same lines or the ones beside them.
     - A conflict settled with a copy from before the old head drops upstream's edit unnamed: only the copies
       that the merge was made of are compared.
     - A file moved in the same commits that put another at its old place: git sees no move then, and what
       the new one lacks is named as gone from the old place.
     - The runs look for the target's copy of a test file at HEAD's path: a table's row lost in a file
       that the fork had moved is not seen.
     - `--dropped <old path>` of a fork test file that got another name accepts any test lost in it.
     - A file that a commit after the merge emptied: it is there, and neither side's copy.
     - A file that one commit removed while another added one of the same text elsewhere: git calls that a
       move, so nothing is named.
     - Two different files that git put at one place, settled with the text of one: the other is not named
       where that place is its own path, of two new files too.
     - A file that one side moved in a folder the other renamed, with a conflict in it of more than half the
       file: it is looked for at the other side's place alone. Its good merge is asked about, and that flag
       takes a real loss of it too.
     - Asked in vain, where both files are there: of two new files at one place, one that came there as the
       other side renamed its folder is named as gone; of two added at that very place, the one put
       elsewhere is named as an edit that is gone. Its flag then takes a real loss of
       either file too. So it is with a new file that is like one the other side removed while it renamed the
       folder. And a file that the merge commit dropped and a later one brought back at a third place.
     - Where a side has some fourteen thousand paths that git's merge lacks, and git moved a file along with
       a folder, git's command line is too long: `verify` stops with `E2BIG` and judges nothing.
   - **What to read.** Each conflicted file and any other in the merge commit, and how it was
     settled (by hand, by mergiraf alone, one side's whole); then each file whose fork patch differs
     before and after the merge, in the merge or in a commit after it. Read each with the commands
     it prints: a hunk lost from a file no test reads (`index.css`, `AGENTS.md`) passes every check.
   - **Quick checks,** which stop it before the slow ones: the replayed conflicts (`surface --check`);
     what the merge or a commit since lost, by the rules above: a file, a side's whole edit to one, a test,
     by its title; a must-run test that is gone; a route tree its generator writes otherwise (`verify` leaves the new one in the working tree to commit);
     a test file no Vite project includes. A fork edit that is gone in part is only listed to read.
   - **check:changed** (the typecheck, lint and the rest) without its test steps, which it names and
     leaves to the suite. A failure on i18n passes when only the fork's own copy drifts
     ("Translation"). Any other failed step is asked of the target, then of the old head, in the
     worktrees below: one that prints at both all it prints here is upstream's own, and passes. The
     suite's list names it again. One the old head did not fail so is either broken by upstream or a
     fix of the fork's that is lost, and no run can say which: it fails `verify` until it is fixed or
     named with `--dropped '<step>'`.
   - **GitHub's run in the suite's place:** a green run does not replace `verify` (the workflow's
     header says what it leaves out); it shortens it. With a finished `fork-tests.yml` run of exactly
     this commit, `verify` reads its reports by test name and runs here only the files it skipped a
     test of (macOS's own, and `scripts/fork/ownDocument.test.ts`, which needs the base's tag to find a
     fork web file without its opening comment) or did not report. A run with a job missing, cancelled
     or without its report is named, and the suite runs here, as it does when the reports are another
     version's; one still going stops `verify`, to go on with `--resume`. Its jobs on GitHub's Macs
     (`mac`) are not read: their files skip in the other jobs, so they run here, and `verify` prints
     what became of each job. One that got no runner, or still waits for one, holds nothing up. One
     that ran and did not end in success fails `verify` until a later one of its name passes, in any
     attempt or run of the commit; so does a red Linux job whose report cannot be read. Read it, then
     run it again with the command the line names, or name it with `--dropped '<job>'` when no runner
     comes. That is also the answer to a job that "ended cancelled" because a landing by fast-forward
     started a second run of the commit, which cancels the first. When gh does not answer, no one can
     say that no job is red: `--resume` once it does, or `--dropped jobs`. Each package of a job is
     judged by itself, by its exit code and its report, whatever another one failed on. One that
     wrote no report, or failed and names no failure, fails `verify`; so does a failed step beside
     the tests, whatever the old head's run said: what failed in it is in no report. An error that
     names no test file does too, unless the job said the same in GitHub's run of the old head. Run
     the job again, or name it with `--dropped '<job>'`. A test that failed there and passes here
     alone fails `verify`, since only GitHub can settle it: rerun its failed jobs (`gh run rerun
     <run> --failed -R <the fork>`), then `verify --resume`. One that failed in GitHub's run of the old
     head too, with the same message (at the same line of a test file nobody edited in between), was red
     there before the merge: it passes, on a list of its own, unless two tests of the file share its
     name there or at HEAD, or it passed in one job of either run and failed in another: nothing then
     says which of the two failed. One that run has green, or whose
     file the old head does not have, the merge or a commit since broke: where a rerun fails too, a
     commit mends it. Any other can be named with `--dropped '<path>::<test>'` (an error outside the
     tests, by its file) when a rerun says it again; its line says which of the two holds. All this
     holds too for a test this Mac skips or does not have, here and at the target, and for an error
     outside the tests of a file with no test that runs at either.
     Without a readable run of the old head nobody can tell, nor of a package that wrote no report in
     it, which `verify` prints. `gh run rerun <old head's run> -R <the fork>` makes reports again that
     are missing or have expired: do that first, and name such a failure only once they are read. It
     does not help with another version's words: it writes the old ones. So a raised `FORMAT` (below) is
     landed, and run on GitHub, before the next upgrade.
   - **The full suite, each test once** (without such a run): every workspace package's own `test`
     script side by side (`suiteWidth` in `scripts/fork/suite.ts` says how many), `t3` in four shards,
     and once from the root the test files no package runs (beside GitHub's run these are known at the
     start, and run beside the packages). One that wrote no report, failed and names
     no failure, or left an error that names no test file fails `verify`: `--resume` runs it again, or
     name it with `--dropped '<package>'`, as its line does. A named one is not run again: what was
     read is what is accepted. The name does not stand for test files: those of a package that wrote no
     report never ran, also where GitHub's run has them with a skipped test, and fail `verify` until
     they do. It is not compared with the target.
   - **Whose failure it is.** Each file that failed runs again alone; what fails twice runs once more
     at the target, in a worktree beside the checkout that it makes and removes. _New_ failures (fail
     twice here, pass there or are not there) fail `verify`: fix each in a commit and run it again. So
     do those that _fail there for another reason_, or by a name that two tests share or two runs differ
     on, which can hide what the fork broke. One that was red here before the merge too is no exception, as the fork broke
     it then. _Upstream's own_ (fail there with the same message, at the same line of
     the test) and _unsteady_ (passed alone) do not; compare them with "Known noise" and add what is
     missing there. Before it calls one upstream's own, `verify` asks the old head, and where that
     passed it, the base: what passed before the merge and not at the base is a fix of the fork's
     that is lost, and fails `verify`, as does a commit that gives no report. What passed at both,
     upstream broke; its line says so, as it says where the old head has no test of the name. A
     failure whose test passes only in company is new. A test that failed with two messages is
     sorted by each, and so is each error outside a file's tests: one that the old head did not have in
     the same words, at the same line, is a fix that may be lost, unless the base's file had no error.
   - **What a run said** comes from the fork's own Vitest reporter, `scripts/fork/report.ts`, in the
     other commits' worktrees and on GitHub too; no text output of a test run is read. Vitest's own
     JSON report keeps one error of a file, none of a `describe`'s hook and none that no test
     caught, and calls a test that a broken hook or layer kept from starting skipped, as one its author
     skips: this one has the two apart. One that skipped itself as it ran did start, so it stays
     skipped, also where a hook above it breaks after it. The runs of a file that two projects or two
     packages include are read as one: a test that runs in one hides that it stopped in the other. Of
     two projects' runs at the target or the old head, a test that one gates and a broken hook holds
     in the other reads as taken away there. No file is in two today. An error is told whole: its
     name, message and diff, its lines of the test file, and every field it has, a cause and the parts of an
     `AggregateError` among them. One of no test file has every place it came through instead of the
     lines, but for those in `node_modules`, whose folders carry a version. Messages are compared
     so, but for temporary paths, ids, times, a host's port, and an error's `pid`, `port` and
     `errno` (its `code` says which it was): another field that changes from run to run, as a date
     does, makes one failure read as two, and `verify` then asks about it. Reports of two versions
     (`FORMAT` there) do not compare: raise it when the same failure reads otherwise than before.
   - **Tests that stopped running.** A skip, a gate, a config or a shorter table keeps the suite
     green. A test that ran both before the merge and at the target, and does not run here, fails
     `verify`; so does one that ran on one side alone, unless the base ran it too: the other side
     then took it away. A test this Mac skips and GitHub ran before the merge (Linux's own) ran at the
     base too where the fork had not edited its file and the base skips it here: so one that upstream
     renames or removes is not lost. A failure on this Mac or on GitHub does not stand for the other's run: a
     test that ran there before the merge and now only fails here has lost what may have been its
     one green run, and counts as stopped, red before or not. One that passed when its file ran
     alone here, as often as beside the others, is unsteady instead; what fails or is skipped only
     there counts like the package's. Only a file with a sign of it (a name that ran before, a skip,
     such a failure, a changed fork patch, a title with no test of its own, a file that breaks
     before its first test, a run of the target or the old head, made for a failure, that has a test
     this one lacks, and, where GitHub's run of the old head does not name its tests, two titles
     that one name fits) is asked about: at the target, then at the old head, then at the base for a
     test that one side alone ran, each in a worktree of its own. GitHub's run of the old head answers in
     its place where GitHub ran both heads: the file has no failure, error or skipped test there, its
     job left nothing unsaid, that run names every title in the old head's text of the file, no name in
     it fits two of them, and HEAD lacks no test of that run or of the target's here. A test that only
     macOS registers and the target does not have, whose title the text does not show, or shows as that of
     a table with rows for Linux too, is then not noticed. `verify` prints how
     many files were read there and how many were asked here: many more here than before is a rule
     that stopped working. What a failure in a second package
     had run of the file at the target or the old head is read with those; not at the base, whose
     runs can only clear a test. A package runs its files together, `t3` in four shards, and one
     that fails there again alone. Where one of the three has the file and gives no report of it,
     `verify` says so and fails. A file that breaks there before its first test counts as that too.
     At the target or the old head it is only listed, and fails nothing, where the file breaks here
     too, or where such a failure is the only sign of it and no run of that very test is lost. The
     comparison goes on either way, by name: at the one that did not answer, what the base ran
     counts as there, and so does, at any of the three, a test that a broken hook or layer kept from
     running: that commit did not take it away. Where the file or the hook broke there, though not
     where there was no report, a test that a break keeps from running here too is no new loss, but
     for one that the target runs, and one that GitHub ran before the merge and does not run now
     though no break keeps it from that. What ran before the merge and passes so, for a break that
     the target has too, is named on a list of its own. It fails nothing, and no `--dropped` takes a
     test off it: quote it in the upgrade's report. GitHub keeps a run's reports for a week: without
     the old head's, a row that is gone from a table shows only in a file with another sign. Without
     GitHub's run of HEAD, the tests it ran before the merge and this Mac skips are counted by file,
     and what it had green then and fails here as at the target is listed with its words. Neither
     fails `verify`: only a push to `upgrade/<n>` says whether they still pass. What can still pass
     in silence, each with its reason, is listed in `scripts/fork/tables.test.ts`, which tries every
     combination.
     `scripts/fork/verdict.test.ts` holds the whole verdict to what this step promises, for the
     states of a test and of an error beside it, for fewer of a second test and of two of one name,
     and for random ones of two tests. It lists where a choice breaks a promise. On each push its
     tables leave out a failure or a skip beside an error at the commits that HEAD is held against, and
     a broken hook at the base and in GitHub's old run; only the random states and a few cases by name
     have those. After a change to `verdict.ts`, `stopped.ts`, `suite.ts` or `losses.ts` there, run
     it with every state too, some six minutes:
     `T3_FORK_EVERY_STATE=1 vp test run scripts/fork/verdict.test.ts`.
   - **Tests that must run:** `MUST_RUN` in `scripts/fork/verify.ts` names the fork tests that guard
     what breaks in silence, and `verify` fails when one of them did not run or was skipped. Add a
     test there when nothing else would show the break.
   - The checkout must stay as it was: at each save `verify` asks git for another commit, an edit or an
     untracked file. After one it cannot pass, and what it had saved is gone, though the edit is put back.
     One made and put back between two saves (minutes, in the suite) is not seen. `preview`, `surface`
     and `merge-tree` may run beside it: the `.merge_file_…` git writes there meanwhile is not counted.
   - Each result is saved as it ends, in the git common dir. When a run is cut short, `--resume` goes
     on from there for the same commit, and runs again what ended red with no failure to name and is
     not named with `--dropped`; a new commit starts over. It also removes the worktrees that run left, and stops at one that is at
     another commit or has changes: someone may work in it.
   - `vp run i18n:check` is expected to fail on fork keys only; see "Translation". What none of these
     reach (a live run, the build) is steps 6 and 7.
6. **Live check:** on a dev server on an isolated home, never `~/.t3`. Reseed it first, since the
   schema moved: `node apps/server/scripts/migrate-dev-db.ts --base-dir "$PWD/.t3"` (reads `~/.t3`
   read-only; its fork tables come along, but not the phones that take alerts: neither this nor
   `--drop-resumable` leaves a push address in a copy). Then `vp run dev --home-dir "$PWD/.t3"`: outside a
   linked worktree dev otherwise uses `T3CODE_HOME` or `~/.t3/dev`, which every such checkout
   shares and the reseed did not fill (since upstream 4c099280f6 a home of `~/.t3` also lands on
   `~/.t3/dev`, never the live `~/.t3/userdata`).
   - If the startup pairing URL does not sign in, mint one from `apps/server`:
     `node src/bin.ts pair --base-dir <checkout>/.t3`.
   - Use a desktop-width window (the strip is not shown on mobile widths). Before typing `/park`,
     switch the thread's model to `Replay (dev)`: if the intercept ever fails, the text goes to a free
     provider instead of starting a paid turn.
   - A seeded thread with open questions shows the question panel and the Tracker panel; Accept adds a line
     to the composer, selects it and moves to the next question; `/park x` parks without sending; a thread with
     a `claude.ai/…artifact/…` link lists it in Artifacts; the server log has no schema errors. With a
     cheap Claude Haiku thread (Supervised, scratch project) also: `/park` mid-run and `t3_park`.
7. **Build:** `.env` must exist (`cp .env.example .env`, once per checkout; gitignored). Without it the
   app is built with T3 Connect off and cannot reach machines linked through T3's relay. The values
   are upstream's public production identifiers, the same ones official builds embed. Then run
   `scripts/fork/build.sh`: one at a time per checkout, it installs the dependencies (`vp i` with the
   lockfile as committed, after `pnpm install` in a fresh clone, which has no `vp`: "Installing"),
   moves the old build to the trash, clears any update feed, and stamps the version
   from the upstream tag below HEAD and a build number (`v0.1.11-nightly.20261117.4825` becomes
   `0.1.11-fork.20261117.4825.<n>`, see "Background service"). Without the stamp the app reported
   package.json's older version and linked clients called it out of date; a `-nightly.` version would
   rebrand it "T3 Code (Nightly)". It then builds the background service's runtime archive at the same
   version and smoke-tests it (see "Background service").
   The build must not contain `app-update.yml`. `scripts/fork/install.sh` refuses a build without
   T3 Connect or without a `-fork.` version. Known limits of the `-fork.` version, both unused today
   (Fable 5.2 review, 2026-11-17): an SSH environment started from the fork asks for a
   `v0.1.11-fork.…` server release that does not exist (`DesktopSshEnvironment.ts` passes the app
   version as `archiveVersion`); and a linked server whose core version is below the fork's is offered
   an update to `t3@<fork version>`, which fails. If either is needed, map `-fork.` back to the base tag's
   `-nightly.` at those seams. A killed build can leave the stamped version in tracked `package.json`
   files (the build rewrites and restores them); `git checkout` them. Only after every check passes,
   the push `verify` names (`git push origin <commit>:refs/heads/fork/main`). Never force it: git refuses the push when origin holds a commit from
   another machine, and that commit is then merged in (`git pull --no-rebase origin fork/main`) and
   `verify` run again.

## Installing

On a Mac switched to it, "The official app" has the commands; the same scripts without `--official`
refuse there. The rest of this section is Tundra's.

`scripts/fork/install.sh` installs `Tundra.app` from `release/` beside the official apps and
moves a background service it stopped to that build; its header says when it refuses, what it puts
back after a failure, and what it prints. The first start of a newer build migrates `~/.t3` one way,
so before it installs anything it copies the live `~/.t3/userdata/statev2.sqlite` to
`~/.claude/trash/` (SQLite's online backup, integrity-checked): that copy is the only way back.
Installed, the app is registered with LaunchServices (`lsregister -f -R -trusted`), so Spotlight and
launchers find it at once (MAIN-128); a failure there only warns. The app it moved to the trash is
unregistered there (`lsregister -u`), so LaunchServices does not keep a second copy of the bundle ID
that a launcher could open (the work Mac's first Tundra install, 2026-12-12); a failure only warns.
The first Tundra install moves the pre-rename `T3 Code (Fork).app` to the trash as it would a
previous build, says so in one line, and puts it back where it was after a failure, unless the new
app could not be taken back out: it then names where both are ("Tundra branding").

**Automatically** (the default, MAIN-106): at the end of `/t3code-fork upgrade` or `ship`, after the
push and the build, the agent runs `scripts/fork/auto-install.sh` and tells the owner T3 will close
and reopen. It returns at once, having handed the work to a one-shot launchd job that waits until no
run is active, quits every T3 Code app, stops the service, and runs install.sh, opening the fork
again itself only when something failed and no T3 Code app runs. Its header says what counts as
active (a workflow run only while code of it runs: `active_runs`), how long it waits, where it
logs and how its last line reads, and why a launchd job rather than `nohup`.
install.sh also copies the daily upgrade workflow into `~/.t3/workflows`. With upstream's own app
official.sh does, and keeps the nights' workflow up to date on a Mac that has it ("The overnight run").

**The first install names the machine's role** (the owner's Q77; "The daily upgrade workflow",
Roles): `scripts/fork/auto-install.sh --role upgrader` on the personal Mac, `--role installer` on
every other machine (the work Mac). It passes the flag to install.sh, which records it; later
installs, the workflow's own included, keep it. An install that names none where none is recorded
installs the app but not the workflow (a copy from before roles goes to the trash), and says so;
auto-install.sh's last line says so too.

An installer builds in its own checkout, so it first needs what `build.sh` needs: `~/repos/t3code` on
a clean `fork/main` with `origin` and `upstream` remotes, the repo's `.env`, and Rust (`cargo`) with
the `aarch64-apple-darwin` target, for the resource monitor the desktop build compiles
(`scripts/build-desktop-artifact.ts`). The workflow's build runs in the T3 server's environment, which
under the background service is its launch agent's: after the first install, check that `plutil
-extract EnvironmentVariables.PATH raw ~/Library/LaunchAgents/com.t3tools.t3code.service.plist` finds
`mise`, `jq` and `cargo`. A fresh clone needs nothing more: it has no `vp` yet, so
`scripts/fork/build.sh` installs the dependencies itself first (OPEN #19).

To be offered the upgrade ("The daily upgrade workflow", When the upgrader has not upgraded), an
installer also needs what the workflow's `canUpgrade` checks before each offer: a T3 project at
the checkout (the upgrade's agents start in it; the upgrader checks this too), push access to
origin, the t3code-fork skill at `~/.claude/skills/t3code-fork/SKILL.md` (a link into its repo), and
a checkout whose author and committer emails (`git var`, so `user.email`, `author.email`,
`committer.email` and the environment) are fork/main's committer's, as the merge and its fixes are
committed with them into a public repository. The upgrade also needs, unchecked: `gh` logged in (`upstream-sync.ts
plan` reads upstream's releases), `~/.claude/rules/` for the simplicity review, and the Fable and
Opus models in the `claudeAgent` instance.

Whether macOS asks before osascript, run by the job, may quit an app (Automation consent) is
_unverified_; a refusal ends the run with `FAILED` and nothing installed.

**By hand** (the fallback):

1. Quit every T3 Code app, then run install.sh from a terminal T3 did not start.
2. The first time only: turn Local environment off in Settings → Environments, then run the
   command install.sh's last lines name (`~/.t3/runtime/versions/<version>/t3 service install`).
3. Pair the app with `http://127.0.0.1:3773` (the first time only).
4. Read the doctor's "T3 Code" step install.sh printed (or run `./doctor.sh` in the dotfiles repo).
5. The first install that prints "Placed the grant holder": grant it once ("The grant holder",
   Owner).

If the app will not open after a first service install: `~/.t3/runtime/versions/<version>/t3 service
uninstall`, then reopen it.

### The overnight run

A night makes the next build, and the morning puts it in and tells the owner what came with it. The two
halves share the folder `~/.t3/fork-night` and nothing else, so each can be killed at any point. The first
is `evals/fork/overnight.ts`, a T3 workflow that starts at 22:00 and only lists the steps; each step is a
call of `scripts/fork/overnight.ts`. The second is `scripts/fork/morning.ts`, run by launchd.

- **Setting it up:** `node scripts/fork/nights-setup.ts`, once, on the upgrader's Mac. It makes what is not
  there yet: the clone, T3's project for it, the workflow, and the morning's job with the PATH that T3's own
  service has. It then names what is left to a person, as `pick` does each night. The nights stay off.
- **The switch** is the file `~/.t3/fork-night/on`. Without it nothing runs and nothing is told. Its lines
  are settings: `nights: tue wed` names the nights that are due, and `land: yes` lets them push fork/main.
  Without the first no night is due, and none runs. A word in it that is no day holds every night until it
  is mended, and each evening says so; a night at work then does not push. Without the second a night stops
  before the push, and the report says "ready, say go". Each report ends with both settings and with how to
  turn the nights off.
- **The night's steps**, in order: `open`, `pick`, `claim`, `ready`, an agent's merge, `join`, `gate`, two
  reviews, `review`, `build`, `trial`, `land`, `candidate`. Without a newer Nightly it only builds fork/main,
  and those from `claim` to `review` but `ready` fall away. One P1 sends the merge back to its agent, once.
  None starts after 10:00, and a script ends after 12 hours, as T3 cancels no step that is at work. T3 runs
  one night at a time and has no limit for the wait: one that it never ended would keep the next from
  starting, which the report at 10:00 then says.
- **The scripts are fork/main's**, fetched and copied into the night's folder when it begins, so neither the
  merge nor an install changes them under it. `bin` leads to the last night's copy, and the morning's job
  runs from there.
- **What may be pushed:** from the clone `~/repos/t3code-night`, which no other session works in, only the
  night's branch `upgrade/<n>-<date>`, the claim, and in `land` the one commit that passed the gate, the
  reviews, the build and the trial, on top of the fork/main it was tested with. The clone's own
  `.vite-hooks/pre-push` refuses the rest. git runs it from `.vite-hooks/_`, which it ignores and each
  install makes anew, so `ready` proves that it does, and the gate once more after its install. That stops
  an accident, not an agent that sets `T3_FORK_LAND` itself. The gate and the build each look before and
  after that the clone is on that commit with no change in it; an edit put back while they run they do not
  see. No night takes up a `verify` that was cut off (`--resume`): each is a fresh one. A `land` that was
  killed is run again: it goes on where fork/main has its commit, and else pushes as at first. After "say
  go" a session of the day pushes it there:
  `T3_FORK_LAND=<commit> git push --no-follow-tags origin <commit>:refs/heads/fork/main`, with `cleared` of
  `night.json` as the commit, and only if fork/main is still at its `start`.
- **What else is in the clone** (`clone.ts`) goes before the merge, before the gate installs and before the
  build: it holds its commit, the installed packages and the `.env` of `~/repos/t3code`. Every file of the
  commit is written anew, as git can be told to show no edit of one. Then, and once more after the gate and
  the build, each is compared with the commit byte for byte, line ends apart, and git reads none of them: its
  own settings (a filter, a sparse checkout) can have it write another file and say nothing. Where one
  differs the night ends, and no later night takes such a setting back. The way out is a new clone: add the
  lines of `~/repos/t3code-night/.git/fork-builds` to `~/repos/t3code/.git/fork-builds`, as a night asks
  there for the commit of the build that runs; remove `~/repos/t3code-night`; run
  `node scripts/fork/nights-setup.ts`. What an agent changed inside `node_modules` stays. A worktree that a
  killed `verify` left is removed; any other holds the nights until a person removes it.
- **The gate** is `verify` and what `verify` cannot see: a merge that changes what checks it (`CHECKS` in
  `gate.ts`, and the ceiling) ends the night. So does what it gives up with `--dropped`, as the owner decides
  on that, but for two kinds that both reviewers must agree with: a job of GitHub's, and a file or a test in
  one that upstream has and the fork never changed. What the gate cannot place is the owner's.
  `join` takes one history alone: the Nightly merged once into the fork/main that the night began on, plain
  commits after it, and every reviewed commit still among them. Where something else landed on fork/main
  meanwhile, the night ends and merges nothing of it, and the next one starts from it. `verify` refuses such
  a merge too, so a landing while the gate waits for GitHub ends the night there, in the same words.
  Where `verify` found a fault of the merge's own, that is told first.
  `CHECKS` has each file that a Vitest config runs before its tests, and gate.test.ts fails at one that it
  lacks: a Nightly that brings one ends the night, and a session by day adds it.
  No script watches tests, the scripts that only build the app, `package.json` files,
  `pnpm-workspace.yaml`, `.pnpmfile.cjs`, `patches/`, `knip.jsonc` or tsconfigs; the reviewers are told to.
- **The claim** is the daily workflow's ("The claim between machines"), so a night and a run by hand never
  upgrade at once. Its line `unproven` names what a night pushed and this Mac does not run yet: the other
  Mac's scheduled run does not offer to build that for a week. The morning lets the claim go once the night
  is over, and once more when another version runs here, which is what proves a commit. `released` in
  `morning.json` notes for which version GitHub was asked, so it is asked once for each; a refusal is tried
  again at the next tick and holds no report back. Another Mac's claim is never touched.
- **One tick every ten minutes** looks at the Mac once. `morningRules.ts` decides from that alone what is
  written, started and told, and `morning.ts` carries it out in the order that `tick` there numbers: a tick
  that was killed between any two writes repeats a step and skips none. A restart or a sleep costs ten
  minutes. The file `tick` is written last, by a tick that broke nothing. Nothing is started from 03:25 to
  03:36 and from 06:25 to 06:36: another job of this Mac's loses its answer under load. The `night.json` of
  a night of now is read once more where its run ended since the first look.
- **A candidate** is a folder `candidates/<commit>` laid out like a checkout, so `auto-install.sh` runs from
  it unchanged. Without its `candidate.json` it is none. From 06:40 to 10:00 the newest goes in, if fork/main
  on GitHub has its commit, it has what runs, and its archive is the one that was tried: one build a night,
  and none in a night in which an install ended, by the time of its job's last word. After a person went
  back to an older build no night installs until something newer is put in by hand: `last` holds the newest
  version that ran here, read from what runs and from the installer's `previous/from`, so a build that ran
  between two ticks counts. One that what runs already has is dropped in silence, and so is one whose
  commit is in `undone` and which does not run: that it went back was told then.
- **An install that is open** is the file `install.json`, written before its installer is started and
  removed only once its end is told. It lives through 22:00, a restart and a go-back. It holds the names of
  the settings, keys and sign-ins of before the first start, so a loss is named at the end whatever was
  started in between. A result is this start's unless its `pid` and `at` are those of the one that lay there
  before. An installer that a kill, a logout or a signal ended (`signal` in `result.json`) says nothing of the
  build. Where its build runs all the same and nothing is half in, that is the end, told at once: a second
  job would stop T3 and put the same build in again. Else it is started again, twice at most, and then told
  and left, its commit in `undone`: with T3 half in at any hour but the quiet ones, and else only from 06:40
  to 22:00, as a start waits up to three hours for the agents and must not reach a quiet window. So an app
  window that a cut job closed between 22:00 and 06:40 stays closed until 06:40; the server runs. A start
  counts as a try, whether a job came of it or not. While the morning lasts, one that GitHub gave no answer
  for stays open. A start that was refused is told with the installer's own reason. While any process of a
  dead installer's group lives, the install counts as running.
- **The report** is a thread a night in the project of `~/repos/t3code-night`. An install's end is told at
  once, whatever is known of the night; how the night went is told once it is known, and what only waits
  goes with it in one message. Each is told once (`said` in `morning.json`, which notes only what a message
  held), an install that is half in each time that comes about, and an earlier night that nobody was told
  of gets its own message. A night's run has stopped only where T3 names its end: with one that is paused
  T3 goes on by itself, up to three times, and then it waits for a person; at 10:00 it is not ready, like
  one that runs, and its line says that the run is paused. An end that T3 took no message of is told as it
  is by then, and not as "did not go in" where its build ran: a build that runs, or that ran until the
  owner put in another (`previous`), went in. Where neither it nor the version from before it runs, or
  `previous` is not what it was at the first start (`from.previous`), something was put in since, as an
  installer writes `previous` only once its new server answered: the report says only that its installer
  did not finish it and which build runs now, with what its note knew (no night tries it again, or why it
  was not started again). Ceiling: installs since then, with no calm tick between, that leave `previous`
  as it was at the first start and the version from before running (the build in, then the build that
  `previous` named, then that version again): the end is told as noted. While its own install is half in, it is
  told as noted. With another install half in, the letter of an end that put its build in says that
  install's line too, and not to open the app, so `t3-down` says both. While an
  installer works, no end asks for a repair: one that did not put its build in says that an installer is
  at work, and `unfinished` is not noted, so an install that is left unfinished is told of then. A build
  that was kept is dropped at the tick that finds it in. The first half looks for
  the owner's answer in the thread that `morning.json` names: the one that took the night's question, and
  until then the night's first. A question that a run leaves after 10:00, when its night was told, is not
  sent: the next night holds on it, and that hold quotes it. With an end that put a build in comes `changes.ts`'s list since the last
  list the owner got. The agent then writes a short version, which `changes.ts --summary` holds to the list:
  refused once it is asked again, and refused twice, or silent for 20 minutes, it is told that the list
  stands. A look that gave no answer, as a signal ended it or it never started, is one of the two. A
  problem of the list's own refuses no answer. One of these messages that the thread holds since the
  letter that asked (`asked.words`), as T3 took it without an answer in time, is noted and not sent again. A
  refusal of this script's (a message of the agent's that begins so is an answer) that is held so began
  the second asking, whatever the agent does by then, and its 20 minutes run
  from the tick that found it. Nothing is sent to a thread that waits for the
  owner's answer, or that is archived; in an archived one the asking for a short version ends, unsaid.
- **Words that this script did not write** (a night's reason, notes and question, an installer's reason, the
  list, what `changes.ts` refused) go only to a thread on Supervised, as anyone can write a subject of
  upstream's. Elsewhere the report says in its own words how far the night came, names the file that holds
  the rest, and the next list owes this one. A thread that was made off Supervised gets none of them later:
  once the project is on Supervised a new thread is made. A database that cannot be read, as with T3 half in,
  counts as not on Supervised, and a list that is owed then says that it could not be read. The name of a lost setting or sign-in goes to any
  thread, cut to 60 characters and with all but letters, digits and a few marks replaced (`plain`).
- **A new thread is named** `<night>: <each of its lines>`, in this script's own words. T3 gets two minutes
  for a message and may have taken it all the same, and a kill can come before the note. So each telling
  that is noted leaves its thread and the hash of its words in `morning.json` (`took`), and where `t3-down`
  named a letter before the tick, T3 is asked first: the night's thread, though it waits for an answer by then, or a thread of the
  letter's name, took it if it holds the letter's whole text more often than a telling of these words was noted there
  (`tookIt` in `morningRules.ts`). Else it is sent, in another thread where need be, as T3 allows two of
  one name. Told twice: a letter whose words, or whose line in `t3-down`, changed in between; one whose
  thread the owner renamed; and one that T3 took late into a new thread, as the night's own waited or was
  not on Supervised, and that the night's own takes at the next tick; and one that the
  night's own thread took late, where T3 does not show that thread at the next tick. Ceiling: words that T3 took unnoted
  and that were not due at the next tick stand for their next telling, where T3 refuses that one, or a
  kill or a break cuts it or the tick between. GitHub gets two
  minutes for the fetch.
- **What T3 cannot say** is in the file `t3-down`, which the Board reads. It is written before anything on
  the disk says that a message is owed, and goes only once T3 took every message; a tick that broke adds
  its error to what is owed there. Its first line is the Unix time of the tick that first wrote it, kept
  for as long as the file stands, as each write makes a new file; the text follows from line 2. The note
  of a job that broke keeps its time while every tick breaks, though each tick's own writes take the file
  away first: a tick that is well ends it. It may carry the time of what was owed before the break, so the
  Board alerts sooner, never later.
- **A night's folder** (`<date>`, the evening's) holds `night.json`, the first half's; `morning.json`, what
  the ticks told of it; the page of every change; and `trial.log`, which can quote the owner's words. It is
  deleted after 30 days. A trial's leftovers go at the next tick, but not under a night that still runs,
  nor while a trial holds the nights' lock.
- **The walk test** (`morningWalk.test.ts`) runs the rules over seeded random histories of ticks, kills, a
  job that breaks, installers, an owner and a T3 that does not answer, or takes a message and does not say
  so, against a small model of the Mac, and names the seed of a failure. What the owner has is read from
  the texts that the model's T3 took (a question, a note, a tail, that T3 is half in), by patterns that
  each match their own lines only, and never from a letter's fields. Of what the rules noted it reads
  `said`, for an earlier night's question alone, and a night that `said` newly counts as told must be in
  those texts. The ceiling above has an event of its own, and the model takes it as told. `MORNING_WALK_SEED=<n>` runs that one again,
  `MORNING_WALK_LOG=<lines>` shows more of it, and `MORNING_WALK_SEEDS=<from>-<to>` runs those seeds, 1000 at
  most as a test has a minute, says how many it walked and names each that fails; a range that names no seed is
  an error (`seedsOf`, which has a case of its own). `morning.test.ts` holds the script to what the rules decide,
  in a sandbox home, against a stand-in for T3. What the script reads of `thread show`, `thread list` and
  `workflow show`, and what the stand-in says of a thread, is typed by T3's contracts; the answer of
  `thread start` is the server's own. Its last case runs the real installer and is skipped off macOS, as
  the installer's own tests are; GitHub's job `mac` runs the file too. Where T3 ended, the reason told is
  what it said: an error beside an end (EPIPE, where T3 refused before it read the letter) is not T3's.

| It fails or is killed at | What the morning does                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| the night's start        | "Last night did not start", at 10:00, with what is off                                                                                  |
| a step of the night      | held: told at the next tick with its step and why; killed: once its run in T3 ended, or at 10:00                                        |
| the push of fork/main    | also tells whether fork/main has it all the same                                                                                        |
| the wait for an idle T3  | the candidate stays for the next morning                                                                                                |
| the installer's start    | a first one is tried at the next tick until 10:00; one after a cut is told with its reason, and tried again                             |
| the install              | it went back: dropped, commit in `undone`; cut off: started again twice at most, or found in; not put right: told at once, for an agent |
| the report               | tried again at each tick, `t3-down` saying it meanwhile; what T3 took before a kill or without an answer is found there, not sent again |
| a tick                   | the next one                                                                                                                            |

## Outside this repo

- session-kit stands down from what the fork owns (finding and judging questions, `/board` parking
  and the `park` tool) when `T3CODE_OWNS_BOARD=1` is in the agent's environment. The fork's Claude
  adapter sets it (`ClaudeAdapter.ts`, `ClaudeAdapterV2.ts` before 6253, beside `T3CODE_THREAD_ID`); official builds never do. Keep
  it on every upgrade: without it session-kit and the fork both track questions. Keying on
  `T3CODE_THREAD_ID` was wrong, because official builds set that too, and session-kit would go quiet
  inside an official T3 that tracks nothing natively. Dotfiles PR #596.
- session-kit's reply.ts and judge.ts carry the logic the fork shares (reply.ts's shared parts came
  with dotfiles PR #600, merged; the parked kinds `agent` and `me` with #732, and their first-line
  rule with #738, both merged; each copy's header names the dotfiles commit it was copied from). The
  drift test reads the files from a local dotfiles checkout where there is one, so it goes red
  ("stale:") whenever that checkout is behind or ahead of a copy: pull if behind, recopy if ahead
  ("Shared logic with session-kit" says how to tell).

## Known noise

`verify` sorts failures by itself (step 5), so this list is for reading its "upstream's own" and
"unsteady" lists, not for judging a run. Entries up to 6872 speak of a "baseline": the target's own
suite, which each upgrade then ran whole beside its own.

A test marked "(gone at 6872)" has since been removed or renamed by upstream; its entry is history.

- On macOS two Linux icon tests in `apps/desktop/src/app/DesktopLinuxUrlHandler.test.ts` fail
  upstream too: APFS is case-insensitive, so the two icon spellings are one file.
- `check:changed`'s "unused patches" step has failed intermittently on a pnpm peer-dependency warning
  (`@tiptap/core`), also on clean branches.
- Since 6068 the "unused patches" step always fails, on `ERR_PNPM_PEER_DEP_ISSUES` for `apps/docs`
  (`@astrojs/markdown-satteri` 0.4.10 installed, `@astrojs/mdx@8.2.0` wants ^0.5.0): the same
  lockfile-less install of the plain `v0.1.16-nightly.20261211.6068` tag's manifests fails the same
  way. A retry does not help; it lasts until upstream moves either package.
- `apps/web/src/components/ChatView.browser.test.tsx` "a shortcut conditioned on rightPanelOpen sees
  the thread's open right panel" (gone at 6872) times out when the whole file runs on this Mac, and passes alone.
  It fails the same on the plain `v0.1.11-nightly.20261117.4825` and `v0.1.11-nightly.20261118.4864`
  tags, on `fork/main` at 7c371b246e (5024), and on the plain `v0.1.12-nightly.20261121.5038`,
  `v0.1.12-nightly.20261123.5124`, `…5191`, `v0.1.12-nightly.20261124.5209` and
  `v0.1.13-nightly.20261125.5258` tags.
- `npm:vite-plus` run through mise fails Effect tests ("Vitest failed to find the current suite"), and
  mise's `vp` shim now has no version set at all ("No version is set for shim: vp"); use the repo's
  `node_modules/.bin/vp`, which upstream-sync puts on its children's PATH.
- `apps/server/src/cloud/pinnedRuntime.test.ts` "removes a runtime only its own entry names when its
  real directory in a symlinked home …" (gone at 6872) fails on this Mac on the plain
  `v0.1.12-nightly.20261121.5024`, `…5038`, `…5124`, `…5191`, `v0.1.12-nightly.20261124.5209`,
  `v0.1.13-nightly.20261125.5258`, `v0.1.14-nightly.20261127.5332`, `…5345`, `…5399`, `…5479`, `…5580`, `…5624`, `…5651` and `…5706` tags too (it returns
  no removed runtime), so `check:changed` fails on it whenever the fork changes `pinnedRuntime.ts`.
- `apps/server/src/environmentTheme.test.ts` "publishes themes when a linked theme directory's
  original grandparent is restored between probes" (gone at 6872) fails on this Mac on the plain
  `v0.1.12-nightly.20261124.5191`, `v0.1.12-nightly.20261124.5209`,
  `v0.1.13-nightly.20261125.5258`, `v0.1.14-nightly.20261127.5332`, `…5345`, `…5399`, `…5479`, `…5580`, `…5624`, `…5651` and `…5706` tags; "publishes later edits after a linked theme directory's
  grandparent is restored" (gone at 6872) fails beside it on `…5191` and `…5209`. "publishes themes when a linked
  theme tree vanishes after listing and returns between probes" (gone at 6872) timed out (120 s) in the second 5706
  verify's full suite and not in its baseline or the first; run alone on that head it passed three
  times out of three.
- `apps/server/src/provider/AntigravityInstallation.test.ts` "explains that the linux-arm64 runtime
  needs 4 KiB pages when it aborts on a 16 KiB kernel" (gone at 6872) failed once in the 5332 full suite (its
  phase was `cancelled`, not `failed`) and passed three runs alone; the fork does not touch it. On
  2026-11-29 it passed in the 5399 baseline and the first two 5399 verify runs, then failed the same
  way in the third and in every run alone, on the plain `v0.1.14-nightly.20261128.5399` tag too.
  It fails on the plain `v0.1.14-nightly.20261204.5706` tag as well (that upgrade's baseline); the
  5479 to 5651 baselines were not kept, so those tags are unrecorded.
- `vp test run` over the fork's test files (the 55 the fork adds or changes) once lost its browser
  mid-run in the 5479 verify ("Browser connection was closed while running tests", first seen in
  `ThreadPinned.browser.test.tsx`), so 11 files reported nothing. Run again by hand, 54 passed;
  `scripts/build-desktop-artifact.test.ts` failed 3 tests there only because that shell used mise's
  `vp` shim (the entry above), and passed alone with the repo's `node_modules/.bin` on PATH. Run
  them again before reading it as a failure.
- Three upstream tests failed once in the 5580 verify's full suite and not in its baseline, with the
  fork leaving the tests and their sources unchanged: `apps/web/src/browser/recordingCompositor.browser.test.ts`
  "keeps the starting size and letterboxes a resized source",
  `apps/server/src/orchestration-v2/ThreadLaunchService.test.ts` "launches from stable with the
  fetched commit and remote PR base" (gone at 6872) and `apps/server/src/pullRequest/PullRequestService.test.ts`
  "fills in the line counts for the rows it is given". Run again alone on the rebased head, all
  three passed (3 files, 233 tests).
- `apps/server/src/watchDirectoryReplacements.test.ts` "rebuilds when a probe sees a tree other than
  the one the watches were acquired on" (gone at 6872) timed out (120 s) in the 5651 verify's full suite and not in
  its baseline; the fork changes neither the test nor its source. Run twice alone on the rebased
  head, it timed out once and passed once. Its two "backs off stopped watches …" (gone at 6872) siblings fail on
  the plain `v0.1.14-nightly.20261203.5651` and `v0.1.14-nightly.20261204.5706` tags too.
- `apps/web/src/components/settings/IntegrationsSettings.browser.test.tsx` "saves a typed default
  viewport size on Enter" (gone at 6872) timed out (15 s, its "Advanced" click took 33 s) in the 5706 verify's full
  suite and not in its baseline; the fork changes neither the test nor its source. Run alone on the
  rebased head, it passed three times out of three.
- `apps/server/src/vcs/VcsStatusBroadcaster.test.ts` "a terminal commit or soft reset refreshes
  local-only Changes totals" failed once ("the row kept the committed change counts") in the second
  5941 verify's full suite and not in its baseline or the first; the fork changes nothing under
  `apps/server/src/vcs/`. Run alone on that head, its file passed three times out of three.
- Fourteen `t3` tests fail on this Mac on the plain `v0.1.17-nightly.20261217.6360` and
  `v0.1.17-nightly.20261217.6386` tags (their baselines) and in those upgrades' verifies. Of those
  fourteen only `AnalyticsService.test.ts` is a file the fork changes, and its three cases fail on
  the plain tags too. On the plain `v0.1.18-nightly.20261221.6559` tag (its baseline) five more fail, the last five
  below, so that upgrade's `t3` run alone on the rebased head listed sixteen, every one in its
  baseline. On the plain `v0.1.18-nightly.20261222.6614` tag (its baseline, a runner without
  `DO_NOT_TRACK`) seventeen fail: the two `ClaudeAdapter`/`ClaudeAgentSdkQueryRunner` MCP cases at
  the end are new there, and `AnalyticsService.test.ts` and "fetches the selected worktree base"
  passed; that upgrade's verify failed the same seventeen and no other. `ClaudeAdapter.test.ts` was
  then a file the fork changed too (its assert is in `ClaudeAdapter.fork.test.ts` now), so its case also
  failed `check:changed` and the fork test files. On the plain `v0.1.18-nightly.20261223.6683` tag (its
  baseline) fifteen fail, each again when its file runs alone there: every one listed below but
  `AnalyticsService.test.ts`'s (fixed upstream), "fetches the selected worktree base", "restores a staged ignored …"
  and `ClaudeAdapter.test.ts`'s "retries a timed-out MCP command …", which passed. On the plain `v0.1.18-nightly.20261225.6800` tag
  (its baseline) the same fifteen fail, and that upgrade's `t3`, run alone on the rebased head,
  failed those fifteen and no other. On the plain `v0.1.19-nightly.20261227.6872` tag (its baseline)
  and in that upgrade's verify sixteen fail: those fifteen and `ClaudeAdapter.test.ts`'s "retries a
  timed-out MCP command …", which fails alone on the rebased head too. A `t3` failure not listed here
  is new.
  - `apps/server/src/assets/AssetAccess.test.ts` "issues URLs the contracts accept for images in
    deeply nested folders": `mkdir` fails with `ENAMETOOLONG`, the nested path passing macOS's
    1024-byte path limit.
  - `apps/server/src/cli/invocation.test.ts` "requires the npm prefix's bin to point to the running
    package": the `npm-global` installation it reads differs from the one expected (cause not
    traced).
  - `apps/server/src/cli/triage.test.ts` "launches agy with the triage prompt …" and "launches
    codex with the triage prompt …": the prompt names the temp file under `/var/…`, the case
    expects its real path, `/private/var/…`.
  - `apps/server/src/process/SpawnWorker.test.ts` "preserves stdin, large output, env, cwd,
    literal args and additional descriptors": the child reports its cwd as `/private/var/…`, the
    case expects `/var/…`.
  - `apps/server/src/project/AgentSessionScanner.test.ts` "imports a whitespace-ending worktree
    apart from its trimmed sibling": it expects the temp repo under `/var/…` and the scan reports
    `/private/var/…`.
  - Until 6614, `apps/server/src/telemetry/AnalyticsService.test.ts` "sends an anonymous event under
    its own id and without the install id" (gone at 6872), "sends nothing when a managed policy turns telemetry
    off, despite the environment" (gone at 6872) and "flush drains all buffered events across multiple batches" (gone at 6872),
    on a plain tag under a runner with `DO_NOT_TRACK=1` (this Mac's `~/.shellenv`), which reached
    them through `process.env`. Since 6683 upstream's harness gives each case its own environment,
    so the file passes whatever the runner has; a failure there is new.
  - `apps/server/src/usage/UsageService.test.ts` "returns other providers' usage while Muse home
    discovery is still pending": the usage rows differ from those expected (cause not traced).
  - `apps/server/src/vcs/GitVcsDriverCore.test.ts` "fetches the selected worktree base for
    Changes": git exits non-zero in the case's temp repository under `/private/var/…`.
  - `apps/server/src/workflows/WorkflowRuntime.test.ts` "a load that cannot find a helper counts
    it among the files it imports": the helper path comes back relative through `/private/var`,
    the temp dir's real path.
  - `apps/server/src/provider/Drivers/ClaudeSkills.test.ts` "merges plugin enablement and selects
    installs in native registry order": it picks the managed install (`user`) where the case
    expects the local one (`project`).
  - `apps/server/src/orchestration-v2/Adapters/ClaudeAgentSdkQueryRunner.test.ts` "stops a job the
    CLI detached before a poll saw it when the session closes": times out (120 s).
  - `apps/server/src/cli/install.test.ts` "installs the running runtime, records it, and never
    replaces another t3": the shadowing `t3.EXE` comes back in the case the file system kept, where
    the case expects `t3.exe` (APFS is case-insensitive).
  - `apps/server/src/git/sharedCheckoutGuard.test.ts` "refuses a switch while a thread works in a
    subfolder or symlink of the checkout": the check answers `allowed` (cause not traced; a guess:
    `/var` against `/private/var`, as above).
  - `apps/server/src/vcs/GitVcsDriver.test.ts` "restores a staged ignored beside a large import
    addition present before the turn": `makeDirectory` fails on its long CJK path name.
  - `apps/server/src/vcs/GitVcsDriverCore.test.ts` "matches an ASCII query against accented and
    differently cased branches": `Feature/café` and `feature/café` are one ref on APFS.
  - `apps/server/src/provider/Drivers/antigravityUsageReader.test.ts` "keeps a deleted database's
    cached usage in later reads": it reads no usage (cause not traced).
  - `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts` "retries a timed-out MCP
    command until it connects or its wait expires": the third launch returns no retry ("expected
    false to be true"). The adapter reads the real Claude home, and this Mac's
    `~/.claude/settings.json` sets `MCP_TIMEOUT` in its `env`; any of `mcpWaitVariables`
    (`ClaudeAdapter.ts`) set there or in a project settings file turns the background retry off,
    by upstream's design. With a `HOME` whose `.claude/settings.json` is `{}` it passes (6614,
    2026-12-22); a Mac without the setting passes it.
  - `apps/server/src/orchestration-v2/Adapters/ClaudeAgentSdkQueryRunner.test.ts` "stops detached
    MCP helpers (scope missing: false)" (cause not traced).
    `t3`'s test script exits 1 on them.
- `apps/desktop/src/backend/DesktopBackendManager.test.ts` "waits out a slow startup and reports one
  that never becomes ready" failed in the `v0.1.16-nightly.20261209.5980` baseline only (the desktop
  package exited 1 there) and passed in that upgrade's verify; the fork does not touch it. It timed
  out (15 s) in the second `v0.1.17-nightly.20261213.6145` verify's full suite and not in its
  baseline or first verify; its file passed three times out of three alone on that head.
- `packages/provider-pi/src/server/driver.test.ts` "does not offer `pi update --self` for a
  package-managed standalone release behind a wrapper" times out (60 s) on the plain
  `v0.1.17-nightly.20261213.6145` tag (its baseline) and in all three of that upgrade's verifies,
  and on the plain `v0.1.17-nightly.20261213.6171` tag and in its verify, and on the plain
  `v0.1.17-nightly.20261216.6303` tag and in its verify, and on the plain
  `v0.1.17-nightly.20261217.6360` tag and in its verify, and on the plain
  `v0.1.17-nightly.20261217.6386` tag and in its verify, and on the plain
  `v0.1.18-nightly.20261221.6559` tag and in both its verifies, and on the plain
  `v0.1.18-nightly.20261222.6614` tag and in its verify, and on the plain
  `v0.1.18-nightly.20261223.6683` and `v0.1.18-nightly.20261225.6800` tags and in their verifies; the
  fork does not touch `packages/provider-pi`.
- `apps/web/src/components/chat/useChatShortcuts.browser.test.tsx` "steps find matches with Mod+G
  and Mod+Shift+G from the find input" and "lets the find input take Mod+Shift+G before the branch
  picker binding" (upstream's new Cmd+G, #54799) step no match ("expected [] to deeply equal
  [ 1, -1 ]") on the plain `v0.1.17-nightly.20261213.6171` and `v0.1.17-nightly.20261216.6303` tags
  (their baselines) and in those upgrades' verifies; the fork changes neither the test nor
  `useChatShortcuts.ts`. At 6360 upstream (#55353, ee0165fe907) replaced those two cases with
  "steps an open find before the branch picker even after focus leaves the input", which fails the
  same way on the plain `v0.1.17-nightly.20261217.6360`, `v0.1.17-nightly.20261217.6386`,
  `v0.1.18-nightly.20261221.6559` and `v0.1.18-nightly.20261222.6614` tags (their baselines) and in
  those upgrades' verifies.
- `apps/web/src/components/files/FilePreviewPanel.browser.test.tsx` "does not rewrite a file with
  mixed line endings reloaded from disk" (upstream's new case, #58426, 727ae1b7be1) fails on the
  plain `v0.1.17-nightly.20261217.6386`, `v0.1.18-nightly.20261221.6559`,
  `v0.1.18-nightly.20261222.6614`, `v0.1.18-nightly.20261223.6683` and
  `v0.1.18-nightly.20261225.6800` tags (their baselines) and in
  those upgrades' verifies; the fork changes nothing under `apps/web/src/components/files/`.
- `apps/web/src/components/ComposerPromptEditorTiptap.citationDraft.browser.test.tsx` "keeps the
  citation comment open and draft intact when undoing past the comment's own edits" fails on the
  plain `v0.1.17-nightly.20261216.6303` tag (its baseline) and in that upgrade's verify; the fork
  changes neither the test nor its citation draft code.
- In the `v0.1.17-nightly.20261216.6303` verify, web browser tests failed under the full run's load
  and not in its baseline, each passing alone on the rebased head (5 files, 137 tests, one run):
  upstream's `SavedViewsMenu.browser.test.tsx` "lays a right-to-left view name out right to left …"
  and `ui/tooltip.browser.test.tsx` "allows pointer selection in a path tooltip opened by a direct
  trigger", and in files the fork changes or adds, `MessagesTimeline.browser.test.tsx` "wraps
  fetched file reads and highlights more lines as they scroll into view",
  `ThreadDecisions.question-panel.browser.test.tsx`'s "answering in the Tracker keeps focus there …",
  "a Reopen again while the undone toast still fades …" and "a send T3 refuses leaves the draft as it
  was …", and in check:changed's run `ThreadArtifacts.browser.test.tsx` "offers Hide from thread …"
  and two `ThreadParked.browser.test.tsx` cases (that file passed whole alone, 27 tests).
- The second `v0.1.18-nightly.20261221.6559` verify ran under a 15-minute load average near 27
  from other work on this Mac and was stopped at the agent's 2-hour limit inside `t3`'s suite. Its
  check:changed and fork test files passed, but its full suite failed 105 web browser tests (the
  fork's `ThreadDecisions.question-panel` and `ChatView.parked` cases among them, which passed in
  the same run's fork test files) and timed out `scripts/fork/upstream-sync.test.ts`'s 4864 replay
  (60 s; 8.6 s in the first verify). Run alone on that head, web failed only the two baseline cases
  above, `t3` only its sixteen, and the replay passed (45 tests). Read a full suite run under load
  as no result.
- `apps/web/src/clientPersistenceStorage.test.ts` "does not treat invalid saved settings as absent"
  timed out (15 s) in the first `v0.1.17-nightly.20261213.6145` verify's full suite and not in its
  baseline; the fork changes neither the test nor its source. Run alone on that head it passed three
  times out of three. `packages/client-runtime/src/connection/supervisor.test.ts` "refreshes HTTP
  authorization without replacing the active relay session" (gone at 6872) timed out (5 s) the same way in the
  second verify and passed alone three times out of three, and its whole file once.
- `apps/web/src/components/pullRequest/PullRequestDetailPanel.permissions.browser.test.tsx` "keeps a
  merge and a review on the head the reader was shown until they load new commits" failed in the
  `v0.1.16-nightly.20261211.6068` baseline only and passed in that upgrade's verify.
- `apps/web/src/components/Sidebar.search.browser.test.tsx` "keeps the search query and results
  after opening a result" (a click timeout) fails on the plain `v0.1.15-nightly.20261207.5864` tag
  and in that upgrade's verify; `apps/web/src/components/settings/ProviderModelsSection.browser.test.tsx`
  "keeps custom model drafts until they save …" failed in that baseline only.
- The fork's `apps/web/src/components/chat/UnreadFromHere.browser.test.tsx` "does not jump after the
  user scrolled to the end before the divider was decided" is a fork test carried as noise, not
  fixed: it fails intermittently, always the same way (the divider is at the top). On
  `fork/main` at 5980 on the installer Mac, the whole file run alone failed 4 runs in 5 from the
  repo root and 1 in 5 from `apps/web` (a reviewer's 9 runs: 6 failed, from both directories), and
  it failed the same on the pre-rebase `fork/main-pre-5980` (5941). Run alone with `-t`, the case
  passed 4 of 4, so the earlier cases in the file take part. It failed in the 5864 and 5980 full
  suites and passed in both upgrades' fork test files, so a pass of this file in `verify` proves
  nothing. In the 6068 upgrade, on the personal Mac, it passed in both the fork test files and the
  full suite. The cause is _unverified_: a guess from `useUnreadDivider` is that the test's
  scroll-to-end lands while `listReady` is still false, which the hook reads as upstream's opening
  restore, so the jump still runs. Fixing it (in the test or in the jump) is open.
- Run tests by hand from a shell T3 Code started (an agent's terminal) with
  `env -u T3CODE_PORT -u T3CODE_HOST`: with the service's values inherited, every web browser test
  that renders `AppRoot` over the fake environment hangs to its 15 s timeout (checked on the plain
  `v0.1.12-nightly.20261121.5024` tag, 2026-11-20). `upstream-sync.ts` clears them for its children.
- `check:changed` kills a step after 900 s and reads it as TIMEOUT, which `verify` counts as failed.
  Its test step, the one that passed that under load (129 files at 6683), is left to the suite now;
  if another does, run `verify --resume` with `CHECK_CHANGED_TIMEOUT=3000`.
- The `v0.1.18-nightly.20261223.6683` upgrade's suites ran beside other work on this Mac (load
  averages from 10 to 76), in its baseline and its verifies alike. Each failure outside the plain
  tag's own passed when its file ran alone, so read these as load: `apps/desktop`'s
  `DesktopBackendManager.test.ts` (above; its `DesktopCliCommand` and `DesktopCliShim` failures then
  were the tracer's, below); `packages/client-runtime`'s
  `benchmarks/routingAndFailover.test.ts`; mobile's `ThreadMarkdownImage.test.tsx` "still renders an
  SVG …"; and web's `MarkdownCodeBlock`, `PullRequestSummaryTab`,
  `PullRequestDetailPanel.permissions`, `ProviderModelsSection`, `SecretSourceInput`,
  `useReviewFilePatches`, `BranchToolbarEnvironmentSelector`, `ChatView`, `MessagesTimeline`,
  `clientPersistenceStorage` and `ThreadDecisions.question-panel` tests. One of the question
  panel's was no load: "gives way to the agent's own pending question" also failed alone (2 runs in
  7), as `emitThreadEvent` (now in `apps/web/test/forkEnvironment.ts`) threw when the Tracker's snapshot
  showed before the thread's own subscription was live. It waits for the subscription now.
- `apps/server/src/serverSettings.test.ts` "publishes edits made before the restored settings watch is
  registered" is an upstream race, new at 6800: run alone in turns, it failed 7 runs in 16 on the
  plain `v0.1.18-nightly.20261225.6800` tag and 6 in 16 on that upgrade's head. The fork changes one
  other assertion in the file and nothing in `serverSettings.ts`.
- The `v0.1.18-nightly.20261225.6800` upgrade's web runs failed a different set of browser tests each
  time, beside other sessions' work that ran this 18 GB Mac out of memory: 21 on the plain tag, then
  20 and 57 on the rebased head at the default width (ten headless pages, about 1 GB each), and 34
  at four pages. Only one page settled them: the 25 files that last run failed and the baseline had
  not passed 292 of 294 tests, all but two of `FilePreviewPanel.browser.test.tsx`'s. So:
  - Settle a web failure by running its files with `--maxWorkers=1`. A four-page run is no proof
    either way: 30 of its 34 failures were not in the baseline, and passed on one page.
  - `verify` gives web browser tests four pages (`WEB_PAGES` in `scripts/fork/suite.ts`; at the
    default width a run opens ten). It is a memory limit. That it means fewer
    failures is _unverified_: no run compared the two widths on an idle Mac.
  - Run one test run, build or dev server at a time on this Mac.
  - `verify` did not end within an agent's 2-hour limit in two tries at the default width. What
    settled those: the changed-files tests in parts, then the packages it had not finished run alone
    and compared with the baseline by name. A third, at four pages and with the Mac quieter (load
    averages from 5 to 15), ended in 66 minutes with no new failure and one in web, the
    mixed-line-endings case above. Which of the two helped is not known. Since then `verify` runs each
    test once and `--resume` goes on with a run that was cut short.
- `apps/web/src/components/files/FilePreviewPanel.browser.test.tsx`, under "source file highlight
  quoting", fails two cases now and then, on the plain `v0.1.18-nightly.20261225.6800` tag too:
  "quotes a multi-line highlighted selection into the composer and opens comment form from the
  floating toolbar" and "dismisses the floating toolbar on Escape and when the file reloads from
  disk". Both wait for the floating toolbar after a Shift selection, and it does not show. In 20
  pairs of one-page runs, the order swapped each pair, the first failed 2 of 20 on the plain tag
  and 1 of 20 on the fork, the second 1 and 0; six earlier runs a side gave 0 and 2, then 0 and 0.
  The fork changes nothing under `apps/web/src/components/files/`. The cause is not traced.
- The fork's `apps/web/src/pushAlerts/serviceWorker.test.ts` "shows an alert for a push it cannot
  read, so the browser never counts a silent one" timed out once in the 6800 upgrade (its 5 s poll
  listed no alert), in a run of 76 web files under load; alone it passed three times out of three.
  The cause is _unverified_: a guess is the loss `shown` in that file describes, where Chromium drops
  an alert's record when the alerts are listed as it is displayed.
- On macOS a cached `vp run` task runs under Vite+'s file tracer, an injected dylib that breaks Apple's
  own binaries (`/bin/sh` becomes Vite+'s `osh`, `PlistBuddy` aborts), so `verify` passes
  `--no-cache` (`runTests` in `scripts/fork/suite.ts`). Cached, the plain `v0.1.19-nightly.20261227.6872` tag failed 45 tests; uncached
  it fails 18: `t3`'s sixteen, `provider-pi`'s `pi update --self` case and web's mixed-line-endings case
  (all above). The other 27 were `packages/ssh/src/tunnel.test.ts`'s and `apps/desktop`'s, and ten of
  `evals/fork/upstream-upgrade.test.ts` failed the same way on the fork. A package's `test` script run by
  hand needs `--no-cache` too.
- `evals/fork/upstream-upgrade.test.ts` run by hand without the root `vite.config.ts` has the 5 s default
  timeout, which six of its cases exceed: give it `--testTimeout=120000`.
- Worktrees under `.claude/worktrees/` break `check:changed` here: its `check` step lints them too
  (56,372 errors at 6872, with six there, the ones outside them all `duplicate-package`), and its
  test step run by hand also runs their copies of each file ("Vitest failed to find the current
  suite"). Run `verify` in a checkout without that folder. Otherwise read only the failures outside
  it, run `vp run check <paths>` over the workspace's folders, and, since `verify` reads the catalog
  drift only when i18n alone failed, do that comparison by hand (`forkOnlyCatalogDrift` in
  `scripts/fork/checks.ts`).
- `apps/web/src/components/DiffPanel.browser.test.tsx` "reopens a sheet at the line it was left on in a
  file past the first batch" (new in 7058) gave its waits Vitest's default of one second. On a busy Mac
  it failed on 04a2fa0b328 and on the gliding sheets' head 3a79a847ac7 alike, 4 of 6 runs each, and it failed once on
  GitHub on each. The fork's five seconds (`forkBrowserSetup.ts`) cure that: a page slowed 8 times passed
  0 of 6 before and 6 of 6 after. No edit of ours in it: the older
  Nightlies that the surface check replays lack the case, so any edit costs a conflict with each. Since
  7085 upstream's #70144 waits for the scroll event: a failure there is to be looked at anew.
