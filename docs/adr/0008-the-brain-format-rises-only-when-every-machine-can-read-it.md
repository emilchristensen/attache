---
status: accepted
---

# The Brain format rises only when every Machine can read it

Replicated files (notes, evidence, Inbox items, Machine records, Preferences) carry a Brain format version, and with a Beta Update channel, Machines running different versions are normal.
A Machine writes a new format only once every active Machine's record says it can read it.
A release may learn to read a new format and write it at once, because that write waits for every Machine; until the last one updates, what needs the new format stays unavailable.
A Machine that wrote the new format while Replication was off does not push it into an older Brain when Replication comes back on; Replication stays blocked and names the older Machines.
A Machine not heard from in 30 days does not count; if it returns to a format it does not understand, it pauses Replication without writing and asks to be updated.

## Considered options

- **Read in one release, write in a later one.**
  The first version of this decision.
  Dropped with spec #158: the write already waits for every active Machine, so a second release only delays the feature without making any Machine safer.

- **The first Machine to update raises the format at once.**
  Simple, but a Beta Machine would stop every Stable Machine from replicating until the change reached Stable, possibly weeks later.
- **No format version.**
  An older Machine would misread newer files, and its merge could quietly damage them.

## Consequences

- Each Machine record carries the Machine's version and the newest Brain format it can read.
- A Machine rewriting a file keeps the fields it does not understand.
- The SQLite database and the Machine's configuration never replicate, so their migrations stay per Machine and are not governed by this rule.
