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
  - "How do I loop over a list in a frun command?"
  - "How do I run a command for each item?"
  - "What does each:: do in @fnet/shell-flow?"
  - "How do I build every package in a list?"
  - "How do I iterate over a JSON array in a command group?"
  - "each::item::$.list syntax"
  - "How do I split a comma separated argument and loop over it?"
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

## Related

- Lists and other values in `$`: `built-in-operations-for-json-text-files-http-and-more.md`
- Why the list shape: `use-the-output-of-one-step-in-a-later-step.md`
