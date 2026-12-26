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
| at once | your commands get SIGTERM | nobody is told: the terminal has told them all. Who ignores it (what a script puts into the background) gets SIGTERM |
| when a shell ends | the program below it gets SIGTERM | |
| after half of the time, 2.5 seconds | everybody below who is still there and was not told gets SIGTERM | the same |
| after five seconds | what is left is killed (SIGKILL) | the same |

A SIGTERM that went to the whole group (`timeout`, a service manager) counts as the right column:
everybody has heard it.

- **No further step starts,** also not with `onError: continue`.
- **A second Ctrl+C kills at once.** It counts when at least half a second lies between the two.
- **Only what the run started is touched.** A program that a script or your shell runs beside it is
  not, even when it is in the same group. How that is known: `how-does-flownet-know-which-processes-are-its-own.md` of
  `@fnet/end-tree`, the node that does the ending.
- **A system program in the background on macOS** (`ssh -N -L ... &`, `/bin/sleep 60 &`) ends with its
  step or run too, also when the shell that started it ends in the same moment (since 0.10.0; before,
  such a program could be left running, mostly on a busy machine). A program that closes everything it
  inherited can still be missed there.
- **What a program runs to clean up is left alone.** A command it starts after it was told to end
  (`docker rm`, a last backup) is not told; it has until the five seconds are over.
- **A run inside a run** (`frun` that runs `fnet cli`, a flow that runs a flow) ends its own programs.
  Those above it leave them to it, so nobody takes one Ctrl+C for two.
- **The exit code is that of the signal:** 130 after Ctrl+C, 143 after SIGTERM.
- **`process.exit` in the middle of a run** kills what the run started at once (since 0.6.0; before, it stayed).

## In a program of yours that listens to the signal itself

Then only the runs end, and your program decides about itself. The call rejects with a `ShellError`
whose `code` is 130 or 143; new runs may start afterwards. With
`new ProcessManager({ leaves: true })` the program ends with its runs all the same.

## When the run is over by itself

The program that runs the commands (`frun`, a flow, a program of yours) is the root of all that they started. When
it ends, however it ends (nothing left to do, `exit:`, an error, Ctrl+C), all of it ends with it, in the way of the
SIGTERM column.

- **`fork:`** `frun` waits for its forks at its normal end (`run-steps-in-parallel-or-in-the-background.md`).
  `exit:`, an error, and the end of a call from code end them.
- **`server &` in a command** lives on for the commands after it, and ends with the program (since 0.7.0;
  before, it was left running).
- **A service that detaches itself,** with a session of its own, lives on. That is the way to leave something behind.
- **A captured command** waits until everybody has closed its output, also its background jobs, as `$(...)` of a
  shell does.

## Cancel a run with `signal`

```js
const controller = new AbortController();
await fnetShellFlow({ commands, signal: controller.signal });
```

Pass an optional `AbortSignal` to cancel one run without sending a signal to the whole program:

- If `signal` is already aborted on entry, nothing starts and the call rejects immediately.
- When `signal` aborts while the run is working, its root scope stops: `SIGTERM`, `gracefulTimeout`
  (five seconds by default), then `SIGKILL` for the whole process tree — including children,
  grandchildren, `parallel:`, `fork:`, and background commands started earlier in the same call.
- Waiters inside the run (retry sleep, `sleep:`, `http::`, `prompt::`, `pause:`) stop at once.
- The call rejects with a `ShellError` whose `code` is `'CANCELLED'`, whatever `onError` says, and
  is never retried.
- With an external `ProcessManager` (such as `frun`), only the cancelled run stops; other runs
  sharing the manager keep running.
- The abort listener is removed when the run finishes or rejects.
- A background program left behind by an earlier, finished call belongs to the program root (each
  call has its own scope and hands surviving background programs to the program root when it
  finishes normally), so cancelling a later call leaves it alive until the program ends.

## Give programs more or less time

```js
await fnetShellFlow({ commands, gracefulTimeout: 10000 });
```

`gracefulTimeout` is a number of milliseconds and counts from the signal, for all of it. It is honored
even when an external `ProcessManager` is passed (such as `frun`, `fnet run`, or `fnode run`) and by
built-in commands (`sleep:`, `echo:`, `pause:`). Anything that is not a number above zero (`0`, `"300ms"`)
says nothing, and the five seconds count. In a flow it is an option of the `shell:` step. `frun` uses
five seconds. Runs that end together at a signal share the longest time of them.

## Limits

- **`filemap:` cannot be aborted mid-way.** When `signal` aborts during `filemap:`, the call stops
  waiting and rejects with `'CANCELLED'`, while the `filemap:` work may continue after the answer.
- **A program that leaves on purpose** (`setsid`, a daemon) and whose parent has ended lives on.
- **`kill -INT` to the run alone** is taken for a Ctrl+C: the programs have not heard it, and are told
  after half of the time.
- **Windows** has no such signals: programs are ended at once, with everything below them.

## Up to 0.4.3

Signals were followed during the first command of a run only, and only the shell was looked at. A
program that ignored the signal, or needed longer than its shell, was left behind: always under
dash (Debian, Ubuntu), and for commands such as `a; b` everywhere. The time was 1.5 seconds.

## Related

- `run-steps-in-parallel-or-in-the-background.md`: `fork:` and `parallel:`
- `call-shell-flow-from-code-or-from-a-flow-step.md`: `ProcessManager`
- `what-happens-when-a-step-fails.md`
