---
tags:
  - shell-flow
  - frun
  - process
  - signals
  - ctrl-c
  - flownet

summary: |
  When a run of `@fnet/shell-flow` (`frun`, or a `shell:` step of a Bun flow) is told to end by
  Ctrl+C or SIGTERM, everything below its commands ends with it. Programs get five seconds
  (`gracefulTimeout`) and are then killed. After Ctrl+C they are left alone at first, because
  the terminal has told them already. A second Ctrl+C, half a second later or more, kills at
  once. Nothing new starts, programs that a run did not start are never touched, a run inside
  a run ends its own programs, and the exit code is that of the signal: 130 or 143. Since 0.5.0.

queries:
  # Questions
  - "What happens to the programs of a run when it ends?"
  - "What does Ctrl+C do in frun?"
  - "What does a second Ctrl+C do while frun is ending?"
  - "What exit code does frun give after Ctrl+C?"
  - "How long does a program have to end when frun is stopped?"
  - "Does frun kill child processes?"
  - "Are the programs of a fork: ended when the run is over?"
  - "What happens on SIGTERM to a shell: step of a flow?"
  - "Is a cleanup command that my program runs on SIGTERM cut off?"
  - "Do steps after a Ctrl+C still run?"

  # Noun/keyword phrases
  - "gracefulTimeout"
  - "Ctrl+C in frun"
  - "SIGTERM SIGKILL grace period of shell-flow"
  - "exit code 130"
  - "process tree of a run"

  # Imperative/task forms
  - "Give a program more time to shut down"
  - "Stop a run and everything it started"
  - "End a run at once"

  # Symptoms
  - "A program is still running after I stopped frun"
  - "frun takes five seconds to stop"
  - "My server is killed before it finished shutting down"
  - "Port still in use after Ctrl+C"
---

# What happens to the programs of a run when it ends?

They end with it, and so does everything they started. The run waits for them.

| When | After SIGTERM | After Ctrl+C in a terminal |
| --- | --- | --- |
| at once | your commands get SIGTERM | nobody is told: the terminal has told them all. On Linux, who ignores it (what a script puts into the background) gets SIGTERM |
| when a shell ends | the program below it gets SIGTERM | |
| after half of the time, 2.5 seconds | everybody below who is still there and was not told gets SIGTERM | the same |
| after five seconds | what is left is killed (SIGKILL) | the same |

A SIGTERM that went to the whole group (`timeout`, a service manager) counts as the right column:
everybody has heard it.

- **No further step starts,** also not with `onError: continue`.
- **A second Ctrl+C kills at once.** It counts when at least half a second lies between the two.
- **Only what the run started is touched.** A program that a script or your shell runs beside it is
  not, even when it is in the same group. Everything a run starts carries a mark in its
  environment (`FNET_RUNS`), and that decides.
- **What a program runs to clean up is left alone.** A command it starts after it was told to end
  (`docker rm`, a last backup) is not told; it has until the five seconds are over.
- **A run inside a run** (`frun` that runs `fnet cli`, a flow that runs a flow) ends its own programs.
  Those above it leave them to it, so nobody takes one Ctrl+C for two.
- **The exit code is that of the signal:** 130 after Ctrl+C, 143 after SIGTERM.

## In a program of yours that listens to the signal itself

Then only the runs end, and your program decides about itself. The call rejects with a `ShellError`
whose `code` is 130 or 143; new runs may start afterwards. With
`new ProcessManager({ leaves: true })` the program ends with its runs all the same.

## When the run is over by itself

`exit:`, an error, and the normal end of a call stop what `fork:` started, in the
way of the SIGTERM column. `frun` is different at its normal end: it waits for its forks
(`run-steps-in-parallel-or-in-the-background.md`). A program that a command itself put into the background and left behind
(`server &` in a command that has ended) goes on. Only when the run is told to end by a signal
later, it ends as well.

## Give programs more or less time

```js
await fnetShellFlow({ commands, gracefulTimeout: 10000 });
```

`gracefulTimeout` is in milliseconds and counts from the signal, for all of it. In a flow it is an
option of the `shell:` step. `frun` uses five seconds. Runs that end together at a signal share the
longest time of them.

## Limits

- **A program that leaves on purpose** (`setsid`, a daemon) and whose parent has ended cannot be
  found again. On macOS the same holds for the system's own programs (`/bin/sleep`), which do not
  show their mark, when their shell ended before the run could look.
- **`kill -INT` to the run alone** is taken for a Ctrl+C: the programs have not heard it, and are told
  after half of the time.
- **Windows** has no such signals: programs are ended at once, with everything below them.
- **Without `/proc` and without `ps`** only the commands themselves are followed.

## Up to 0.4.3

Signals were followed during the first command of a run only, and only the shell was looked at. A
program that ignored the signal, or needed longer than its shell, was left behind: always under
dash (Debian, Ubuntu), and for commands such as `a; b` everywhere. The time was 1.5 seconds.

## Related

- `run-steps-in-parallel-or-in-the-background.md`: `fork:` and `parallel:`
- `call-shell-flow-from-code-or-from-a-flow-step.md`: `ProcessManager`
- `what-happens-when-a-step-fails.md`
