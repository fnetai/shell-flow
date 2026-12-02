---
doc: shell-flow-reference
kind: answers

tags:
  - shell-flow
  - flownet
  - reference
  - commands
  - templates
  - parallel
  - fork
  - capture
  - builtins

audience:
  - ai-agent
  - maintainer
  - flow-author

summary: |
  The reference for `@fnet/shell-flow` 0.4.2: every form a command can take, with input and the
  output it was measured to produce. The call and its result; plain strings; groups with `steps`,
  `parallel` or `fork` and their keys `env`, `wdir`, `captureName`, `useScript`, `onError`,
  `retry`, `timeout` and `when`; the control objects `echo`, `sleep`, `exit`, `pause` and
  `filemap`; the expressions `capture::`, `retry::`, `each::` and `pipe::`; the builtins `json::`,
  `txt::`, `file::`, `http::`, `encode::`, `decode::`, `hash::`, `time::`, `assert::`, `env::` and
  `prompt::`, which write to the runtime context `$`; and the template syntax `{{name}}`,
  `{{name || default}}`, `{{name!}}` and `{{name ? text}}`.

queries:
  - "@fnet/shell-flow reference"
  - what arguments does @fnet/shell-flow take
  - what does @fnet/shell-flow return
  - how do I run commands in parallel with shell-flow
  - how do I run a command in the background with fork
  - "what is the difference between steps, parallel and fork"
  - how do I set environment variables for a command group
  - how do I set the working directory of a command group, wdir
  - "is a nested wdir relative to the parent wdir"
  - how do I capture the output of a command
  - "captureName vs capture:: in shell-flow"
  - "what does useScript: true do"
  - how do I run commands in one shell session so cd and variables persist
  - "how do I skip a step conditionally with when:"
  - "which values count as false in when:"
  - "how does retry: work in shell-flow"
  - "retry: 5 only retries 3 times"
  - "how does timeout: work in shell-flow"
  - "what does echo: do differently from a shell echo"
  - "how do I loop over a list with each::"
  - "how does pipe:: work"
  - "does pipe:: pass stdout to the next shell command as stdin"
  - "json::parse, json::get and json::stringify in shell-flow"
  - "txt::upper txt::replace txt::split in shell-flow"
  - "file::write file::read file::copy in shell-flow"
  - "time::now time::format time::add time::diff in shell-flow"
  - "assert::equal and assert::gt in shell-flow"
  - "env::set makes a variable visible to later commands"
  - "prompt::confirm and prompt::text in shell-flow"
  - "how do template variables work, {{name}} {{name || default}} {{name!}}"
  - "what does {{name ? text}} do"
  - "what is $ in shell-flow, {{$.name}}"
  - "json::parse::d as a string command says command not found"
  - "a shell command that contains :: in shell-flow"
---

# The command forms shell-flow understands

Every output below was produced by `@fnet/shell-flow` 0.4.2 on 2026-12-02, on macOS with Node
24.12.0. The node runs every command with `/bin/sh -c` (`spawn` with `shell: true`). The examples
are JSON or YAML; YAML is what a `commands:` block in a project file uses.

## The call and the result

```js
import shellFlow, { ProcessManager } from '@fnet/shell-flow';

const result = await shellFlow({ commands: ['echo one', 'echo two'] });
// prints one, two; result is { exitCode: 0 }
```

| Argument | Meaning |
| --- | --- |
| `commands` | A command, or a list of commands, run in order. |
| `parallel` | A list run at the same time. Used only when `commands` is absent. |
| `fork` | A list run at the same time. Used only when `commands` and `parallel` are absent. |
| `context` | The values templates can read. |
| `env` | Variables added to `process.env` for each command. |
| `wdir` | Working directory. Default: the process's working directory. |
| `onError` | `stop` (default), `continue` or `throw`. |
| `retry` | `false` (default), `true`, or `{ attempts, delay, factor, maxDelay, codes }`. |
| `gracefulTimeout` | Milliseconds the process manager waits after `SIGTERM` before `SIGKILL`. Default 1500. |
| `processManager` | A `ProcessManager` to share. If given, the node does not dispose of it. |

Only one of `commands`, `parallel` and `fork` is used. With `commands: ['echo cmd']` and
`fork: ['echo forked > f3.txt']` side by side, `cmd` was printed and `f3.txt` was never written.

| Result key | Present when | Holds |
| --- | --- | --- |
| `exitCode` | always | `process.exitCode`, or `0`. See the third document: this is a process-wide value. |
| `<name>` | a capture ran | `{ items: [{ stdout, stderr, code }] }`, or one `{ stdout, stderr, code }` in script mode |
| `$` | a builtin or a capture wrote to it | the runtime context |
| `error` | something failed | `{ message, command, code, onError }` of the last failure |
| `errors` | something failed | every failure, in order |

## Plain strings

A string is a shell command. Its output goes straight to the terminal unless it is captured.

- `commands: "echo single"` and `commands: ["echo one", "echo two"]` both work.
- A string that contains `::` is first checked for an expression. `echo a::b` and `echo std::cout`
  run as commands, because the part before `::` contains a space. `foo::bar` is taken as an
  unknown processor and run as a command too (`/bin/sh: foo::bar: command not found`).
- The builtins work only as objects. The string `json::parse::strform` ran as a shell command and
  failed with code 127. Write `{ "json::parse::d": "..." }`.
- A list item that is not a string or an object is skipped. In YAML, `- true` is a boolean and
  does nothing; write `- "true"`. A `null` item fails with
  `Cannot convert undefined or null to object`.

## Groups: `steps`, `parallel`, `fork`

An object with one of these keys is a group. The keys below apply to it.

```yaml
- steps: [echo s1, echo s2]           # one after another
- parallel: [sleep 1; echo p1, echo p2]  # at the same time, waits for all: p2 then p1
- fork: [./server.sh]                 # at the same time, does not wait
```

- **`steps`** runs its items in order with the full set of forms: strings, groups, control objects
  and expressions.
- **`parallel`** starts every item at once and waits until all have finished. Each item is run
  as its own one-item sequence.
- **`fork`** starts every item and moves on at once. What happens to the forked processes later
  depends on who owns the process manager: a direct call kills them when it returns
  (`sleep 2; echo done > f1.txt` was never written), while under `frun` they keep running and
  `frun` waits for them (`fork.txt` was written, `frun` took 2 s). A top-level `fork:` argument is
  different again: it is awaited like `parallel`.

| Group key | Meaning |
| --- | --- |
| `env` | Variables for the group. They replace the parent's `env`, they are not merged with it: with `env: {A: "1"}` at the top and `env: {B: "2"}` on a group, the group saw `A=[] B=[2]`. `process.env` is always included. |
| `wdir` | Working directory for the group, resolved against the process's working directory, not against the parent's `wdir`: `wdir: sub` at the top and `wdir: ..` on a group ran the group in the parent of the process directory. |
| `captureName` | Capture every command of a `steps` group under this name (see Capturing output). |
| `useScript` | Write the `steps` into one temporary `.sh` file and run it with `sh` (see Script mode). |
| `onError` | Policy for failures inside the group. See the third document for how far it reaches. |
| `retry` | Retry settings, handed down to every command inside. |
| `timeout` | Seconds for the whole group. |
| `when` | Skip the group unless the condition holds. |
| `description`, `usage` | Ignored by the node; `frun --list` shows them. |

An object with none of the known keys does nothing and reports nothing. A group written with
`step:` instead of `steps:` ran nothing and exited 0.

## Capturing output

```json
{"commands":[{"captureName":"build","steps":["echo one","echo err 1>&2","echo two"]},"echo visible"]}
```

printed only `visible`, and returned

```json
{"exitCode":0,"build":{"items":[
  {"stdout":"one\n","stderr":"","code":0},
  {"stdout":"","stderr":"err\n","code":0},
  {"stdout":"two\n","stderr":"","code":0}]}}
```

- A captured command's output is not shown on the terminal.
- `stdout` keeps its trailing newline.
- `captureName` puts the result at the top of the result object only. `capture::<name>` (below)
  puts it there and in `$`, so later commands can read `{{$.name.items.0.stdout}}`.
- The output of a command that fails is not kept. `{ "capture::c": "echo partial; exit 2" }`
  returned no `c` at all.

## Script mode: `useScript: true`

```json
{"useScript":true,"steps":["X=1","cd sub","echo \"X=$X pwd=$(basename $PWD)\"","false","echo still-runs"]}
```

printed `X=1 pwd=sub` and `still-runs`, and the result was `exitCode: 0`. Without `useScript` the
same variable is lost between steps (`X=[]`) and `cd` has no effect on the next step.

- All steps share one shell. A failing step in the middle is ignored; the status of the script is
  the status of its last command (`exit 5` last gave `exitCode: 5`). Put `set -e` first to stop on
  the first failure.
- With `captureName`, the result is one object, not a list: `{ stdout: "a\n", stderr: "", code: 1 }`.
- Only strings and `parallel`/`fork` groups of strings are allowed inside. `{ echo: hi }` fails with
  `Invalid command structure in steps.`
- On Node 24 every script run prints `[DEP0190] DeprecationWarning: Passing args to a child process
  with shell option true ...` on the error output.

## `when`: run a group only if

`when` stands beside `steps`, `parallel` or `fork` and is evaluated after templates are filled in.

| Condition | True when |
| --- | --- |
| a string | it is not `false`, `0`, `null`, `undefined` or empty, ignoring case and spaces. `"no"` is true. |
| a boolean or number | it is truthy |
| `{ equal: [a, b] }` | `String(a) === String(b)` |
| `{ not: v }` | `v` is one of the false strings above, or falsy |
| `{ contains: [h, n] }` | `h` includes `n`, as a list or as a string |
| `{ gt: [a, b] }`, `gte`, `lt`, `lte` | the numeric comparison |
| `{ exists: path }` | the path exists, relative to the process directory (not to `wdir`) |
| any other object | it has at least one key |

`when` cannot be combined with the control objects: `{ when: "yes", echo: "hi" }` fails with
`Echo command object must contain only the "echo" key`, and the same for `exit`. Put the control
object inside `steps`.

## `retry`

```yaml
- retry: { attempts: 3, delay: 1000, factor: 2, maxDelay: 30000, codes: [1] }
  steps: [...]
```

- Only exit codes listed in `codes` are retried. Default `[1]`. `exit 3` ran once.
- `retry: true` means 3 attempts, 1000 ms, factor 2. A plain number is not an attempt count:
  `retry: 5` also gave 3 attempts.
- Three failing attempts with the defaults took 3 s (1 s, then 2 s).
- On a group, the settings are handed down and each command inside is retried on its own. The
  group is not re-run from its first step: with `steps: [echo s1 >> f, false]` and two attempts,
  `s1` was written once.
- `retry::<n>::<command>` and `{ "retry::<n>": <command> }` set `attempts` to `n` for one command,
  with the other defaults.

## `timeout`

`timeout: <seconds>` on a `steps`, `parallel` or `fork` group. When the time is up the node
records `Command timed out after 1s` with code 124 and moves on as the parent's `onError` says.
`timeout: 0` means no limit. With `retry` on the same group, the limit covers all attempts
together. The command that was running is not stopped at that moment; the third document says
what happens to it.

## Control objects

Each must be the only key of its object.

| Object | Does |
| --- | --- |
| `{ echo: "text" }` | runs `echo "text"` in the shell. Only `"` and `\` are escaped, so `$HOME` and backticks are expanded: `{ echo: "Hi {{n}} $HOME" }` printed `Hi Ada /Users/...`. |
| `{ sleep: 2 }` | waits; a value that is not a number fails with `Sleep operation failed: Invalid sleep duration: NaN.` |
| `{ exit: 3 }` | stops everything the process manager tracks and ends the whole process with that code, 0 to 127. Nothing after it runs and the call never returns. |
| `{ pause: "text" }` or `{ pause: true }` | prints the text and waits for Enter. |
| `{ filemap: {...} }` | calls `@fnet/filemap`. `{ target: fm-out, sources: [{ source: fm-src, context: { name: Ada } }] }` with `fm-src/hi.txt.njk` containing `Hello {{ name }}!` wrote `fm-out/hi.txt.njk` containing `Hello Ada!`. |

## Expressions

An expression is an object key, or for `capture::` and `retry::` also a string prefix.

### `capture::<name>`

```json
{"commands":[{"capture::a":"echo A"},"capture::b::echo B","echo \"a=[{{$.a.items.0.stdout}}]\""]}
```

printed `a=[A` and `]` on the next line (the captured newline), and returned `a` and `b` both at
the top level and in `$`. A template reads them from `$`: `{{b.items.0.stdout}}` was empty.

Forms can be combined: `retry::2::capture::l2::echo L2` and
`{ "retry::2": { "capture::logs": "echo LOG" } }` both captured.

### `each::<item>::<path>`

```json
{"context":{"names":["a","b"]},"commands":[
  {"json::parse::svc":"[{\"name\":\"api\",\"port\":1},{\"name\":\"web\",\"port\":2}]"},
  {"each::s::$.svc":[{"echo":"svc {{s.name}}:{{s.port}}"},"echo shell {{s.name}}"]},
  {"each::n::names":"echo ctx {{n}}"}]}
```

printed `svc api:1`, `shell api`, `svc web:2`, `shell web`, `ctx a`, `ctx b`.

- The path is looked up in the context and in `$` (`$.svc`, or a context name such as `names`).
- A path that is not a list fails with `each:: path "$.nope" did not resolve to an array. Got: undefined`.
- The item name does not exist after the loop: `{{s.name}}` after it was empty.

### `pipe::<name>`

```json
{"pipe::r":["echo hello world","txt::upper::_p","encode::base64::_p2"]}
```

gave `$.r = "SEVMTE8gV09STEQ="`, with `$._p = "HELLO WORLD"` and `$._p2` kept as well.
`{ "pipe::v": ["node --version"] }` gave `$.v = "v24.12.0"`: the last line break is removed.

- A builtin in a pipe receives the previous value as its input.
- A shell command does not. Its standard input is not fed from the previous step:
  `["echo hello", "read -t 1 x; echo \"stdin=[$x]\""]` gave `stdin=[]` after one second. Its output
  replaces the pipe value.

## Builtins

The key is `<processor>::<operation>::<name>`, the value is the input. The result goes to `$.<name>`.
All of these were measured in one run, inputs as shown.

| Key | Input | `$.<name>` |
| --- | --- | --- |
| `json::parse::d` | `'{"user":{"name":"Ada"},"n":[1,2]}'` | the object |
| `json::get::nm` | `$.d.user.name` | `"Ada"` |
| `json::stringify::s` | `"{{$.d}}"` | the object as indented JSON text |
| `txt::upper::u`, `txt::lower::l`, `txt::trim::t` | `abc`, `ABC`, `"  x  "` | `ABC`, `abc`, `x` |
| `txt::replace::r` | `{ input: a-b-c, search: "-", replace: "+" }` | `a+b+c` (`search` is a regular expression, flags `g` by default) |
| `txt::split::sp` | `{ input: "a,b" }` | `["a","b"]` (delimiter `,` by default) |
| `txt::join::j` | `{ input: [a, b], delimiter: "\|" }` | `a\|b` |
| `encode::base64::b`, `decode::base64::db` | `hi`, `aGk=` | `aGk=`, `hi` |
| `encode::url::eu`, `decode::url::du` | `a b&c`, `a%20b` | `a%20b%26c`, `a b` |
| `hash::sha256::h`, `hash::md5::m` | `abc` | the hex digest |
| `file::write::w` | `{ path: fw.txt, content: hello }` | `{ path: <absolute>, success: true }` |
| `file::read::rd`, `file::exists::ex` | `fw.txt` | `"hello"`, `true` |
| `file::copy::cp` | `{ from: fw.txt, to: fw3.txt }` | `{ from, to, success: true }` |
| `file::list::ls`, `file::delete::del` | `.`, `fw3.txt` | the names in the directory; `{ path, deleted: true }` |
| `time::parse::tp` | `2024-10-14T00:00:00Z` | `1728864000000` |
| `time::format::tf` | `{ timestamp: "{{$.tp}}", format: iso }` | `2024-10-14T00:00:00.000Z`; `format: YYYY/MM/DD` gave `2024/10/14` |
| `time::add::ta2` | `{ timestamp: 1728864000000, amount: 1, unit: hours }` | `1728867600000` |
| `time::diff::td` | `{ from: 1728864000000, to: 1728867600000, unit: hours }` | `1` |
| `time::now::t` | anything | milliseconds since 1970 |
| `env::set::es` | `[SF_DEMO, v1]` or `{ name, value }` | `{ name, value, set: true }`; the next command printed `SF_DEMO=v1` |
| `env::get::eg`, `env::exists::ee`, `env::list::el` | `SF_DEMO`, `SF_DEMO`, `SF_*` | `"v1"`, `true`, `{ SF_DEMO: "v1" }` |
| `env::delete::ed` | `SF_DEMO` | `{ name, deleted: true }`; a later `env::get` gave `null` |
| `assert::equal::a1` | `["1", "1"]` | `{ passed: true, actual, expected }` |
| `assert::gt::a3` | `["{{$.d.n.length}}", 1]` | `{ passed: true, actual: 2, expected: 1 }` |
| `http::get::r` | a URL, or `{ url, headers }` | `{ status, statusText, headers, body }` (from source; not called against a server here) |
| `prompt::ok` | `Proceed?` | `true` after the answer `y` |
| `prompt::text::who` | `{ message, default }` | the typed text, or the default on an empty answer |

The assert operations are `equal`, `not_equal`, `contains`, `exists`, `truthy`, `gt`, `gte`, `lt`
and `lte`. A failed assertion is a failure like any other: `["1", "2"]` recorded
`Assertion failed (equal): Expected "2" but got "1"`. `http::` also has `post`, `put` and
`delete`, which take `{ url, body, headers }` and send JSON.

Things to know:

- `env::set` changes `process.env` of the running process. Under `frun` the variable stays set for
  every later command of the run.
- A string input is filled in as a template, so the result is text. `json::stringify` is the one
  exception, and only when the input is exactly `{{$.name}}`: `"x {{$.d}}"` gave
  `"x [object Object]"`. The same matters for `time::add` (next document).
- `prompt::` reads the terminal. With answers piped in, one prompt worked; a second one in the same
  run never got its answer.

## Templates

`{{path}}` is replaced in every string of a command before it runs, from `context` and `$`.

| Form | Gives |
| --- | --- |
| `{{user.name}}`, `{{list[1].n}}`, `{{list.0.n}}` | the value as text: `Ada`, `b`, `a` |
| `{{zero}}`, `{{f}}` with `0` and `false` | `0`, `false` |
| `{{user}}`, `{{list}}` | `[object Object]`, `[object Object],[object Object]` |
| `{{missing}}` | the empty string |
| `{{name \|\| default}}` | `default` when the name does not exist; an existing empty string stays empty |
| `{{name!}}` | fails with `Required template variable not found: name` when it does not exist |
| `{{name! \|\| d}}` | fails with `Cannot use strict mode (!) with default value for template variable: name` |
| `{{name ? text}}` | `text` when the name exists, whatever its value (`false` included); otherwise empty |

- A value that contains `|`, such as `x|y`, comes out whole.
- There is no `else`: `{{a ? 0 : 1}}` gives the text `0 : 1`.
- Values are inserted as they are, without shell quoting.
- When a template is filled in matters: see the first document on `steps:` groups.
