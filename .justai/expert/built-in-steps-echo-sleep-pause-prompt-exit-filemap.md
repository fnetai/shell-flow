---
tags:
  - shell-flow
  - flownet
  - frun
  - echo
  - sleep
  - pause
  - prompt
  - exit
  - filemap

summary: |
  Besides shell commands, a group can use built-in steps written as objects: `echo:` prints a
  message, `sleep:` waits, `pause:` waits for Enter, `prompt::confirm` and `prompt::text` ask
  the user, `exit:` ends the run with a code, and `filemap:` copies files into a folder.

queries:
  # Questions
  - "How do I print a message in a frun command group?"
  - "How do I wait a few seconds between steps?"
  - "How do I ask for confirmation before a step?"
  - "How do I ask the user for a value in a command group?"
  - "How do I stop a command group early?"
  - "How do I pause until the user presses Enter?"
  - "What does filemap do in a command group?"
  - "How do I confirm before publishing?"

  # Noun/keyword phrases
  - "prompt::confirm abort default"
  - "Built-in steps"
  - "echo:"
  - "sleep:"
  - "pause:"
  - "prompt::confirm"
  - "prompt::text"
  - "exit:"
  - "filemap:"
  - "@fnet/filemap"

  # Imperative/task forms
  - "Print a message in a command group"
  - "Wait between two steps"
  - "Ask for confirmation before publishing"
  - "Ask the user for a value"
  - "End a command group early"
  - "Copy files into a folder from a command group"

  # Symptoms
  - "Answering no at the prompt did not stop the group"
---

# Built-in steps: echo, sleep, pause, prompt, exit, filemap

These steps are written as an object with one key.

## Print and wait

```yaml
- echo: "Building {{args.name || everything}}"
- sleep: 2
- pause: "Check the output, then press Enter"
```

| Step | Does |
| --- | --- |
| `echo: <text>` | prints the text; templates work |
| `sleep: <seconds>` | waits |
| `pause: <text>` or `pause: true` | prints the text (or `Press Enter to continue...`) and waits for Enter |

`echo "text"` as a plain command works too; the object form saves the shell quoting.

On POSIX, `pause:` expands shell variables in the text, leaves `Ctrl+C` as `SIGINT`, and keeps
any remaining piped input for later steps. If input closes before Enter is pressed, `pause:`
fails with `Pause operation failed: the input ended before Enter was pressed` (handled through
`onError`). On Windows, `pause:` uses `node:readline` with `terminal: false` so `Ctrl+C` stays
a console event; typed-ahead or piped lines after the first `pause:` are consumed by the first
reader and lost for a second `pause:` or later command.

## Ask the user

```yaml
commands:
  publish:
    - prompt::confirm::ok: { message: "Publish to npm?", default: false, abort: true }
    - fnode deploy
```

| Key of `prompt::confirm::<name>` | Meaning |
| --- | --- |
| `message` | the question; `(y/N)`, `(Y/n)` or `(y/n)` is added |
| `default` | the answer when the user just presses Enter |
| `abort: true` | a "no" fails the group with exit code 1 |

Without `abort` the answer is stored as `{{$.<name>}}` (`true` or `false`) for a later
`when:`. The short form is `prompt::confirm::ok: "Publish?"`.

```yaml
- prompt::text::who: { message: "Name?", default: "world" }
- echo "hello {{$.who}}"
```

A group that reads `$` has the list shape; see
`use-the-output-of-one-step-in-a-later-step.md`.

## Answer a question from a pipe or a script

When stdin is not a terminal (a pipe or a redirected file), `prompt::confirm` and
`prompt::text` read one line per question. Anything left in stdin stays available for the
next question, `pause:`, and later shell commands. Reaching the end of input before an
answer is given fails with exit code 1 (`the input ended before an answer was given`), and
pressing `Ctrl+C` in a terminal ends the run with exit code 130.

When a caller passes `interactive: false` to `@fnet/shell-flow`, `prompt::confirm`,
`prompt::text`, and `pause:` reject the call directly with a `ShellError` whose `code` is
`"PROMPT_NOT_ASKED"` (`Cannot ask '<op>' in a non-interactive mode; run the flow in a
terminal.`) regardless of `onError` (`stop`, `continue`, or `throw`), without reading stdin,
writing the prompt to stdout, or setting `process.exitCode`, so callers (such as a flow's
`except:` block) catch it immediately. Inside a nested `fork:` block nothing awaits the fork,
so it is recorded in `error`/`errors` like any other fork failure. Omitting `interactive`
leaves the default behavior unchanged.

## End the run

```yaml
- exit: 0
```

Ends the run now with that code (0 to 127). Background processes started with `fork:` are
stopped first. Steps after it do not run. `exit` must be the only key of its object.

## Copy files into a folder

```yaml
- filemap:
    target: ./.pack
    sources:
      - source: ./fnet/input.yaml
      - source: ./.workspace/bun/package.json
```

`filemap:` hands its object to the `@fnet/filemap` package, which collects the listed sources
under `target`. Templates work in the paths. See that package for the options of a source.

## Related

- Conditions on an answer: `run-a-step-only-when-a-condition-holds.md`
- Operations that produce values: `built-in-operations-for-json-text-files-http-and-more.md`
