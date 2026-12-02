---
doc: shell-flow-kernel-node
kind: answers

tags:
  - shell-flow
  - flownet
  - frun
  - fnet
  - fnode
  - cli
  - kernel-node
  - commands
  - flow-step
  - templates

audience:
  - ai-agent
  - maintainer
  - flow-author

summary: |
  Why `@fnet/shell-flow` is a kernel node of Flownet. `frun <group>`, `fnode run` and `fnet run`
  read the project file's `commands:` through `@fnet/yaml` and run the chosen group with this node,
  passing `args`, `argv` and `projectType` as template context. A flow step with the key `shell`
  is compiled into `call: npm:@fnet/shell-flow`. And `fnet`, `fnode` and `frun` all track their
  child processes with its `ProcessManager`. This document shows what a command can read
  (`{{args.name}}`, `{{argv.2}}`), why `{{$.x}}` is empty inside a `steps:` group but works in a
  list group, the three forms of the `shell` step and the one that silently runs nothing, and what
  a shell step does to the flow around it: relative `wdir`, the exit code it leaves behind, and
  `exit`, which ends the whole flow. Measured with `@fnet/shell-flow` 0.4.2 and fnet CLI 1.26.1.

queries:
  - why is @fnet/shell-flow a kernel node of Flownet
  - how does frun run commands
  - what can I write in the commands section of fnet.yml
  - what can I write in the commands section of fnode.yml
  - how do I pass arguments to a frun command
  - "how do I use {{args.name}} in frun commands"
  - "what is in args and argv in a frun command template"
  - "frun --dry-run flag in template, args.dry_run"
  - "{{$.x}} is empty inside steps in frun"
  - "json::parse result not visible in the next step of a frun group"
  - "each:: inside a frun steps group gives empty items"
  - "when: {{$.x}} is always skipped inside steps"
  - difference between a list group and a steps group in frun
  - what is the difference between frun, fnode run and fnet run
  - frun says No project file found in current directory
  - "frun Command group not found in fnode.yml"
  - does frun --list show the description of a command
  - "how do I run shell commands in a flow, shell: step"
  - "[npm-block] shell --> @fnet/shell-flow"
  - "shell: with a list of commands does nothing in a flow"
  - what does the shell step return in a flow
  - relative wdir in a shell step fails with posix_spawn /bin/sh ENOENT
  - "ENOENT: no such file or directory, posix_spawn '/bin/sh'"
  - why does my flow exit with code 1 after a shell step failed
  - shell step exitCode is 1 although the command succeeded
  - "exit: in a shell step ends the whole flow"
  - fnet cli exits 0 although the flow failed
  - what is ProcessManager in @fnet/shell-flow
---

# Why shell-flow is a kernel node: frun, the shell step and the process manager

## The short answer

A Flownet project offers its own commands in its project file, under `commands:`. Nothing in the
CLI runs those commands itself: `frun` hands the chosen group to `@fnet/shell-flow` and leaves the
rest to it. So the forms this node understands are the forms every `commands:` block may use, and
a change in this node changes what every `frun` does.

The second reason is in the flow builder: `shell` is one of the step keys it knows by name. The
third is the process manager: the `fnet`, `fnode` and `frun` commands each create one
`ProcessManager` from this package and register the processes they start with it.

Everything here was measured on 2026-12-02 with `@fnet/shell-flow` 0.4.2 and fnet CLI 1.26.1, on
macOS with Node 24.12.0. The CLI installs exactly this version of the node.

## The places the CLI uses it

| Where | What it does | In `fnetai/cli` |
| --- | --- | --- |
| `frun <group>`, `fnode run <group>`, `fnet run <group>` | runs `commands.<group>` of the project file | `src/utils/common-run.js` |
| a flow step with the key `shell` | compiles to `call: npm:@fnet/shell-flow` | `src/builder/wf-builder.js`, `src/builder/block/npm-block/index.js` |
| startup of `fnet`, `fnode` and `frun` | `new ProcessManager()`, shared by every child process the command starts | `src/fnet-cli/index.js`, `src/fnode-cli/index.js`, `src/frun-cli/index.js`, `src/utils/cli-utils.js` |

## How `frun` runs a group

1. It looks for `fnode.yml` and then `fnet.yml` (and the older `.yaml` names) in the current
   directory only. From a subdirectory it stops with
   `Error: No project file (fnode.yml or fnet.yml) found in current directory`.
2. It reads the file through `@fnet/yaml` with the `--ftag` values plus the platform and CPU tags.
3. It takes `commands.<group>`. A missing group ends with
   `Error: Command group 'nosuch' not found in fnode.yml` and exit status 1.
4. It calls the node:

```js
await fnetShellFlow({
  commands: commandGroup,
  context: { args, argv, projectType },
  processManager
});
```

`fnode run <group>` and `fnet run <group>` go through the same function. `frun` looks for either
project type, `fnode run` only for `fnode.yml`, `fnet run` only for `fnet.yml`.

`frun --list` prints each group's `description` and `usage`. The node itself ignores those two
keys.

### What a command can read

The template context has three names.

| Name | What it holds |
| --- | --- |
| `args` | the parsed command line (yargs): every `--flag`, `group`, `options` (the extra positional words), `ftag`, `$0` |
| `argv` | `process.argv` as an array; `{{argv.2}}` is the group name |
| `projectType` | `fnode` or `fnet` |

With this project file:

```yaml
commands:
  greet:
    description: Greets
    usage: frun greet --name Ada
    steps:
      - echo "name={{args.name}} pos={{args.options}} group={{args.group}} type={{projectType}}"
      - echo "kebab={{args.dry_run}} camel={{args.dryRun}} raw={{args.dry-run}}"
```

`frun greet --name Ada extra1 extra2` prints

```text
name=Ada pos=extra1,extra2 group=greet type=fnode
kebab= camel= raw=
```

and `frun greet --dry-run yes` prints `kebab=yes camel=yes raw=yes` on its second line. A flag
with a dash in its name is reachable three ways: `frun` adds an underscore copy (`dry_run`), and
yargs adds the camel case copy.

A name that is not there becomes the empty string. `{{args.nope || fallback}}` gives `fallback`.
`{{args.prod ? --production}}` gives `--production` whenever `--prod` was given at all, even as
`--prod false` or `--no-prod`: the condition tests whether the value exists, not whether it is
true. The reference document lists every template form.

A value is pasted into the command line as it is, without quoting. With
`- echo name={{args.name}}`, `frun inj --name 'Ada; echo second-command'` prints `name=Ada` and
then runs `echo second-command`. Quote values in the command, and do not pass untrusted input.

### A `steps:` group and a list group are not the same

A group can be written as a list or as an object with `steps:`.

```yaml
commands:
  as-list:
    - json::parse::d: '{"a":1,"items":["x","y"]}'
    - echo "a=[{{$.d.a}}]"
  as-steps:
    description: same commands, inside steps
    steps:
      - json::parse::d: '{"a":1,"items":["x","y"]}'
      - echo "a=[{{$.d.a}}]"
```

`frun as-list` prints `a=[1]`. `frun as-steps` prints `a=[]`.

The node fills in the templates of an item when it reaches that item. For a list, each command is
an item. For an object, the whole object is one item, so every template inside `steps:` is filled
in once, when the group starts, before the first step has run. At that moment `$` is empty.

What follows for a `steps:` group, all measured:

- `{{$.name}}` is empty in every step, whatever an earlier builtin, `capture::` or `pipe::` wrote.
- `when: "{{$.d.a}}"` is always false, and the step is always skipped.
- `each::it::$.d.items` still loops over the list, because it reads the list at run time, but
  `{{it}}` in its body is already empty: two lines `item=[]`.
- `{{args.name}}`, `{{argv.2}}` and `{{projectType}}` work, because they exist from the start.
- A required variable that is missing, `{{args.name!}}`, stops the group before its first step.
  In a list group the steps before it run.

So: use `steps:` when a group needs `description`, `usage`, `env`, `wdir`, `onError` or `timeout`
and its commands only read `args`. Use a list when commands read what earlier commands produced.
The same holds for nested groups in a direct call: `$` is filled in per item of the list that is
being run.

## The `shell` step in a flow

The builder compiles fifteen step keys into a call to an npm package; `shell` is the one for this
node, with `commands` as its main argument. During `fnet build` the log shows
`[npm-block] shell --> @fnet/shell-flow`, the step becomes `call: npm:@fnet/shell-flow`, and the
built project depends on `@fnet/shell-flow` `^0.4`.

```yaml
flows:
  main:
    steps:
      - short:
          shell: echo "short-form pwd=$(pwd)"
          assign:
            - r1: e::result
      - full:
          shell:
            commands:
              - capture::who: echo full-form
              - echo "ctx={{greeting}}"
            context:
              greeting: hello
          assign:
            - r2: e::result
      - done:
          return: v::r2
```

Three forms, and what each did:

- **A string.** `shell: <command>`. The string becomes `commands`. It ran.
- **An object.** `shell:` with an object. The object is the whole argument list of the node:
  `commands`, `context`, `env`, `wdir`, `onError`, `retry`, `gracefulTimeout`. It ran, and flow
  values can be passed in: `context: { name: v::name }` with `commands: echo "hi {{name}}"` printed
  `hi Ada`.
- **A list.** `shell: [echo list-item-a, echo list-item-b]`. Nothing ran and the step returned
  `{ exitCode: 0 }`. The builder treats every value of type `object` as the argument list, and a
  list is of that type, so the node was called with the two strings as two separate arguments and
  found no `commands` in the first. Write a list under `commands:` instead.

The result of the step is the node's return value: `exitCode`, a key per captured name, `$` when a
builtin or capture wrote to it, and `error` and `errors` when something failed. A step without
`context` has no template values: `{{x}}` becomes the empty string.

### What a shell step does to the flow around it

- **A relative `wdir` is resolved against the working directory of the running process.**
  `fnet cli` runs the build from `.workspace/`, so `$(pwd)` in a short-form command printed the
  path of the project's `.workspace` directory, and `wdir: ./data` with `data/` beside `fnet.yml`
  ended in
  `ENOENT: no such file or directory, posix_spawn '/bin/sh'`. The message names the shell, not the
  missing directory. An absolute `wdir` worked.
- **A failing command does not fail the step.** With the default policy the node records the error
  in the result and returns; the flow goes on to its next step. A step `shell: exit 3` followed by
  `shell: echo after-fail` printed `after-fail`.
- **It sets the exit code of the whole process.** The node writes the failing command's code to
  `process.exitCode`, and it reports `process.exitCode` as `exitCode`. In a flow whose first shell
  step failed, a later step `shell: "true"` returned `{ exitCode: 1 }`, and the built program
  exited with status 1 after the flow returned normally. The `error.code` of the later failure (3)
  and the `exitCode` (1, from the earlier one) can therefore disagree.
- **`exit` ends the flow.** A step with `commands: [echo before-exit, { exit: 0 }]` printed
  `before-exit` and the process ended there; the next step and the flow's `return` never ran.
- **`fnet cli` hides the status.** It printed `error: script "cli" exited with code 1` and itself
  exited 0. Run the built program directly (`cd .workspace && bun ./dist/cli/esm/index.js`) to see
  the real status.

## The process manager

`ProcessManager` keeps a set of child processes. When asked to terminate them it sends `SIGTERM`
to each process tree (with `tree-kill`), polls every 250 ms, and sends `SIGKILL` to whatever is
still alive when its time is up. On construction it adds handlers for `SIGINT`, `SIGTERM`,
`uncaughtException` and `unhandledRejection` to the process that created it. All of this is in
`src/core/ProcessManager.js`.

`fnet`, `fnode` and `frun` each create one at startup and pass it to whatever they spawn, and
`frun` passes it to the node as `processManager`. When a caller passes its own manager, the node
does not dispose of it at the end; when it does not, the node creates one per call and disposes of
it, which kills whatever that call started and left running. The third document shows what this
means for `fork`, timeouts and signals, including a measured case where a child outlives `frun`.
