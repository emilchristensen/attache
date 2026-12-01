# Changelog

What changed in each version of Attache, newest first.
Each section is that release's notes: the release workflow copies it into the GitHub release and into the signed manifest, which the Dashboard shows under What changed.
Write it for owners, in the words of `GLOSSARY.md`.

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
