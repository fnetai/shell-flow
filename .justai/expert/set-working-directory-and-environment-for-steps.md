---
tags:
  - shell-flow
  - flownet
  - frun
  - wdir
  - env
  - working-directory
  - environment-variables

summary: |
  `wdir:` sets the folder and `env:` adds environment variables for all steps of an object
  group or a nested `steps:` block. Every step runs in its own shell, so a `cd` in one step
  does not reach the next one; use `wdir:` instead.

queries:
  # Questions
  - "How do I run a command group in another directory?"
  - "How do I set environment variables for a frun command?"
  - "Why does cd not work between steps?"
  - "What does wdir do in a command group?"
  - "How do I build a sub-project from the root project's commands?"
  - "How do I pass an argument into an environment variable?"
  - "What does useScript do?"
  - "In which directory does frun run commands?"

  # Noun/keyword phrases
  - "wdir:"
  - "env:"
  - "useScript: true"
  - "Working directory of a step"
  - "Environment variables of a command group"

  # Imperative/task forms
  - "Run a command group in another folder"
  - "Set an environment variable for a command group"
  - "Build a sub-project from the root project"
  - "Pass an argument into an environment variable"
  - "Keep shell state between steps"

  # Symptoms
  - "cd does not carry over to the next step"
  - "pwd still prints the project folder after cd"
---

# Set working directory and environment for steps

By default a step runs in the folder where `frun` was started, with the environment of that
shell.

## `wdir:` and `env:`

```yaml
commands:
  prepare-server:
    description: Build the helper project in tests/simple-server
    wdir: tests/simple-server
    env:
      NODE_ENV: test
    steps:
      - fnode build
      - echo "$NODE_ENV"
```

- `wdir` is relative to the folder `frun` was started in and applies to nested blocks that do not set their own.
- `env` is added to the existing environment; it does not replace it. A nested block's `env` adds to the run's and outer block's `env`, with the inner value winning. Setting a variable to `null` (or `undefined`) unsets it for that run or block; an empty string stays an empty string.

## Only for some steps

```yaml
commands:
  all:
    - fnode build
    - wdir: ./memory
      steps:
        - bun run build
```

## `cd` does not carry over

```yaml
commands:
  wrong:
    - cd fnet
    - pwd          # still the project folder
```

Each step is a separate shell. Use `wdir`, or join the commands: `cd fnet && pwd`.

## Arguments in `env`

Templates work in the values:

```yaml
commands:
  run:
    env:
      WHO: "{{args.name || nobody}}"
    steps:
      - echo "WHO=$WHO"
```

`frun run --name Ada` prints `WHO=Ada`.

## One script instead of separate shells

```yaml
- useScript: true
  steps:
    - cd fnet
    - pwd          # .../fnet
```

With `useScript: true` the steps of the block are written to one temporary script and run
together, so shell state carries from line to line. Only plain commands and `parallel:` /
`fork:` lists of plain commands are allowed inside.

## Related

- Variables set and read during a run: `env::set`, `env::get` in
  `built-in-operations-for-json-text-files-http-and-more.md`
