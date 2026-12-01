# Attache

Attache is a personal assistant that keeps one person's knowledge and brings forward what needs their attention.

## Language

### Sharing the Brain

**Brain**:
The body of knowledge Attache keeps for one person: curated memory, evidence and deliverables.
_Avoid_: Vault, second brain, data folder (the folder is where one Machine keeps its copy)

**Machine**:
A computer that runs Attache and holds a copy of the Brain.
_Avoid_: Node, device, instance, client

**Replication**:
Keeping every Machine's copy of the Brain, and the owner's Preferences, the same.
It is opt-in, and a Brain that lives on one Machine does not need it.
_Avoid_: Sync, backup

**Preferences**:
The owner's choices about how Attache looks and behaves, such as the meeting prep lead time or how Home is arranged, which follow the owner to every Machine.
Each is replaced whole and the version saved last wins; a Preference is not part of the Brain's knowledge, so it is never searched, never shows in Recent saves and is not reverted there.
What belongs to one Machine, such as its sign-ins or whether it is the Reader, is that Machine's configuration and not a Preference.

**Source refresh**:
Reading new activity from connected sources such as Slack, Gmail and Jira into the Brain.
_Avoid_: Sync, poll, fetch

**Reader**:
The Machine that is running Source refresh and briefings right now.
Only one Machine is the Reader at a time.
_Avoid_: Primary, master, leader, server

**Preferred Reader**:
The Machine that should be the Reader whenever it is online.
_Avoid_: Primary Reader, main machine

### Using Attache

**Dashboard**:
Attache's own screen, which shows the Brain and the Inbox and takes the owner's decisions.
Its screens are Home, Approvals, Brain, Connections, Jobs and Settings.
It holds no conversation.
_Avoid_: Chat, app, UI, web client

**Widget**:
One area of Home that the owner can place, resize, add and remove, such as the Inbox or Your day.
_Avoid_: Gadget, applet

**Search the Brain**:
Finding passages in the Brain from the Dashboard: the field at the top of Home, the Brain screen, and `Ctrl K`, `Cmd K` or `/`, which open the search palette off Home.
Each result is a passage with its title, kind, file and lines, ranked by meaning and keywords, or by keywords only until meaning-based search is ready.
It is a read: it starts no job, changes nothing and holds no conversation.

**Library**:
The Brain screen's view for reading: the collections, the notes in one collection, and the note reader beside them.
Search results take its place while a query is typed.

**Recent saves**:
The Brain screen's view of every change to the Brain, newest first, with where each came from and whether Revert can undo it.
It filters to all changes, those written without review, or those reverted.

**Audit**:
The Brain screen's view of the Brain's health, beside the Library: every Noise and Signal rule with what it kept out or brought forward lately, and the facts the fact audit finds (past their Review date, without a source, with a source that is gone, or written twice).
A rule can be added in the owner's words (a Typed rule), narrowed or removed there, each a change in the Change log; a fact opens in the Library, read-only.
_Avoid_: Rule manager, filter settings page

**Job**:
Background work the service runs and records, such as research, a briefing, a Draft's preparation or a Source refresh.
It keeps running when the browser closes; the Jobs screen lists it under Running until it ends, then under Finished.
A job that failed or is blocked is named with its reason; Cancel reports whether the work stopped or had already finished.

**Search palette**:
Search the Brain in a dialog over any screen but Home, opened by `Ctrl K`, `Cmd K`, `/`, the masthead's Search or the bottom bar's Search.
It shows the same results as Home's field, after a **Go to** group of the screens and Settings sections whose names match what was typed.
_Avoid_: Command palette, quick open

**Settings section**:
One page of Settings, at its own address under `/settings/`, such as Identity or Machines and Replication.
Settings lists its ten sections in four groups, Attache, Brain, Machines and Service, and shows one at a time; each setting and action is in exactly one section.

**Attention dot**:
The brass dot on the logo, and beside a count in the Dashboard, that shows something waits for the owner's decision.
It follows the Decision count, also on the favicon; a part that could not be read never turns it on or off.
It never means new, unread, changed or offline.
_Avoid_: badge, notification dot, unread dot

**Pairing**:
Giving one browser, the command line or a Harness's MCP server its own access to the Attache service on this computer, with a one-time code.
A paired browser stays paired until the owner removes it in Settings.

**Setup**:
The five steps that make a Machine ready: data folder, features, Connections, model and schedules, then test and finish.
Only the data folder is required, and a Machine can instead join the Brain another Machine keeps.
Setup resumes at the step the owner left.

**Harness**:
The agent application the owner talks to, such as Claude Code, Claude Desktop, Codex, Antigravity, OpenCode, Pi or Copilot CLI.
It is where the owner asks about the Brain and adds to it.
What Attache can do in a Harness is described by three separate capabilities, MCP access, memory and session capture; having one never implies another (ADR 0006).
_Avoid_: client, coding agent

**MCP access**:
Attache's MCP server registered in a Harness, which gives its agent search, read, save and audit and the save, audit and wrap-up prompts.
Every connected Harness has it; on its own it brings no memory and saves no sessions.

**Runtime-fresh memory**:
Attache memory the Harness reads from the Brain at the moment it needs it, when a session starts or at a prompt boundary, so long-running and resumed sessions see the current memory.
A memory file Attache keeps for a Harness to load is a managed file instead, and a Harness with neither has no memory from Attache.

**Session capture**:
Attache saving a Harness's conversation, owner and agent turns only, at the boundaries the Harness reports, such as a stop, a compaction or the end of a session.
A Harness without a reliable final event can miss the newest in-flight turn, and its Connection notes say so.

**Connection**:
Attache's access to one outside service or Harness, such as Slack, GitHub, a model or Claude Code, with what it may read and write.
The Dashboard's Connections page lists them, and every place that names the page calls it Connections.
On that page each Connection is one row in its group (Notes, Work sources, Harnesses, Model) with its account, what it may read and write, and when Attache last read it; one not set up is a small tile, and one that needs sign-in moves to a "Needs you" group at the top, already open.
The Connection banner shows the first Connection issue under the masthead on every screen except Connections, with the same state word as the page, such as Sign-in needed, Down or Not read yet; a check that fails only for a moment never raises it.
Disabling a Connection takes that access away, sign-in included, until the owner sets it up again.
_Avoid_: Disconnect

**Agent**:
The AI working inside a Harness on the owner's behalf: it searches the Brain, saves to it and runs the audit.
The Harness is the application; the agent is what runs in it.

### Keeping Attache current

**Update**:
A newer release of Attache that a Machine can install.
_Avoid_: Upgrade, patch, new build

**Automatic updates**:
How a Machine handles Updates: install them on its own, ask the owner before installing, or never look for them.
_Avoid_: Auto-upgrade, auto-install

**Update channel**:
Which releases a Machine takes Updates from: Stable, or Beta, which also takes each Stable release that is newer.
A Machine never moves to an older version, so switching from Beta to Stable waits until Stable passes it.
_Avoid_: Track, ring, prerelease

**Brain format**:
The version of how the Brain's replicated files are laid out, recorded in the Brain.
It rises only when every Machine used in the last 30 days can read the new one, and a Machine that finds a newer one than it can read pauses Replication until it is updated (ADR 0008).
_Avoid_: File version, Brain version

### Keeping the Brain true

**Proposal**:
A suggested change to the Brain that waits for the owner's decision.
_Avoid_: Suggestion, pending change, draft

**Consolidation**:
Attache reading finished work, such as a Harness session or a meeting capture, and writing what it learns to the Brain.
When the owner switches Consolidation off, it makes Proposals instead.
_Avoid_: Distillation, auto-save, learning

**Correction**:
A change that gives a current fact a different value; the old value moves to the note's History with the reason.
A fact that is only mentioned or repeated is not corrected.
_Avoid_: Overwrite, fix, edit

**Review date**:
The day after which a fact should be checked again.
A fact past its Review date stays in the Brain and is shown as unverified.
_Avoid_: Expiry, expiration, stale date, TTL

**History**:
The part of a note that keeps replaced values and events, in the words and order they were written.
It only grows, and the Dashboard shows it exactly as stored.

**Change log**:
Attache's own record of every change to a note: what changed, who or what made the change, and why.
Recent saves and Revert read it; the note itself carries History instead.

### What needs the owner

**Noise rule**:
A rule in the Brain that keeps matching things out of Attache entirely: what it matches is never stored, indexed, recalled or shown in the Inbox.
Things stored before the rule existed stay as they are (ADR 0009).
_Avoid_: Spam filter, mute rule

**Not for me**:
The owner's decision that an Inbox item from a Connection should never have been there: it makes a Noise rule at a scope the item offers (this thread, sender, channel, repository, everything of this type) and closes the item and every other open item the rule makes noise (one a narrower Signal rule keeps stays open).
Undo removes the rule and reopens what it closed; a rule the owner has edited since stays, and only that item reopens.
Unlike Dismiss, which is about one item, it is about everything like it.
_Avoid_: Hide forever, ignore sender

**Typed rule**:
A Noise or Signal rule the owner says in their own words, in the Audit's Add a rule or Not for me's "Or say it in your own words": the model drafts its conditions from the shared vocabulary, and the owner sees what it would have matched before it is saved.
It needs a model; the rule itself does not.
_Avoid_: AI rule, smart filter

**Rule learner**:
The job on the Reader that proposes a wider Noise rule when at least 3 Not for me decisions from different narrower rules in the last 30 days point the same way, such as "Gmail: category is Promotions".
Its rule waits as a Proposal until the owner applies it, and is written with origin Learned and accepted; it never proposes a Signal rule and learns from nothing but Not for me.
A waiting rule whose decisions an Undo takes below 3 is withdrawn.
_Avoid_: Auto-rule, rule suggester

**Signal rule**:
A rule in the Brain that brings matching things forward, even when their Connection alone would not raise them.
What it matches is stored as usual and always has an Inbox item: the Connection's own, or a Followed item.
It acts only on what Connections already read.
When a Noise rule and a Signal rule both match, the narrower one decides, and Signal wins a tie.
_Avoid_: Boost rule, priority rule

**Rules area**:
Where the Brain keeps Noise and Signal rules, one note each, beside People, Projects, Decisions and Notes.
A rule note says in plain words what it does, whether it is noise or signal, its source, its conditions, how it was made and why.
_Avoid_: Filter settings

**Caught list**:
A Machine's record of what rules matched in its Source refreshes in the last 7 days (what Noise rules kept out and what Signal rules brought forward): source, sender or channel, subject, link and time, never a body.
It stays on the Machine that read it and never enters the Brain.
_Avoid_: Spam folder, quarantine

**Inbox item**:
Something from a connected source that may need the owner, such as a review request, a pending reply or a deadline.
_Avoid_: Attention item, alert

**Inbox type**:
What an Inbox row shows an item to be: an explicit word such as "Review request", a glyph and a colour, from the item's kind and, where the kind alone is not enough, its source (a Slack DM against a Gmail reply).
Types belong to families (Deadlines, Reviews, Replies, Mentions, Meetings, Work items, Followed, Facts to check, System) for Group by type; a kind the Dashboard does not know shows under Other with a readable word.

**Followed item**:
An Inbox item a Signal rule raised for something its Connection read but would not have raised on its own.
Its type reads as what its source holds ("Email", "Slack message", "Pull request", "Jira issue", "Confluence page") in the Followed family.
In the Priority view it sorts first in Everything else, as does any item a Signal rule matched; it resolves once no Signal rule matches it.
_Avoid_: Signal item, boosted item
_Avoid_: Item category

**In progress**:
An open Inbox item whose first step the owner has taken with Start working.
It keeps its place and Decision count, and the mark replicates to every Machine until Not started, Done, Dismiss, resolved evidence or changed evidence ends it.
_Avoid_: Started item

**Decision keys**:
The single keys that decide on the focused Inbox row: `w` Start working, `d` Done, `s` Snooze, `x` Dismiss.
They are off until the owner switches them on in the shortcut sheet, and no key ever applies, approves, sends, rejects, reverts or disables a Connection.
_Avoid_: Hotkeys

**Draft**:
A message Attache prepared for the owner to send through a Connection.
Nothing is sent until the owner approves that exact version.
Each Draft has its own page under Approvals; saving new text makes the next version and replaces the old text.
A rejected Draft is locked: only Restore brings it back, as the next version, until it expires.
_Avoid_: Outgoing message

**Daily Briefing**:
The summary Attache writes each morning of what needs the owner, what changed and what the day holds, shown in its own area of Home.
Prepare a briefing writes it too when none was written today.
Every place that shows it titles it "The Daily Briefing"; an Away summary or a briefing the owner asked for is never called that.
_Avoid_: Wednesday Brief, Morning briefing

**Delivery unconfirmed**:
The label on an Inbox item whose last Draft was sent but whose outcome could not be verified, so the message may or may not have arrived.
The open item leads with Check destination; preparing a replacement Draft is a separate, explicit choice, and checking alone never sends, resolves the item or claims delivery.

**Approvals**:
The Dashboard page that holds everything Attache prepared that waits for the owner's OK: Drafts to send and Proposals to apply.
It is a page name only: the owner approves one exact version of a Draft, and applies or rejects a Proposal.
Its Waiting tab holds Drafts to send and Changes to the Brain (and In progress, Drafts being sent); its Finished tab what happened to the rest.
_Avoid_: Drafts page

**Heads-up**:
Something Attache brings forward before the owner knows they need it, shown as the reason an Inbox item appears in For you now.
A Heads-up is a view of that Inbox item, never a second decision.

**Heads-up occurrence**:
One Heads-up for one Inbox item over one timely window, such as the prep for one meeting, however often For you now is worked out.
Its id is a hash of the item's key, the reason and the instant the reason is about (the meeting's start for meeting prep), so every Machine gives the same occurrence the same id.

**Interaction history**:
This Machine's record of what the owner did with each Heads-up occurrence: shown, how long it was visible, opened, started, snoozed, done, dismissed, Not for me (its own event, apart from dismissed), or passed with no decision (expired).
It stays in the service database of the Machine where it happened, is never written to the Brain, indexed, replicated or sent to a model, and is deleted after 90 days.
The Learn my timing switch turns recording off on this Machine, and Clear history deletes it.

**Learned lead time**:
A meeting prep lead time Attache offers for the owner's review in Settings, worked out from this Machine's interaction history when the owner opened prep at about the same time before at least three meetings within seven days.
Nothing changes until the owner selects Use it, which saves it as the lead time Preference with what it was learned from; Reject keeps the lead time in force.
It waits on the Machine that learned it, at most one at a time, and is never part of the Decision count.
A set or Reset of the lead time on any Machine, or a snooze that contradicts it, withdraws it; evidence that only grew old does not.
It is not a Proposal: a Proposal changes the Brain, and a learned lead time changes a Preference.

**Meeting prep**:
An Inbox item for a meeting with other people, open from 24 hours before it starts until its scheduled end, carrying the meeting's start, end, call and attendees.
From the meeting prep lead time before the start until the meeting ends, prep the owner has not opened shows in For you now; before and after that it is in Everything else.
The lead time is a Preference, 15 minutes by default, which the owner can set from 5 to 120 minutes, or approve as a Learned lead time, while Adaptive For you now is on; Your day's Join keeps its own 15 minutes.
Open prep, the first step Start working takes for it, shows the meeting's time, the other attendees and the notes the newest briefing related to it.
Opening it by any route (its row, Start working or `w`) marks it In progress, which moves it from For you now to Everything else on every Machine.
_Avoid_: Occupant, nudge

**For you now**:
The top section of the Inbox's Priority view, which curates open Inbox items by urgency: meeting prep, a reply nearly late, something due today, then a Daily Briefing pick.
It shows at most five entries, each with its reason and no count, or one quiet line when nothing is urgent; an item it shows is not listed again in Everything else.
With the Adaptive For you now feature on, the service works the list out and the Dashboard draws its answer; off, or when that answer fails, the Dashboard works it out itself by the same rules.
_Avoid_: Proactive area

**Your day**:
The ruled band on Home that shows today's calendar meetings in the browser's current time zone, using the last events the Google Calendar Connection read, which reaches back to the start of today.
All-day events sit on one line above the meetings and never count as a meeting in progress.
It is a schedule, not an Inbox item, so it never adds to the Decision count.
Home draws it after the Daily Briefing and before the Inbox, in one column at every width.

**Briefing**:
A short summary Attache writes of what changed, what needs the owner and what is prepared: the daily briefing on a schedule, or an Away summary or a briefing the owner asked for.
The Daily Briefing stays on Home for its day, as its card until Got it or local midday and then as one line; one the owner asked for, or an Away summary, stays as its card until Got it.
_Avoid_: Digest

**Decision count**:
The number of decisions that wait for the owner on this Machine, behind the Attention dot, the tab title and the numbers in the navigation.
It has three parts: open Inbox items whose Draft does not wait (Home), Proposals and waiting Drafts (Approvals), and Connections that need sign-in (Connections).
Each decision counts once, so an Inbox item whose Draft waits counts as the Draft.
The service counts every part exactly, however many decisions wait.
When it cannot, the Dashboard counts the lists it has, and a part that could not be read fully makes the count a lower bound, written "12+".
_Avoid_: unread count, badge count

**Priority view**:
The Inbox's default view: For you now on top, then Everything else, the open items For you now does not hold, so each open item is listed once.
Newest first, Group by type, Hidden and any type filter show one plain list instead, without For you now and without reason lines.
It does not depend on Adaptive For you now, and it looks the same whether the service or the Dashboard worked For you now out.
_Avoid_: Priority order, Priority Inbox

**Open item**:
An Inbox item in the open state, whether or not its Draft waits.
Open items and the Decision count differ by the items whose Draft waits in Approvals, so the Dashboard says "need you" only of decisions.

**Recently added**:
The line over the Library's collections that opens into every change written to the Brain without the owner's review in the last 7 days: saves a Harness wrote with auto-accept on, and Consolidation's changes, each with Revert where allowed.
Nothing there is a decision, so it never counts toward the Decision count.
_Avoid_: Unread item
