---
tags:
  - shell-flow
  - flownet
  - frun
  - when
  - conditions
  - commands

summary: |
  Put `when:` beside `steps:`, `parallel:` or `fork:` to run that block only if a condition
  holds. The condition is a text that is checked for truth, or one of `equal`, `not`,
  `contains`, `gt`, `gte`, `lt`, `lte`, `exists`. A skipped block is not a failure.

queries:
  # Questions
  - "How do I run a step only when an argument is given?"
  - "How do I make a step conditional in a frun command?"
  - "What does when do in @fnet/shell-flow?"
  - "How do I run a step only if a file exists?"
  - "How do I compare a value in a command group?"
  - "How do I run steps only in production?"
  - "Which conditions does when support?"
  - "How do I skip a step when a flag is not set?"

  # Noun/keyword phrases
  - "if else in Flownet command groups"
  - "when:"
  - "when: { equal: [a, b] }"
  - "when: { exists: ./file }"
  - "when: { not: value }"
  - "equal, not, contains, gt, gte, lt, lte, exists"
  - "Conditional step"

  # Imperative/task forms
  - "Run a step only when a flag is given"
  - "Run a step only if a file exists"
  - "Skip a step when a flag is not set"
  - "Run steps only in production"
  - "Install dependencies only when node_modules is missing"
  - "Write an if and an else in a command group"

  # Symptoms
  - "My when: condition on an earlier result never holds"
---

# Run a step only when a condition holds

`when:` is written on a block. If the condition does not hold the block is skipped and the
group goes on.

## On an argument

```yaml
commands:
  build:
    - fnode build
    - when: "{{args.release}}"
      steps:
        - echo "release build"
        - fnode deploy
```

`frun build --release` runs the block; `frun build` skips it.

## The forms

| Condition | Holds when |
| --- | --- |
| `when: "{{args.release}}"` | the text is not empty and not `false`, `0`, `null`, `undefined` |
| `when: { equal: [a, b] }` | both are the same text |
| `when: { not: "{{args.skip}}" }` | the value is empty or false |
| `when: { contains: [text, part] }` | the first contains the second; the first may be a list |
| `when: { gt: [a, b] }` | also `gte`, `lt`, `lte`; values are compared as numbers |
| `when: { exists: ./fnode.yml }` | the file or folder exists |

```yaml
- when:
    equal: ["{{args.env || dev}}", "prod"]
  steps:
    - echo "production only"
```

```yaml
- when:
    exists: ./fnet/targets.yaml
  steps:
    - echo "this project has publish targets"
```

## On a result of an earlier step

```yaml
commands:
  maybe-install:
    - file::exists::has_modules: ./node_modules
    - when: { not: "{{$.has_modules}}" }
      steps:
        - bun install
```

Write such a group as a list, so that the value is known when the condition is read.

## Rules

- `when:` needs a block beside it: `steps:`, `parallel:` or `fork:`.
- There is no else. Write a second block with the opposite condition (`not`).
- A skipped block does not change the exit code.
- An unknown key in `when:`, more than one key, a list, or an object/list under `not:` prints a
  warning naming the key and the known keys (never a value), while keeping the existing
  behavior so existing flows do not break.

## Related

- Where `{{$.name}}` comes from: `use-the-output-of-one-step-in-a-later-step.md`
- Ask the user first: `prompt::confirm` in
  `built-in-steps-echo-sleep-pause-prompt-exit-filemap.md`
