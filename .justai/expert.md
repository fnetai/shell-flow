---
doc: shell-flow-expert
kind: answers-index

tags:
  - answers
  - index
  - shell-flow
  - flownet
  - fnet
  - frun
  - kernel-node

audience:
  - ai-agent
  - maintainer
  - flow-author

summary: >
  The index for shell-flow, published as `@fnet/shell-flow`: the Flownet node that takes a list of
  shell commands and command groups and runs them in sequence, in parallel or in the background,
  with templates, retries, timeouts, conditions, captured output and builtin operations such as
  `json::`, `file::` and `txt::`. It is a kernel node of Flownet: every `frun <group>` runs the
  group through it, a flow can call it as a step with the key `shell`, and the fnet, fnode and
  frun commands all track their child processes with its ProcessManager. This document says what
  the node is and routes the rest to three deep documents.

queries:
  - what is @fnet/shell-flow
  - what is the fnetai/shell-flow repo
  - what does the shell-flow node do in Flownet
  - what runs the commands section of fnet.yml
  - what runs frun commands
  - is shell-flow a kernel node of Flownet
  - which Flownet nodes are built into the CLI
  - where is the source of @fnet/shell-flow
  - how do I run the tests of @fnet/shell-flow
  - "frun dev in shell-flow says Script not found cli:dev"
  - "fnode build -ftag dev does not apply the dev tag"
---

# shell-flow (`@fnet/shell-flow`)

**What is it?** A Flownet node: one async function. It takes `commands`, a list whose items are
shell command strings, command groups (`steps`, `parallel`, `fork`) and builtin operations, and
runs them. It returns an object with `exitCode`, any captured output, the runtime context `$`
where builtins put their results, and the errors that happened. It also exports the class
`ProcessManager`, which tracks every child process and kills the whole tree on exit or on a signal.

**Why is it a kernel node?** Three reasons, all in the CLI's code (`fnetai/cli`).

1. `frun <group>`, `fnode run <group>` and `fnet run <group>` read the project file's `commands:`
   and hand the chosen group to this node, with `args`, `argv` and `projectType` as template
   context. Every `commands:` block in every `fnet.yml` and `fnode.yml` is a shell-flow document.
2. The flow builder knows it by name. A step with the key `shell` is compiled into
   `call: npm:@fnet/shell-flow`, the same way `yaml` is compiled into a call to `@fnet/yaml`.
3. `fnet`, `fnode` and `frun` each create one `ProcessManager` from this package when they start
   and register the processes they spawn with it: the pass-through commands such as `fnode cli`,
   `fnode bun` and `fnet npm`, the compile and install steps of `fnode install`, and the commands
   that `frun` runs.

**Where is it?** On npm as `@fnet/shell-flow`, version 0.4.2 when this was written, and that is
the version fnet CLI 1.26.1 installs. The published build was made from the files in `src/` as
they are in this repo: its source map carries the same text. The repo is itself an fnode project,
described by `fnode.yml`.

## The deep documents

- [Why shell-flow is a kernel node: frun, the shell step and the process manager](expert/why-shell-flow-is-a-kernel-node-frun-the-shell-step-and-the-process-manager.md):
  what `frun` passes and what a command can read with `{{args.name}}`, why `{{$.x}}` is empty
  inside a `steps:` group, the `shell` step of a flow in its three forms, and what a shell step does
  to the flow around it.
- [The command forms shell-flow understands](expert/the-command-forms-shell-flow-understands.md):
  the reference. Strings, lists, `steps`, `parallel`, `fork`, `useScript`, `env`, `wdir`,
  `captureName`, `when`, `retry`, `timeout`, the control objects (`echo`, `sleep`, `exit`,
  `pause`, `filemap`), the expressions (`capture::`, `retry::`, `each::`, `pipe::`) and every
  builtin, with input and measured output.
- [What shell-flow does when a command fails, times out or is interrupted](expert/what-shell-flow-does-when-a-command-fails-times-out-or-is-interrupted.md):
  exit codes, what stops and what goes on, how far `onError` reaches, timeouts that do not kill,
  missing template variables, signals and child cleanup, and the examples in the guide that do not
  work.

## Working on the node itself

Everything below was measured on 2026-12-02 with fnet CLI 1.26.1, in a copy of the repo outside
the clone.

- The node is plain JavaScript in `src/`. `cli/index.js` is a test harness: it loads
  `tests/<name>.fnet` with `@fnet/config` and calls the node with its content. The harness is only
  built when the tag `dev` is active (`t::dev::cli: true` in `fnode.yml`).
- `frun dev` does not produce the harness. It runs `fnode build -ftag dev`, with one dash, and the
  tag is not applied: the built `.workspace/package.json` has no `cli` scripts, and the second step
  ends with `error: Script not found "cli:dev"`. The run still exits 0. Build with two dashes
  instead: `fnode build --ftag dev`.
- After `fnode build --ftag dev`, the test commands work. `frun test-basic` prints the output of
  `basic-01-simple-commands` and `basic-02-script-mode` and the result object of each. Before any
  build, `frun test-basic` prints nothing and exits 1.
- `tests/` holds only `.fnet` files, so the `@fnet/config` lookup that breaks the yaml repo's tests
  (`.yml` and `.yaml` tried before `.fnet`) does not affect this repo.
- A test prints what happened and asserts little; a person or an agent has to read the output.
  `fnode cli` also exits 0 when the harness exits non-zero, so the exit status of `frun test-all`
  says nothing. Run the built harness directly to see the real status:
  `cd .workspace && bun ./dist/cli/esm/index.js --config error-01-stop` exits 127, as that test
  intends.
- Many tests are not self-contained. `builtin-06-file`, `builtin-04-filemap`, the retry tests and
  `env-01-wdir` write to or work in `/tmp`; `builtin-07-http` calls `httpbin.org`; the `signal-*`,
  `control-06` to `control-09` and `test-ctrl-c-*` tests start servers and wait for CTRL+C. The
  twenty-five tests without such side effects were run one by one with the built harness. All
  exited 0 except `error-01-stop` (127) and `error-04-throw` (1), the two that are meant to fail.
- The repo tracks `fnode.yml`, so the CLI's rename of `fnode.yaml` does not happen here. The helper
  project `tests/simple-server/` still has an `fnode.yaml`. Any `fnode` or `frun` command run in
  that directory, including the `fnode build` of `frun prepare-simple-server`, renames it to
  `fnode.yml` in the working tree, and git then shows a deleted and an untracked file.
