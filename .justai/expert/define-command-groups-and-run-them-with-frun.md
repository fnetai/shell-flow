---
tags:
  - shell-flow
  - flownet
  - frun
  - commands
  - command-groups
  - project-file

summary: |
  A command group is a named entry under `commands:` in `fnode.yml` or `fnet.yml`. It can be
  one command, a list of commands, or an object with `description`, `usage` and `steps`.
  `frun <group>` runs it and `frun --list` shows all groups. `frun` works in node and flow
  projects alike.

queries:
  # Questions
  - "How do I define a command in a Flownet project?"
  - "How do I run a command group with frun?"
  - "How do I list the commands of a Flownet project?"
  - "What can I write under commands in fnode.yml?"
  - "How do I add a description to a frun command?"
  - "How do I call one command group from another?"
  - "What is the difference between frun and fnode run?"
  - "How do I keep commands in a separate file?"
  - "How do I make a command group only for one tag or platform?"
  - "Why is one step of my command group silently skipped?"
  - "How do I write a command that contains a colon in YAML?"

  # Noun/keyword phrases
  - "commands:"
  - "commands section of fnode.yml"
  - "Command group"
  - "frun"
  - "frun --list"
  - "fnode run"
  - "fnet run"
  - "description, usage, steps"
  - "t::darwin::open-dist"

  # Imperative/task forms
  - "Define a command group"
  - "Run a command group"
  - "List the command groups of a project"
  - "Add a description to a command group"
  - "Call one command group from another"
  - "Keep command groups in a separate file"
  - "Make a command group for one platform only"
  - "Quote a command that contains a colon"

  # Symptoms
  - "Command group not found in fnode.yml"
  - "Error: Command group 'x' not found in fnode.yml"
  - "A step of my command group is skipped without a message"
  - "A step that contains a colon and a space never runs"
---

# Define command groups and run them with `frun`

Every task of a Flownet project (build, test, publish, start a server) is a command group.

## The three shapes

```yaml
commands:
  hello: echo "one command"

  check:
    - echo "first"
    - echo "second"

  build:
    description: Build the development variant
    usage: frun build
    steps:
      - fnode build --ftag dev
```

| Shape | Use it for |
| --- | --- |
| a string | one command |
| a list | steps in order |
| an object | steps plus `description` and `usage`, or options such as `wdir`, `env`, `onError`, `parallel` |

Each step runs in its own shell. A step that fails stops the group.

## Quote a command that contains a colon and a space

YAML reads `key: value` inside a list item as a map, and such a step is skipped without a
message:

```yaml
commands:
  wrong:
    - echo note: this step never runs
  right:
    - 'echo "note: this step runs"'
    - >-
      curl -s http://localhost:3000/greet
      -H "Content-Type: application/json"
```

Put the whole command in quotes, or use a block scalar (`>-`), whenever it contains `: `.

## Running

```bash
frun build          # run one group
frun --list         # or -l: names, descriptions and usage lines
frun build --ftag ci
```

`frun` finds the project file by itself (`fnode.yml` first, then `fnet.yml`). `fnode run build`
and `fnet run build` do the same for their own project type. A name that does not exist gives
`Error: Command group 'x' not found in fnode.yml` and exit code 1.

## What `frun --list` prints

```text
Available commands (fnode.yml):

  build      Build the development variant
             $ frun build
  hello
  check
```

Only object groups can carry `description` and `usage`.

## Groups that call groups

A step is a shell command, and `frun` is one:

```yaml
commands:
  test-all:
    description: Run all test categories
    steps:
      - frun test-unit
      - frun test-http
```

## A separate file, tags, platforms

The project file is read through `@fnet/yaml`, so all of its expressions work here:

```yaml
commands: g::file://./fnet/commands.yml
```

```yaml
commands:
  t::ci::publish:
    - fnode deploy
  t::darwin::open-dist:
    - open .workspace/bun/dist
```

`publish` exists only with `frun publish --ftag ci`. `open-dist` exists only on macOS; platform
and architecture tags are always active.

## Related

- Arguments: `pass-arguments-to-a-command-group.md`
- Failures and exit codes: `what-happens-when-a-step-fails.md`
- Using output later needs the list shape: `use-the-output-of-one-step-in-a-later-step.md`
