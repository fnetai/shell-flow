---
tags:
  - shell-flow
  - flownet
  - frun
  - builtins
  - json
  - file
  - http
  - assert
  - env
  - time

summary: |
  A step written as `<family>::<operation>::<name>: <input>` runs a built-in operation and
  stores the result as `{{$.<name>}}`. Families: `json`, `txt`, `file`, `http`, `encode`,
  `decode`, `hash`, `time`, `env`, `assert`. They cover the small jobs between commands
  without a shell tool: parse JSON, check a file, call a URL, compare values.

queries:
  # Questions
  - "How do I parse JSON in a frun command group?"
  - "How do I check whether a file exists in a command group?"
  - "How do I make an HTTP request from a command group?"
  - "How do I read a file into a variable in a command group?"
  - "How do I assert a value in a command group?"
  - "How do I set an environment variable during a run?"
  - "Which built-in operations does @fnet/shell-flow have?"
  - "Why is my built-in step run as a shell command?"
  - "How do I write a smoke test for my node as a command group?"

  # Noun/keyword phrases
  - "file::copy from to"
  - "time::diff from to unit"
  - "json::parse json::get json::stringify"
  - "Built-in operations"
  - "json::parse"
  - "file::read"
  - "file::exists"
  - "http::get"
  - "http::post"
  - "assert::equal"
  - "assert::contains"
  - "env::set"
  - "hash::sha256"
  - "encode::base64"
  - "txt::split"
  - "time::now"
  - "Smoke test command group"

  # Imperative/task forms
  - "Parse JSON in a command group"
  - "Read a file into a variable"
  - "Check that a file exists before a step"
  - "Make an HTTP request from a command group"
  - "Assert the output of a node in a command group"
  - "Write a smoke test for a node"
  - "Hash or encode a text in a command group"
  - "Measure the time between two steps"

  # Symptoms
  - "My built-in step is run as a shell command"
  - "An assert failed and frun printed nothing"
  - "http::get returned 404 but the step did not fail"
---

# Built-in operations for JSON, text, files, HTTP and more

## The form

```yaml
commands:
  version:
    - file::read::raw: ./.workspace/bun/package.json
    - json::parse::pkg: "{{$.raw}}"
    - echo "built {{$.pkg.name}} {{$.pkg.version}}"
```

- The step is an object: the key names the operation and the result, the value is the input.
- The result is stored in the runtime context and read as `{{$.<name>}}`.
- An operation without input still needs a value: `- time::now::t0: ""`. Written as a bare
  string, `- time::now::t0` is taken for a shell command.
- A group that reads `$` has the list shape; see
  `use-the-output-of-one-step-in-a-later-step.md`.

## JSON and text

| Key | Input | Result |
| --- | --- | --- |
| `json::parse::<n>` | JSON text | the object or list |
| `json::stringify::<n>` | `"{{$.x}}"` | JSON text |
| `json::get::<n>` | a path such as `$.pkg.version` | the value at that path |
| `txt::upper::<n>`, `txt::lower::<n>`, `txt::trim::<n>` | text | text |
| `txt::replace::<n>` | `{ input, search, replace, flags }` | text; `search` is a regular expression, `flags` defaults to `g` |
| `txt::split::<n>` | `{ input, delimiter }` | a list; delimiter defaults to `,` |
| `txt::join::<n>` | `{ input: <list>, delimiter }` | text |

## Files

| Key | Input | Result |
| --- | --- | --- |
| `file::read::<n>` | a path | the content as text |
| `file::write::<n>` | `{ path, content }` | `{ path, success }` |
| `file::exists::<n>` | a path | `true` or `false` |
| `file::copy::<n>` | `{ from, to }` | `{ from, to, success }` |
| `file::list::<n>` | a folder | the list of names |
| `file::delete::<n>` | a path | `{ path, deleted }` |

Paths are relative to the folder `frun` was started in.

## HTTP

| Key | Input | Result |
| --- | --- | --- |
| `http::get::<n>`, `http::delete::<n>` | a URL, or `{ url, headers }` | `{ status, statusText, headers, body }` |
| `http::post::<n>`, `http::put::<n>` | `{ url, body, headers }` | the same |

`body` of the result is text; parse it with `json::parse`. An object given as request `body`
is sent as JSON. A response with status 404 or 500 is a result, not a failure; check
`{{$.<n>.status}}`.

## Encoding, hashes, time, environment

| Key | Input | Result |
| --- | --- | --- |
| `encode::base64`, `decode::base64`, `encode::url`, `decode::url` | text | text |
| `hash::sha256`, `hash::md5` | text | hex text |
| `time::now::<n>` | `""` | milliseconds since 1970 |
| `time::parse::<n>` | a date text | milliseconds |
| `time::format::<n>` | `{ timestamp, format }` | text; `iso`, `date`, `time`, `locale` or a pattern such as `YYYY-MM-DD HH:mm:ss` |
| `time::add::<n>` | `{ timestamp, amount, unit }` | a number; adds `amount` in `unit` to `timestamp`. Non-numeric values fail; use `time::parse` first for date text |
| `time::diff::<n>` | `{ from, to, unit }` | a number; unit `seconds`, `minutes`, `hours`, `days`. Non-numeric values fail; use `time::parse` first for date text |
| `env::get::<n>` | a variable name | its value or `null`; sees the `env:` of the run and the current group |
| `env::set::<n>` | `[NAME, value]` | sets it for the rest of the run (including later commands); leaves the caller's `process.env` unchanged |
| `env::exists::<n>`, `env::delete::<n>` | a variable name | `true`/`false`, `{ name, deleted }`; sees the `env:` of the run and group, and leaves the caller's `process.env` unchanged |
| `env::list::<n>` | a pattern such as `NODE_*` | an object of the matching variables, including the `env:` of the run and current group |

## Checks

```yaml
commands:
  smoke:
    - capture::out::fnode cli --name Ada
    - assert::contains::greets: ["{{$.out.items.0.stdout}}", "hello Ada"]
    - assert::exists::built: ./.workspace/bun/dist/default/esm/index.js
    - echo "smoke test passed"
```

| Key | Input | Holds when |
| --- | --- | --- |
| `assert::equal`, `assert::not_equal` | `[actual, expected]` | the texts are equal / differ |
| `assert::contains` | `[text or list, part]` | the first contains the second |
| `assert::gt`, `gte`, `lt`, `lte` | `[a, b]` | the numbers compare so |
| `assert::truthy` | a value | not empty, `false`, `0`, `null`, `undefined` |
| `assert::exists` | a path | the file or folder exists |

A check that does not hold fails the step: the group stops and `frun` ends with exit code 1.
It prints no message, so put an `echo:` before each check or name the groups well.

## Related

- Conditions on results: `run-a-step-only-when-a-condition-holds.md`
- Loops over lists: `loop-over-a-list-with-each.md`
