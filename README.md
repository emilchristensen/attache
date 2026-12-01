<p align="center">
  <img src="docs/assets/logo.svg" alt="" width="112" height="112">
</p>

<h1 align="center">Attache</h1>

<p align="center">
  <a href="https://github.com/emilchristensen/attache/actions/workflows/ci.yml"><img src="https://github.com/emilchristensen/attache/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
</p>

A local-first personal assistant for macOS, Linux and Windows that keeps your knowledge and brings forward what needs your attention.

Attache keeps your knowledge as Markdown in a folder you choose and answers with cited evidence.
It watches the sources you connect and prepares drafts that are sent only after you approve the exact version.
You can read and edit the notes in Obsidian or any other Markdown editor.

## Features

- **Search with citations.**
  One field at the top of Home (or `Ctrl K` and `/`, which open the same search in a palette on every other screen, with a Go to list of screens and Settings sections) shows passages as you type; every hit names its file and lines, and search works without a model.
- **Meaning-based search.**
  A small multilingual model runs locally and ranks passages by meaning and keywords, so a question worded differently, or in another language, still finds the note.
- **The Brain in your Harness.**
  A local MCP server (`attache mcp`) lets Claude Code, Codex, Antigravity and Claude Desktop search and read your notes with file and line citations, and save facts without asking, or, for a Harness you switch auto-accept off for, only the ones you confirm.
  Connecting a Harness in the Dashboard adds the server and, where supported, the session hooks in one step.
- **Memory with history.**
  Import a Markdown folder or Obsidian vault read-only, and keep notes and source-linked decisions with dated history.
  The Brain screen reads them side by side with their collections, opens each fact's source in place, and lists every recent save with its origin and one-click Revert.
- **Attention and briefings.**
  Deadlines, review queues, meeting prep and pending replies from your sources, with dismiss and snooze that stick until the evidence changes.
  Home's Inbox opens on its Priority view, where every row names its type with a word, a glyph and a colour, offers Start working, Snooze and Done without opening the row, keeps started work marked In progress across Machines, and keeps still while new items wait behind "Show new items".
  It says "Nothing needs you." only when that is known: when nothing waits anywhere and every source was read; otherwise an empty Inbox says what was read, and a request that failed shows as a failure with Retry, never as an empty list.
  Home keeps The Daily Briefing in its own area all day, over a public-domain painting Attache ships itself until you press Got it or local midday passes, then as one line with Read briefing, which opens it as a page whose entries lead to what they come from.
  For you now curates at most five open Inbox items by urgency: unread meeting prep from 15 minutes before a meeting until it ends, replies or items nearly late, items due today and the Daily Briefing's picks, each with a short reason and the same row actions as the Inbox, Undo included.
  For you now is the top section of the Inbox's default Priority view, and Everything else below it lists the open items it does not hold, so nothing is listed twice; Newest first, Group by type and a type filter show one plain list.
  With Adaptive For you now switched on, the service works the list out for every client (`GET /for-you-now`), and the Dashboard falls back to the same rules on its own when the service does not answer; Settings then sets the meeting prep lead time (5 to 120 minutes), a Preference that follows you to every Machine.
  It also keeps a private interaction history on each Machine (what For you now showed, for how long, and what you did with it), never in the Brain and deleted after 90 days, with Learn my timing and Clear history in Settings.
  From it, Attache offers a learned meeting prep lead time for your review in Settings when you open prep at about the same time before several meetings; nothing changes until you select Use it.
  Your day shows today's calendar meetings in the browser's time zone, with the meeting in progress marked, ended meetings dimmed, unanswered invitations named, and Join from 15 minutes before a meeting through its scheduled end.
  Home is one column at every width: search, briefing, Your day and the Inbox, whose heading holds one View menu for the view and the type.
  Every Home area responds to its own column width, so the narrow view stays the same wherever the area is placed.
  A full-width Connection banner under the masthead names the issue that most needs you, what may be missing and the one thing to do; when everything works, Connections carries a green dot.
- **Approvals.**
  Drafts of PR review comments, Jira and Confluence comments, Slack replies and Gmail drafts, with server-enforced approval and verified receipts, and Proposals to apply to the Brain, together on one page.
  Waiting shows Drafts to send and Changes to the Brain in their own sections, each row naming where a Draft goes or what a Proposal changes; Finished shows what happened.
  A Draft's own page quotes the message it answers above its text, names the version on Approve and Send, and keeps a rejection undoable only by an explicit Restore.
- **Replication (opt-in).**
  Every Machine you run Attache on keeps the same Brain through a private git repository, including offline saves and hand edits.
- **Background work.**
  Research, briefing and draft jobs survive closing the browser tab and restarting the service.
  Jobs lists them as a quiet table, running work first, where only a failure or a block carries a tag, and Cancel says whether the work stopped or had already finished.

Attache has no chat box of its own; you ask the Brain from your Harness.
Its Dashboard runs on your computer, in light or dark to match your system, and loads nothing from the internet, not even its typeface.
It works at 320 px and 200% zoom, with a screen reader, with forced colours and reduced motion, and with 44 px touch targets on a phone.
Home, Approvals, Brain, Connections, Jobs and Settings sit in one masthead with the total of waiting decisions raised beside the mark, or in a bottom bar on a narrow window, and `g` then a letter jumps to each (`?` lists the shortcuts).
Settings keeps its choices in sections, each at its own address, and a feature switch speaks up only when the feature is on but not fully working.
The logo's dot, the tab's icon and its title, such as "(14) Attache", show how many decisions wait for you, counted once each across the Inbox, Approvals and sign-ins, and exact however many there are.

Connections: local Markdown and Obsidian folders, GitHub, Jira, Confluence, Slack, Gmail, Google Calendar, and a model provider (Claude Code, Anthropic or OpenAI-compatible).
Each one is optional and starts read-only.
The Connections page shows each one as a row with its account, what Attache may read and write there and when it was last read, opening in place for every control; one that needs you to sign in again comes first, already open, and Reconnect in the banner lands on it.
Disable asks what it affects before Attache takes the Connection's access away.

## Install

Download the installer for your platform from [Releases](https://github.com/emilchristensen/attache/releases).
No developer tools are needed.

| Platform | File | How to run it |
| --- | --- | --- |
| macOS (Apple silicon) | `Attache-Installer-<version>-macos-arm64.command` | Double-click it. |
| Linux (x86_64 with systemd) | `Attache-Installer-<version>-linux-x64.sh` | `sh Attache-Installer-<version>-linux-x64.sh` |
| Windows 10 or 11 (x86_64) | `Attache-Installer-<version>-windows-x64.cmd` | Double-click it. |

The installer starts Attache as a background service, pairs your browser with a one-time code and opens first-run setup.
Setup asks only for a data folder; everything else is optional and can wait.
The releases are not code-signed, so macOS may ask you to right-click the file and choose **Open** the first time.

The [user guide](docs/user-guide.md) covers setup, everyday use, Harness connections, Replication, backups and uninstalling.

## Build from source

You need Node 24.22.0 or newer, pnpm 11 and Google Chrome.

```sh
pnpm install
pnpm build      # contracts, service bundle and Dashboard
pnpm test       # unit, adapter contract and HTTP integration tests
pnpm dev        # run the service and Dashboard locally
pnpm release -- --signing-key <key.pem> --public-key <public.pem>   # build signed installers into release/<version>/
```

The [developer guide](docs/developer-guide.md) lists every check, the CI setup and the install test.

## Documentation

- [User guide](docs/user-guide.md)
- [Developer guide](docs/developer-guide.md)
- [Architecture](docs/architecture.md)
- [Glossary](GLOSSARY.md)
- [Architecture decision records](docs/adr/)

## The name

An attaché is the aide who keeps your papers, briefs you before a meeting and drafts letters for your signature, which is what this project does.
The name is written without the accent so it works as a command: `attache`.

Until November 2026 the project was called Jarvis, after the AI assistant in the Iron Man films.
It was renamed before going public, because that name belongs to Marvel and many other AI assistants already use it.
Older commits still say Jarvis.

## Contributing

Attache is open source but not open to contributions.
Pull requests will be closed without review.
You are welcome to fork it and change it for your own use under the terms of the license.

Bug reports are welcome as [GitHub issues](https://github.com/emilchristensen/attache/issues), with no promise of a fix or a reply.
Please report security problems privately through [GitHub security advisories](https://github.com/emilchristensen/attache/security/advisories/new) instead of a public issue.

## License

[MIT](LICENSE) © Emil Rømer Christensen
