---
tags:
  - shell-flow
  - flownet
  - frun
  - capture
  - pipe
  - runtime-context
  - templates

summary: |
  `capture::<name>::<command>` stores a command's output; later steps read it as
  `{{$.<name>.items.0.stdout}}`. `pipe::<name>` gives the trimmed text directly as
  `{{$.<name>}}`. Write such a group as a list: inside an object group's `steps:` the value
  is not yet there when the templates are filled in.

queries:
  # Questions
  - "How do I use the output of a command in the next step?"
  - "How do I capture stdout in a frun command group?"
  - "What is {{$.name}} in @fnet/shell-flow?"
  - "Why is my captured value empty in the next step?"
  - "What is the runtime context $ in shell-flow?"
  - "How do I get the current git branch into a later command?"
  - "What is the difference between capture:: and pipe::?"
  - "How do I remove the trailing newline of captured output?"

  # Noun/keyword phrases
  - "capture::name::command syntax"
  - "capture::"
  - "pipe::"
  - "{{$.name}}"
  - "{{$.ver.items.0.stdout}}"
  - "stdout, stderr, code"
  - "Runtime context $"

  # Imperative/task forms
  - "Use the output of a command in the next step"
  - "Capture the stdout of a command"
  - "Get the current git branch into a variable"
  - "Trim the output of a command"
  - "Read the exit code of a captured command"

  # Symptoms
  - "My captured value is empty in the next step"
  - "{{$.ver.items.0.stdout}} prints nothing inside steps:"
  - "The captured output has a trailing newline"
  - "{{name}} in a file is replaced when I read it"
  - "Are templates in the output of a command filled in?"
  - "The captured command printed nothing to the terminal"
---

# Use the output of one step in a later step

Results of a run are kept in the runtime context, read in templates as `$`.

## Capture

```yaml
commands:
  info:
    - capture::ver::node --version
    - echo "node is {{$.ver.items.0.stdout}}"
```

- The captured command prints nothing to the terminal.
- A captured command gets an empty input (stdin).
- `{{$.ver.items.0.stdout}}` is its output, `stderr` its error output, `code` its exit code.
- The output keeps its trailing newline.

The object spelling is the same step: `- capture::ver: node --version`.

## Pipe: the trimmed text

```yaml
commands:
  branch:
    - pipe::branch:
        - git rev-parse --abbrev-ref HEAD
    - echo "on [{{$.branch}}]"
```

`pipe::<name>` runs its steps in order and stores the last output, without the trailing
newline, as `{{$.<name>}}`. A step can be a built-in operation that works on the value so far:

```yaml
- pipe::tag:
    - echo "  v1.2.0  "
    - txt::trim::t
```

## Write the group as a list

A value becomes visible to the steps that come after it in the top-level list of the group:

```yaml
commands:
  works:
    - capture::ver::node --version
    - echo "[{{$.ver.items.0.stdout}}]"        # filled

  empty:
    description: object group
    steps:
      - capture::ver::node --version
      - echo "[{{$.ver.items.0.stdout}}]"      # prints []
```

Templates of a `steps:` block are filled in when the block starts, before its first step has
run. The same holds for a nested block: capture above the block, use inside or below it.

```yaml
commands:
  ok:
    - capture::ver::node --version
    - steps:
        - echo "[{{$.ver.items.0.stdout}}]"    # filled
```

A group that needs `$` therefore has the list shape, without `description` and `usage`.

## Text from outside that holds `{{...}}`

Templates are filled in once, in the text that you write in the group. What a step reads from
outside is data: the text of a file, the output of a command, an HTTP response. If it holds
`{{name}}`, it stays as it is.

```yaml
# notes.txt holds the text {{who}}
commands:
  show:
    - file::read::notes: notes.txt
    - txt::trim::text: "{{$.notes}}"         # $.text is "{{who}}", not the value of who
```

The same holds in `pipe::`, in nested blocks and in `echo:`. Up to 0.8.0 a built-in operation
and a nested block filled such text in a second time.

## What else writes to `$`

Every built-in operation stores its result under the name you give it:
`file::exists::has: ./fnode.yml` gives `{{$.has}}`. See
`built-in-operations-for-json-text-files-http-and-more.md`.

## Related

- Arguments from the command line use `{{args.name}}`: `pass-arguments-to-a-command-group.md`
- Decide on a value: `run-a-step-only-when-a-condition-holds.md`
