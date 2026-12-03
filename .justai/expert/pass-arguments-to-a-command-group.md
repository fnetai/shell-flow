---
tags:
  - shell-flow
  - flownet
  - frun
  - arguments
  - templates
  - commands

summary: |
  Everything after the group name on the `frun` command line is available in steps as
  `{{args.<name>}}`: `frun greet --name Ada` fills `{{args.name}}`. `{{args.name || default}}`
  gives a default and `{{args.name!}}` makes the argument required.

queries:
  # Questions
  - "How do I pass arguments to a frun command?"
  - "How do I use a command line option inside a command group?"
  - "What does {{args.name}} mean in fnode.yml commands?"
  - "How do I give an argument a default value in a command group?"
  - "How do I make an argument required in a frun command?"
  - "How do I read --dry-run inside a command group?"
  - "How do I pass positional arguments to frun?"
  - "Why did my flag take the next word as its value?"
  - "What is in the context of a frun command?"

  # Noun/keyword phrases
  - "Template syntax of @fnet/shell-flow"
  - "{{args.name}}"
  - "{{args.name || world}}"
  - "{{args.target!}}"
  - "{{args.watch ? --watch}}"
  - "args.options"
  - "args, argv, projectType"
  - "--no-cache"
  - "Default value of an argument"
  - "Required argument"
  - "Positional arguments"

  # Imperative/task forms
  - "Pass an argument to a command group"
  - "Give an argument a default value"
  - "Make an argument required"
  - "Read a flag inside a command group"
  - "Read positional words in a command group"
  - "Forward an option to fnode build"

  # Symptoms
  - "My flag took the next word as its value"
  - "The group ended with exit code 1 and printed nothing"
  - "An argument with spaces broke my command"
---

# Pass arguments to a command group

`frun` parses its command line and gives the result to the steps. A step reads it with
`{{...}}` templates.

## Example

```yaml
commands:
  greet:
    description: Run the node with a name
    usage: frun greet --name Ada
    steps:
      - fnode cli --name {{args.name || world}}
```

```bash
frun greet --name Ada    # fnode cli --name Ada
frun greet               # fnode cli --name world
```

## How options arrive

| Command line | Template | Value |
| --- | --- | --- |
| `--name Ada` or `--name=Ada` | `{{args.name}}` | `Ada` |
| `--n 5` | `{{args.n}}` | `5` |
| `--watch` (last, or before another option) | `{{args.watch}}` | `true` |
| `--no-cache` | `{{args.cache}}` | `false` |
| `--dry-run x` | `{{args.dry_run}}` or `{{args.dry-run}}` | `x` |
| words without an option | `{{args.options.0}}`, `{{args.options.1}}` | each word |
| the group name | `{{args.group}}` | `greet` |

An option takes the word after it as its value. Write `--watch=true`, or put bare flags last,
when positional words follow.

Besides `args`, the context holds `projectType` (`fnode` or `fnet`) and `argv` (the raw list).

## Template forms

```yaml
- echo "{{args.name}}"              # the value, or nothing when it is missing
- echo "{{args.name || world}}"     # the value, or "world"
- echo "{{args.target!}}"           # the value; the group fails when it is missing
- fnode build {{args.watch ? --watch}}   # "--watch" when the argument is given, else nothing
- echo "{{args.options.0}}"         # an item of a list
```

## Where templates work

In any text of a group: commands, `wdir`, `env` values, `when` conditions.

```yaml
commands:
  build-package:
    usage: frun build-package --name <name>
    steps:
      - fnet build --ftag {{args.name!}}
      - fnet cli:compile --ftag {{args.name}}
```

## Notes

- Values are put into the command as they are, without shell quoting. Quote in the step:
  `--title "{{args.title}}"`.
- A missing required argument ends the group with exit code 1 and prints nothing. Say what is
  needed in `usage`.

## Related

- Values produced by earlier steps use `{{$.name}}`:
  `use-the-output-of-one-step-in-a-later-step.md`
