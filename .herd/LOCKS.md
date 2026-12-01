# Active File & Scope Locks (`.herd/LOCKS.md`)

> Managed atomically by `herd-ctl lock`. Do NOT edit concurrently without locking.
> Rule: Panel 3 (`executor`) MUST NOT touch any path, directory, or glob overlapping an active `neon-internal` or `architect` lock.

| Owner | Task ID | Paths | Acquired At | Note |
|---|---|---|---|---|
