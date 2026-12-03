---
tags:
  - shell-flow
  - flownet
  - frun
  - errors
  - exit-code
  - onerror
  - commands

summary: |
  By default a failing step stops its group and `frun` exits with that step's exit code,
  without a message of its own. `onError: continue` on a group makes later steps run and the
  exit code 0. Use `|| true` for one step that may fail. A failure inside a nested block stops
  only that block.

queries:
  # Questions
  - "What happens when a step fails in a frun command?"
  - "What is the exit code of frun when a command fails?"
  - "How do I continue after a failing step?"
  - "What does onError do in a command group?"
  - "How do I ignore the failure of one step?"
  - "Why did my command group stop without an error message?"
  - "How do I use frun in CI and fail the job on error?"
  - "How do I end a command group with a specific exit code?"
  - "Why did the step after a failed parallel block still run?"
  - "How do I stop the whole group when a nested block fails?"
  - "How do I run deploy only when the parallel tests passed?"

  # Noun/keyword phrases
  - "onError stop continue throw"
  - "onError"
  - "onError: continue"
  - "onError: throw"
  - "Exit code of frun"
  - "Exit code 127"
  - "|| true"
  - "exit: 0"
  - "frun in CI"

  # Imperative/task forms
  - "Continue after a failing step"
  - "Ignore the failure of one step"
  - "Fail a CI job when a command group fails"
  - "End a command group with a chosen exit code"
  - "Stop the whole group when a nested block fails"
  - "Run deploy only when the parallel tests passed"

  # Symptoms
  - "My command group stopped without an error message"
  - "The step after a failed nested block still ran"
  - "frun exits with 0 although a parallel command failed"
  - "frun ended with exit code 127"
---

# What happens when a step fails

A step fails when its command ends with a code other than 0.

## The default: stop

```yaml
commands:
  check:
    - echo "before"
    - "false"
    - echo "after"
```

```text
$ frun check
before
$ echo $?
1
```

The remaining steps are skipped. `frun` exits with the code of the failed step: a step that
ends with 7 makes `frun` end with 7. That makes `frun <group>` safe to use in CI.

`frun` prints nothing about the failure itself. You see the output of the command and the exit
code.

## Go on after a failure

```yaml
commands:
  check:
    onError: continue
    steps:
      - echo "before"
      - "false"
      - echo "after"       # runs
```

`frun check` now exits with 0. The policy belongs to an object group; a nested `steps:` block
can set its own.

| `onError` | Later steps | Exit code of `frun` |
| --- | --- | --- |
| `stop` (default) | skipped | the failed step's code |
| `continue` | run | 0 |

## Let one step fail

Keep the default and neutralise the single step in the shell:

```yaml
- fnode cli --config expected-to-fail || true
- echo "the group goes on and still fails on other errors"
```

## Other things that fail a group

| Cause | Exit code |
| --- | --- |
| a required template value is missing, `{{args.target!}}` | 1 |
| an `assert::` check does not hold | 1 |
| a command is not found | 127 |
| a `timeout:` is exceeded | 124 |
| `prompt::confirm` with `abort: true`, answered no | 1 |

## Choose the exit code yourself

```yaml
- echo "nothing to do"
- exit: 0
```

`exit:` ends the run at once with that code (0 to 127), stops background processes started
with `fork:`, and skips the remaining steps.

## A failure inside a nested block

A failing step stops the list it stands in. When that list is a nested block, the steps after
the block still run:

```yaml
commands:
  release:
    - fnode build
    - steps:
        - "false"
        - echo "skipped"
    - echo "this still runs"       # and frun ends with exit code 1
```

`frun` reports the failure in its exit code, but the later steps have already run. To make a
nested `steps:` block stop the whole group, give the block `onError: throw`:

```yaml
    - onError: throw
      steps:
        - "false"
    - echo "not reached"
```

A flat list needs none of this: every step is in the same list.

## A failure inside `parallel:`

The other commands of the block finish, the block ends, and `frun` ends with the failed
command's exit code. Steps after the block in the outer list still run. Do not put
`onError: throw` on a `parallel:` block: the failure is then lost and the exit code is 0.

To gate later steps on a parallel block, make it a group of its own and call it:

```yaml
commands:
  tests:
    parallel:
      - frun test-unit
      - frun test-http
  release:
    - fnode build
    - frun tests           # a failure stops the list here
    - fnode deploy
```

## Related

- Retry before failing: `retry-a-step-or-limit-its-time.md`
- Checks: `built-in-operations-for-json-text-files-http-and-more.md`
