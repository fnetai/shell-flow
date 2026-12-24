---
tags:
  - shell-flow
  - flownet
  - frun
  - parallel
  - fork
  - background
  - processes
  - dev-server

summary: |
  `parallel:` runs its commands at the same time and waits for all of them. `fork:` starts
  commands in the background and moves on at once; `frun` stays alive until they end, and
  Ctrl+C or an `exit:` step stops them together with their child processes.

queries:
  # Questions
  - "How do I run commands in parallel in a Flownet project?"
  - "How do I start a dev server from a command group?"
  - "What is the difference between parallel and fork?"
  - "How do I run a watcher and a server at the same time?"
  - "How do I start a server, run tests against it and stop it?"
  - "What happens to background processes when I press Ctrl+C in frun?"
  - "Does frun wait for forked processes?"
  - "How do I stop forked processes at the end of a command group?"
  - "Can I mix sequential and parallel steps?"

  # Noun/keyword phrases
  - "parallel:"
  - "fork:"
  - "parallel vs fork"
  - "Background process"
  - "Dev server command group"
  - "Ctrl+C"

  # Imperative/task forms
  - "Run commands in parallel"
  - "Start a server in the background"
  - "Run a watcher and a server together"
  - "Start a server, test it and stop it"
  - "Stop forked processes at the end of a group"
  - "Test the HTTP mode of a node from a command group"

  # Symptoms
  - "frun does not exit after my steps are done"
  - "The step after a failed parallel block still ran"
  - "The output of my parallel commands is mixed"
---

# Run steps in parallel or in the background

Steps normally run one after another. Two blocks change that.

## `parallel:` at the same time, then go on

```yaml
commands:
  check:
    parallel:
      - fnode build
      - bun test
```

All commands start together. The block ends when the last one has ended. Output is mixed as it
arrives.

## `fork:` start and move on

```yaml
commands:
  dev:
    - fork:
        - fnode watch
        - fnode serve
    - echo "watching and serving, Ctrl+C to stop"
```

The forked commands keep running while the next steps execute. When the list is done, `frun`
does not exit: it stays until the forked commands end. Ctrl+C ends `frun` and the forked
commands, including the processes they started.

## Start, use, stop

To end background processes when the work is done, finish with `exit:`:

```yaml
commands:
  test-http:
    - fork:
        - fnode cli --cli-mode http --cli-port 3000
    - sleep: 2
    - curl -s -X POST http://localhost:3000/greet -d '{"name":"Ada"}'
    - exit: 0
```

`exit:` stops everything that was forked and ends the run with the given code. The example
is for a node named `greet` whose CLI has the HTTP mode switched on
(`features.cli.http.enabled: true`).

## Mixing

The blocks are steps like any other and can be nested:

```yaml
commands:
  prepare:
    - fnode build
    - parallel:
        - frun lint
        - frun test-unit
    - echo "done"
```

A group can also be one block: `check: { parallel: [...] }`.

When a later step must not run after a failure in the block, put the block in its own group
and call it with `frun`; see `what-happens-when-a-step-fails.md`.

## Rules

- Each entry of `parallel:` or `fork:` is a command or a nested block.
- A failure in `parallel:` makes `frun` end with that command's exit code. The other commands
  of the block finish first, and steps after the block still run.
- A failure inside `fork:` does not stop the steps that follow.
- Setting `timeout:` on a nested `fork:` block emits a warning because `fork:` does not wait. A nested
  `fork:` inside a timed `steps:` block stops with that block if the block times out.
- On Ctrl+C, and when the run is over, everything it started ends, and is killed if it has not
  ended after five seconds: `what-happens-to-the-programs-of-a-run-when-it-ends.md`.

## Related

- Failures: `what-happens-when-a-step-fails.md`
- `sleep:` and `exit:`: `built-in-steps-echo-sleep-pause-prompt-exit-filemap.md`
