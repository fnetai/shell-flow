---
tags:
  - shell-flow
  - flownet
  - index
  - commands
  - frun

summary: |
  The index for `@fnet/shell-flow` (repo `fnetai/shell-flow`): the Flownet node that runs
  shell commands. The `commands:` section of every Flownet project file is its input and
  `frun` runs it, so this is where to look for anything about writing tasks in `fnode.yml`
  or `fnet.yml`. Each line below names one document and the question it answers.

queries:
  # Questions
  - "What is the fnetai/shell-flow repo?"
  - "Where is the documentation of @fnet/shell-flow?"
  - "Which documents explain the commands section of a Flownet project file?"
  - "What should I read before writing commands in fnode.yml?"
  - "Which version of @fnet/shell-flow do these documents describe?"

  # Noun/keyword phrases
  - "Index of @fnet/shell-flow documents"
  - "@fnet/shell-flow"
  - "fnetai/shell-flow documents"
  - "Command group documents"

  # Imperative/task forms
  - "Find the document for a command group feature"
  - "Start learning command groups"
---

# `@fnet/shell-flow`

The Flownet node that runs shell commands: in order, in parallel or in the background, with
arguments, conditions, loops, retries and captured output. Every `commands:` section of a
Flownet project is written in its syntax.

Every example in these documents was run with `@fnet/shell-flow` 0.4.2 through `frun` of the
Flownet CLI 1.26.1, in a project made with `fnode create`.

## Start here

| Document | Answers |
| --- | --- |
| `what-fnet-shell-flow-is-and-where-a-flownet-project-uses-it.md` | what it is and a map of what a group can do |
| `define-command-groups-and-run-them-with-frun.md` | the shapes of a group, `frun <group>`, `frun --list` |
| `pass-arguments-to-a-command-group.md` | `{{args.name}}`, defaults, required values |
| `what-happens-when-a-step-fails.md` | stop, `onError`, exit codes, nested blocks |

## Shaping a run

| Document | Answers |
| --- | --- |
| `run-steps-in-parallel-or-in-the-background.md` | `parallel:`, `fork:` |
| `what-happens-to-the-programs-of-a-run-when-it-ends.md` | Ctrl+C and SIGTERM step by step, a second Ctrl+C, exit codes 130 and 143, `gracefulTimeout`, what happens to forks when the run is over |
| `set-working-directory-and-environment-for-steps.md` | `wdir:`, `env:`, why `cd` does not carry over |
| `use-the-output-of-one-step-in-a-later-step.md` | `capture::`, `pipe::`, `{{$.name}}`, the list shape |
| `run-a-step-only-when-a-condition-holds.md` | `when:` |
| `loop-over-a-list-with-each.md` | `each::item::$.list` |
| `retry-a-step-or-limit-its-time.md` | `retry::3::`, `retry:`, `timeout:` |

## Built-ins

| Document | Answers |
| --- | --- |
| `built-in-steps-echo-sleep-pause-prompt-exit-filemap.md` | print, wait, ask, stop, copy files |
| `built-in-operations-for-json-text-files-http-and-more.md` | `json::`, `txt::`, `file::`, `http::`, `time::`, `env::`, `assert::` |

## Beyond command groups

| Document | Answers |
| --- | --- |
| `call-shell-flow-from-code-or-from-a-flow-step.md` | the function, its result, the `shell:` flow step, `ProcessManager` |
| `the-shell-flow-repo-as-an-example-node-project.md` | this repo as a template for a multi-file node |
