---
tags:
  - shell-flow
  - flownet
  - commands
  - frun
  - project-file
  - automation

summary: |
  `@fnet/shell-flow` is the Flownet node that runs shell commands: in sequence, in parallel or
  in the background, with arguments, conditions, retries and captured output. The `commands:`
  section of every Flownet project file is its input, and `frun <group>` runs one group of it.

queries:
  # Questions
  - "What is @fnet/shell-flow?"
  - "What does the shell-flow node do in Flownet?"
  - "What runs the commands section of fnode.yml?"
  - "What is the syntax of the commands section in a Flownet project?"
  - "How are frun and @fnet/shell-flow related?"
  - "Do I need npm scripts or a Makefile in a Flownet project?"
  - "Where do I define build and test tasks of a Flownet project?"

  # Noun/keyword phrases
  - "Flownet task runner"
  - "@fnet/shell-flow"
  - "fnetai/shell-flow"
  - "shell-flow"
  - "commands: section"
  - "Command runner"
  - "npm scripts in a Flownet project"
  - "Makefile in a Flownet project"
  - "Node that runs shell commands described in YAML"

  # Imperative/task forms
  - "Understand what @fnet/shell-flow is for"
  - "Define the build and test tasks of a Flownet project"
  - "Find what a command group can do"
  - "Replace npm scripts with command groups"

  # Symptoms
  - "There are no scripts in the package.json of my Flownet project"
---

# What `@fnet/shell-flow` is and where a Flownet project uses it

`@fnet/shell-flow` takes a description of shell commands and runs it. A Flownet project has no
`package.json` scripts of its own and no Makefile: its tasks live in the `commands:` section of
the project file, and that section is handed to this node.

## Where you meet it

```yaml
# fnode.yml or fnet.yml
name: greet

commands:
  build:
    description: Build the development variant
    usage: frun build
    steps:
      - fnode build --ftag dev
  test:
    - fnode cli --name Ada
```

```bash
frun build      # runs the group "build"
frun --list     # shows every group
```

`frun` reads the project file through `@fnet/yaml`, takes `commands.<group>` and passes it to
`@fnet/shell-flow` unchanged. Whatever this node understands can be written in a group.

## What a group can do

| Need | Written as | Document |
| --- | --- | --- |
| run steps one after another | a list, or `steps:` | `define-command-groups-and-run-them-with-frun.md` |
| take arguments | `{{args.name}}` | `pass-arguments-to-a-command-group.md` |
| run at the same time | `parallel:` | `run-steps-in-parallel-or-in-the-background.md` |
| keep a server running | `fork:` | `run-steps-in-parallel-or-in-the-background.md` |
| another folder, extra variables | `wdir:`, `env:` | `set-working-directory-and-environment-for-steps.md` |
| go on after a failure | `onError: continue` | `what-happens-when-a-step-fails.md` |
| use a command's output | `capture::name::cmd`, `{{$.name}}` | `use-the-output-of-one-step-in-a-later-step.md` |
| run only if | `when:` | `run-a-step-only-when-a-condition-holds.md` |
| once per item | `each::item::$.list` | `loop-over-a-list-with-each.md` |
| try again, limit time | `retry::3::cmd`, `timeout:` | `retry-a-step-or-limit-its-time.md` |
| print, wait, ask, stop | `echo:`, `sleep:`, `prompt::`, `exit:` | `built-in-steps-echo-sleep-pause-prompt-exit-filemap.md` |
| JSON, files, HTTP, checks | `json::`, `file::`, `http::`, `assert::` | `built-in-operations-for-json-text-files-http-and-more.md` |

## The other two uses

- A flow can run commands as a step: `shell: echo "hi"`.
- Any JavaScript can import it: `import fnetShellFlow from '@fnet/shell-flow'`.

Both are in `call-shell-flow-from-code-or-from-a-flow-step.md`.
