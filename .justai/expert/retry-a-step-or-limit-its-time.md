---
tags:
  - shell-flow
  - flownet
  - frun
  - retry
  - timeout
  - commands

summary: |
  `retry::3::<command>` runs a command up to three times with a growing pause between tries.
  `retry:` on a block takes the full settings. `timeout: <seconds>` on a block fails the group
  with exit code 124 when the block takes longer.

queries:
  # Questions
  - "How do I retry a failing command in a frun group?"
  - "How do I set a timeout for a step?"
  - "What does retry::3:: mean?"
  - "How do I configure retry attempts and delay?"
  - "Why was my command not retried?"
  - "Why does retry: 5 only try three times?"
  - "What exit code does a timeout give?"
  - "Does a timeout kill the running command?"
  - "Does filemap stop on timeout?"
  - "How do I wait for a server to come up?"

  # Noun/keyword phrases
  - "retry::"
  - "retry::5::"
  - "retry:"
  - "timeout:"
  - "attempts, delay, factor, maxDelay, codes"
  - "Exit code 124"
  - "Retry with a growing pause"

  # Imperative/task forms
  - "Retry a failing step"
  - "Wait for a server to come up"
  - "Set a time limit for a block"
  - "Configure retry attempts and delay"
  - "Retry on a specific exit code"

  # Symptoms
  - "My command was not retried"
  - "retry: 5 only tries three times"
  - "curl exits with 7 and is not retried"
  - "frun ended with exit code 124"
  - "The command kept running after the timeout"
  - "onError: continue did not cover the timeout"
---

# Retry a step or limit its time

## Retry one command

```yaml
commands:
  wait-for-server:
    - retry::5::curl -sf http://localhost:3000/health
    - echo "server is up"
```

The command is tried up to 5 times. The pause before the next try starts at 1 second and
doubles each time (1 s, 2 s, 4 s, ... up to 30 s). If the last try fails, the group fails with
that command's exit code.

## Retry with settings

```yaml
- retry: { attempts: 4, delay: 500, factor: 2, maxDelay: 5000, codes: [1, 7] }
  steps:
    - curl -sf http://localhost:3000/health
```

| Setting | Meaning | Default |
| --- | --- | --- |
| `attempts` | how many tries in total | 3 |
| `delay` | first pause, milliseconds | 1000 |
| `factor` | the pause is multiplied by this after each try | 2 |
| `maxDelay` | longest pause, milliseconds | 30000 |
| `codes` | exit codes that are worth another try | `[1]` |

- `retry: true` uses the defaults.
- A bare number is not a count: `retry: 5` tries 3 times. Write `retry: { attempts: 5 }`.
- Each command of the block is retried on its own. The block is not started again from its
  first step.

## Only exit code 1 is retried

A command that ends with another code fails at once. `curl` reports a refused connection with
7, so `retry::5::curl ...` does not wait for a server that is not up yet. Either list the code
in `codes`, or make the step end with 1:

```yaml
- retry::5::sh -c "curl -sf http://localhost:3000/health || exit 1"
```

## Limit the time of a block

```yaml
- timeout: 60
  steps:
    - fnode build
```

`timeout` is in **seconds** everywhere in `shell:` — at the top level, on `{ command: ... }`, and beside
`steps:`, `parallel:` or `fork:` (explicit suffix strings such as `"500ms"`, `"5s"`, or `"1m"` are also
accepted). This reverses `#512`, where a bare number at the top level or on `command:` meant milliseconds
in Rust. When the time is up, the group stops cleanly and fails with exit code `124`.

- **Everything in the timed group is stopped before code `124` is returned.** No next command runs, no
  retry waits or fires, and leftovers of already-exited commands in the group (including macOS
  `/bin/sleep` orphans) are ended in one `grace` period. *(Breaking change from `0.4.3`, where the
  running command kept running.)*
- **Non-abortable exception — `filemap:`:** `@fnet/filemap` has no abort signal today, so a `filemap:`
  operation that is already running when a timeout expires is cut (the step still fails with `124` and
  runs no further command), though the in-process `filemap` work itself continues in the background.
- **`http::`**, **`prompt::`**, and **`pause:`** abort cleanly on timeout (`pause:` does not fall back
  to `readline` after cancellation), and a captured command whose pipe is held by a `setsid` survivor
  settles on exit instead of hanging.
- **`fork:` with `timeout:`** emits a warning because nested `fork:` does not wait. Top-level `fork:`
  waits for its children, so top-level `timeout:` applies to it.
- An `onError: continue` written on the same block does not cover its own timeout. Put it on the group
  around the block; cancellation inside the timed group is never recorded as a command error and never
  sets `process.exitCode` when the outer policy is `continue`.
- With `retry` on the same block, the time limit covers all tries together.
- A timeout stops the outer list when `onError` is `stop`: steps after the block do not run.

## Related

- Failure policies and exit codes: `what-happens-when-a-step-fails.md`
