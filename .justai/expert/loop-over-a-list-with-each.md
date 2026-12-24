---
tags:
  - shell-flow
  - flownet
  - frun
  - each
  - loop
  - commands

summary: |
  `each::<item>::<path>` runs its steps once for every item of a list in the context. Inside
  the body the current item is `{{<item>}}`. The list usually comes from `json::parse` or
  `txt::split`, stored in `$`.

queries:
  # Questions
  - "How do I loop over a list in a frun command?"
  - "How do I run a command for each item?"
  - "What does each:: do in @fnet/shell-flow?"
  - "How do I build every package in a list?"
  - "How do I iterate over a JSON array in a command group?"
  - "How do I split a comma separated argument and loop over it?"

  # Noun/keyword phrases
  - "each::item::$.list syntax"
  - "each::"
  - "each::t::$.targets"
  - "Loop in a command group"
  - "For each item"

  # Imperative/task forms
  - "Loop over a list in a command group"
  - "Run steps once per item"
  - "Loop over the items of a JSON array"
  - "Split an argument and loop over the parts"
  - "Build several packages with one command"

  # Symptoms
  - "My each:: group fails because the path is not a list"
---

# Loop over a list with `each::`

## Example

```yaml
commands:
  formats:
    - json::parse::targets: '["esm","cjs"]'
    - each::t::$.targets:
        - echo "format {{t}}"
```

```text
$ frun formats
format esm
format cjs
```

The key is `each::<item name>::<path of the list>`. The value is the list of steps to repeat.

## Items that are objects

```yaml
- json::parse::services: '[{"name":"api","port":3001},{"name":"web","port":3002}]'
- each::s::$.services:
    - echo "{{s.name}} on {{s.port}}"
```

## From a command line argument

```yaml
commands:
  build-many:
    - txt::split::names: { input: "{{args.names!}}", delimiter: "," }
    - each::n::$.names:
        - echo "building {{n}}"
```

`frun build-many --names a,b,c` prints one line per name. The group is a list, not an object
with `steps:`, because it reads a value from `$`.

## Rules

- The path must point to a list; otherwise the group fails.
- An empty list runs nothing and is not an error.
- The body may contain any step, including built-in operations and `capture::`.
- Templates in the body are filled in for each item.
- Since `0.8.0`, loops inside `steps:`, `parallel:`, and another `each::` keep all outer loop
  variables and any outer object's `context:` (in `0.7.0` and older, those nested loops came
  out empty).
- Use `{{it!}}` for a required template variable: if the variable is missing, the step fails
  with `Required template variable not found: it` (printed even under `onError: stop`).

## Related

- Lists and other values in `$`: `built-in-operations-for-json-text-files-http-and-more.md`
- Why the list shape: `use-the-output-of-one-step-in-a-later-step.md`
