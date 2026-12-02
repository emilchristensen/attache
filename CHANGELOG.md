# Changelog

What changed in each version of Attache, newest first.
Each section is that release's notes: the release workflow copies it into the GitHub release and into the signed manifest, which the Dashboard shows under What changed.
Write it for owners, in the words of `GLOSSARY.md`.

## 0.8.0-beta.1

A Machine on 0.7.0-beta.1 or later that follows the Beta channel installs this release as an Update, with no installer to run.
On an earlier version, run the installer for your platform over your existing install.

**Update every Machine.**
Rules are kept in a new Brain format.
Not for me, typed rules and learned rules wait until every Machine heard from in the last 30 days runs this release; until then the Dashboard does not offer them.

### What's new

**A quieter Home.**
Home is one column at every window width: Search the Brain, The Daily Briefing, Your day and the Inbox.
The Daily Briefing shows as a card until you press **Got it** or local midday passes, then folds to one line.
An Away summary or a briefing you asked for keeps its card until **Got it**.
One **View** menu at the right of the Inbox heading chooses the view and the type.
Recently added moved to the Library, as one line that opens into the changes written without your review in the last 7 days.

**The Priority view.**
The Inbox opens on For you now, at most five items to act on now, with every other open item under **Everything else**; no item is listed in both.
Nothing moves while your pointer or keyboard focus is in the Inbox.

**Icon actions.**
The actions at the end of an Inbox row are icons; hover one, or give it keyboard focus, to see its word.
On a touch screen each action shows its icon and its word.
The main action keeps its word: **View draft**, **Prepare draft** or **Start working**.

**Not for me.**
A new action on every Inbox row from a Connection, for things that should never reach Attache.
Choose a scope, such as this sender or this channel, and Attache writes a Noise rule in the Rules area of your Brain, closes the item and every other open item the rule matches, and keeps what it matches out from then on: not stored, not indexed, not in your briefings and not in the Inbox.
**Undo** removes the rule and reopens what it closed.
With a model connected, **Or say it in your own words** makes a wider rule, such as "Gmail: marketing emails".

**Signal rules.**
A Signal rule names what matters to you, such as "Slack: everything in #bolia-releases".
What it matches sorts first in Everything else and leans your Daily Briefing its way; when no Connection raised an Inbox item for it, the rule raises a **Followed** item.

**Rules in the Brain's Audit.**
The Brain has a new **Audit** view: every Noise and Signal rule in plain words, who made it and why, and on the Reader what each kept out or brought forward in the last 7 days, with **Open in the source**.
**Add a rule** turns your own words into a rule with your model; **Edit** narrows a rule and **Remove** deletes it, and Revert in Recent saves undoes each.
Rules are notes in `memory/rules/`, so they replicate to every Machine and you can write one by hand.

**Learned rules.**
When three of your Not for me decisions in the last 30 days point to a wider rule, such as every Promotions email, the Brain proposes it in Approvals, marked **New rule**, with what it would have kept out and the decisions it was learned from.
Nothing changes until you select **Apply**.
It needs a model and Saving to memory.

### Fixed

**An Update on Windows removes its download.**
The release an Update downloaded could stay in the Machine's state folder while the installer that ran from it was still closing.
Attache now keeps trying until the installer lets go.

### Installing

| Platform | File |
| --- | --- |
| macOS (Apple silicon) | `Attache-Installer-0.8.0-beta.1-macos-arm64.command`: double-click it |
| Linux (x86_64 with systemd) | `Attache-Installer-0.8.0-beta.1-linux-x64.sh`: run it with `sh` |
| Windows 10 or 11 (x86_64) | `Attache-Installer-0.8.0-beta.1-windows-x64.cmd`: double-click it |

The installers are not code-signed by Apple or Microsoft, so macOS may ask you to right-click the installer and choose **Open** the first time, and Windows SmartScreen may ask you to confirm.
`SHA256SUMS` lists the checksum of every file.

## 0.7.0

This is 0.7.0-beta.4 as a Stable release.

**On 0.6.0 or earlier, install this release by hand once.**
Earlier versions of Attache cannot install Updates, so run the installer for your platform over your existing install, as before.
From this release on, Attache keeps itself current.
A Machine on 0.7.0-beta.1 or later installs it as an Update, with no installer to run.

### What's new

**Automatic updates.**
Each Machine looks for an Update when the service starts and every 6 hours, and installs it on its own when no Job is running.
In Settings, under Updates, you choose per Machine whether Updates install on their own, wait for your click, or are off; Off makes no request at all.
The line under the masthead that says an Update finished, or was rolled back, has Dismiss; Settings still tells it under Updates.

**Update channels.**
Each Machine follows Stable, or Beta, which also takes each Stable release that is newer.
A Machine never moves to an older version.

**Signed releases.**
Every release is built by CI and signed with Attache's own key, and a Machine installs only a release whose signature and checksums match.
An installer run by hand over an existing install checks the same signature before it changes anything.

**Safe rollback.**
When an Update does not start, Attache switches back to the previous version, restores the database from the backup taken just before, and never tries that version again.

**Machines on different versions keep replicating.**
Settings shows each Machine's version.
A Machine that finds Brain files newer than it can read pauses Replication and asks to be updated, instead of changing them.

**Adaptive For you now.**
A new feature in Settings → Features, off until you turn it on; it needs Attention and briefings.
With it on, the service works out For you now and the Dashboard draws its answer, so a new kind of reason reaches you without a Dashboard update.
For you now looks the same either way: when the service does not answer in time, the Dashboard works the list out itself, by the same rules and without an error.

**Your own meeting prep lead time.**
With Adaptive For you now on, Settings → Schedules and notifications sets how long before a meeting its prep comes into For you now, from 5 to 120 minutes; **Reset** returns it to 15.
It is a Preference kept in your Brain, so it follows you to every Machine.
Your day's **Join** still shows 15 minutes before a meeting.

**Learn my timing.**
This Machine keeps a private history of the Heads-ups For you now shows you and what you did with them.
It stays in this Machine's service database: it never enters your Brain, is never searched, replicated or sent to a model, and is deleted after 90 days.
When you open meeting prep at about the same time before three meetings within a week, Settings offers that lead time, with what it was learned from, **Use it** and **Reject**.
Nothing changes until you select **Use it**.
While an offer waits, Settings in the navigation says **1 to review**; it never adds to the count or lights the dot.
Switch **Learn my timing** off, or **Clear history**, in the same place.

### Fixed

**Every meeting capture is consolidated.**
A meeting capture that a Source refresh, a Replication pull or a Rebuild indexed first could wait until the next edit in the data folder before Consolidation picked it up.
Attache now notices it however it was indexed.

**Meaning-based search gets past a very long passage.**
A passage holding one very long line, such as a 1 MB blob pasted into an agent session, stopped meaning-based search from building vectors for everything after it, and search fell back to keywords.
Attache now reads any passage up to the length the model uses.
A passage the model still cannot read is found by keywords only, named in the service log, and tried again at the next start.

**A service that refuses a newer database stays stopped on macOS.**
When this Machine's database came from a newer version of Attache, the service refused to start, as it should, but launchd could start it again every 10 seconds.
It now stays stopped until you install the version the message names.

### Installing

| Platform | File |
| --- | --- |
| macOS (Apple silicon) | `Attache-Installer-0.7.0-macos-arm64.command`: double-click it |
| Linux (x86_64 with systemd) | `Attache-Installer-0.7.0-linux-x64.sh`: run it with `sh` |
| Windows 10 or 11 (x86_64) | `Attache-Installer-0.7.0-windows-x64.cmd`: double-click it |

The installers are not code-signed by Apple or Microsoft, so macOS may ask you to right-click the installer and choose **Open** the first time, and Windows SmartScreen may ask you to confirm.
`SHA256SUMS` lists the checksum of every file.

## 0.7.0-beta.4

A Machine on 0.7.0-beta.1 or later that follows the Beta channel installs this release as an Update, with no installer to run.
On an earlier version, run the installer for your platform over your existing install.

### What's new

**Adaptive For you now.**
A new feature in Settings → Features, off until you turn it on; it needs Attention and briefings.
With it on, the service works out For you now and the Dashboard draws its answer, so a new kind of reason reaches you without a Dashboard update.
For you now looks the same either way: when the service does not answer in time, the Dashboard works the list out itself, by the same rules and without an error.

**Your own meeting prep lead time.**
With Adaptive For you now on, Settings → Schedules and notifications sets how long before a meeting its prep comes into For you now, from 5 to 120 minutes; **Reset** returns it to 15.
It is a Preference kept in your Brain, so it follows you to every Machine.
Your day's **Join** still shows 15 minutes before a meeting.

**Learn my timing.**
This Machine keeps a private history of the Heads-ups For you now shows you and what you did with them.
It stays in this Machine's service database: it never enters your Brain, is never searched, replicated or sent to a model, and is deleted after 90 days.
When you open meeting prep at about the same time before three meetings within a week, Settings offers that lead time, with what it was learned from, **Use it** and **Reject**.
Nothing changes until you select **Use it**.
While an offer waits, Settings in the navigation says **1 to review**; it never adds to the count or lights the dot.
Switch **Learn my timing** off, or **Clear history**, in the same place.

### Fixed

**A service that refuses a newer database stays stopped on macOS.**
When this Machine's database came from a newer version of Attache, the service refused to start, as it should, but launchd could start it again every 10 seconds.
It now stays stopped until you install the version the message names.

**An Update on Windows no longer leaves its download behind.**
The release an Update downloaded could stay in the Machine's state folder until the next Update, because the installer that ran from it was still closing.
Attache now removes it as soon as the installer lets go.

### Installing

| Platform | File |
| --- | --- |
| macOS (Apple silicon) | `Attache-Installer-0.7.0-beta.4-macos-arm64.command`: double-click it |
| Linux (x86_64 with systemd) | `Attache-Installer-0.7.0-beta.4-linux-x64.sh`: run it with `sh` |
| Windows 10 or 11 (x86_64) | `Attache-Installer-0.7.0-beta.4-windows-x64.cmd`: double-click it |

The installers are not code-signed by Apple or Microsoft, so macOS may ask you to right-click the installer and choose **Open** the first time, and Windows SmartScreen may ask you to confirm.
`SHA256SUMS` lists the checksum of every file.

## 0.7.0-beta.3

A Machine on 0.7.0-beta.1 or later that follows the Beta channel installs this release as an Update, with no installer to run.
On an earlier version, run the installer for your platform over your existing install.

### What's new

**Dismiss the line about the last Update.**
The line under the masthead that says an Update finished, or was rolled back, now has Dismiss.
This browser remembers it per Update, so the next one still shows, and Settings still tells it under Updates.
Lines that wait for you, such as Install or Restart now, stay until you act on them.

### Fixed

**Meaning-based search gets past a very long passage.**
A passage holding one very long line, such as a 1 MB blob pasted into an agent session, stopped meaning-based search from building vectors for everything after it, and search fell back to keywords.
Attache now reads any passage up to the length the model uses.
A passage the model still cannot read is found by keywords only, named in the service log, and tried again at the next start.

### Installing

| Platform | File |
| --- | --- |
| macOS (Apple silicon) | `Attache-Installer-0.7.0-beta.3-macos-arm64.command`: double-click it |
| Linux (x86_64 with systemd) | `Attache-Installer-0.7.0-beta.3-linux-x64.sh`: run it with `sh` |
| Windows 10 or 11 (x86_64) | `Attache-Installer-0.7.0-beta.3-windows-x64.cmd`: double-click it |

The installers are not code-signed by Apple or Microsoft, so macOS may ask you to right-click the installer and choose **Open** the first time, and Windows SmartScreen may ask you to confirm.
`SHA256SUMS` lists the checksum of every file.

## 0.7.0-beta.2

A Machine on 0.7.0-beta.1 that follows the Beta channel installs this release as an Update, with no installer to run.
On an earlier version, run the installer for your platform over your existing install.

### Fixed

**Every meeting capture is consolidated.**
A meeting capture that a Source refresh, a Replication pull or a Rebuild indexed first could wait until the next edit in the data folder before Consolidation picked it up.
Attache now notices it however it was indexed.

### Installing

| Platform | File |
| --- | --- |
| macOS (Apple silicon) | `Attache-Installer-0.7.0-beta.2-macos-arm64.command`: double-click it |
| Linux (x86_64 with systemd) | `Attache-Installer-0.7.0-beta.2-linux-x64.sh`: run it with `sh` |
| Windows 10 or 11 (x86_64) | `Attache-Installer-0.7.0-beta.2-windows-x64.cmd`: double-click it |

The installers are not code-signed by Apple or Microsoft, so macOS may ask you to right-click the installer and choose **Open** the first time, and Windows SmartScreen may ask you to confirm.
`SHA256SUMS` lists the checksum of every file.

## 0.7.0-beta.1

**Install this release by hand once.**
Earlier versions of Attache cannot install Updates, so run the installer for your platform over your existing install, as before.
From this release on, Attache keeps itself current.

### What's new

**Automatic updates.**
Each Machine looks for an Update when the service starts and every 6 hours, and installs it on its own when no Job is running.
In Settings, under Updates, you choose per Machine whether Updates install on their own, wait for your click, or are off; Off makes no request at all.

**Update channels.**
Each Machine follows Stable, or Beta, which also takes each Stable release that is newer.
A Machine never moves to an older version.

**Signed releases.**
Every release is built by CI and signed with Attache's own key, and a Machine installs only a release whose signature and checksums match.
An installer run by hand over an existing install checks the same signature before it changes anything.

**Safe rollback.**
When an Update does not start, Attache switches back to the previous version, restores the database from the backup taken just before, and never tries that version again.

**Machines on different versions keep replicating.**
Settings shows each Machine's version.
A Machine that finds Brain files newer than it can read pauses Replication and asks to be updated, instead of changing them.

### Installing

| Platform | File |
| --- | --- |
| macOS (Apple silicon) | `Attache-Installer-0.7.0-beta.1-macos-arm64.command`: double-click it |
| Linux (x86_64 with systemd) | `Attache-Installer-0.7.0-beta.1-linux-x64.sh`: run it with `sh` |
| Windows 10 or 11 (x86_64) | `Attache-Installer-0.7.0-beta.1-windows-x64.cmd`: double-click it |

The installers are not code-signed by Apple or Microsoft, so macOS may ask you to right-click the installer and choose **Open** the first time, and Windows SmartScreen may ask you to confirm.
`SHA256SUMS` lists the checksum of every file.
