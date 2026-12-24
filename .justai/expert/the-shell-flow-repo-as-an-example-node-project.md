---
tags:
  - shell-flow
  - flownet
  - node-project
  - example
  - fnode
  - project-structure
  - testing
  - bun
  - publishing

summary: |
  The `fnetai/shell-flow` repo is a Flownet node project with more than one source file: an
  entry in `src/index.js`, modules beside it, the Bun runtime, generated type declarations, a
  development-only CLI as test runner with about sixty case files, a helper node project
  inside `tests/`, and an npm target.

queries:
  # Questions
  - "How is the @fnet/shell-flow repo organized?"
  - "How do I build and test the shell-flow repo?"
  - "How do I split a Flownet node into several modules?"
  - "How do I export more than the default function from a Flownet node?"
  - "How do I get type declarations for a Flownet node?"
  - "How do I use the bun runtime for a Flownet node?"
  - "How do I organise many tests of a node into command groups?"
  - "Can a Flownet project contain another Flownet project?"
  - "How is @fnet/shell-flow published to npm?"

  # Noun/keyword phrases
  - "fnetai/shell-flow"
  - "Multi-file node"
  - "s::runtime.type: bun"
  - "dts: true"
  - "Type declarations"
  - "Named exports"
  - "tests/*.fnet"
  - "test-all"
  - "frun node-deploy"

  # Imperative/task forms
  - "Show me a real Flownet node project with several source files"
  - "Split a node into several modules"
  - "Export more than the default function"
  - "Generate type declarations for a node"
  - "Build a node with Bun"
  - "Organise the tests of a node into command groups"
  - "Add a test case to a node"
  - "Build and test the shell-flow repo"
  - "Publish a node to npm"

  # Symptoms
  - "A test case that is expected to fail stops the group"
---

# The shell-flow repo as an example node project

Read this repo as a template for a node that has grown beyond one file. The author still
writes only the node, its project file and its tests; the CLI generates the rest under
`.workspace/`.

## What is in the repo

| Path | Role |
| --- | --- |
| `src/index.js` | the entry: `export default async function (input)` and `export { ProcessManager }` |
| `src/core/`, `src/executors/`, `src/utils/` | modules the entry imports |
| `fnode.yml` | the project file: name, features, commands |
| `cli/index.js` | a development-only CLI, used as the test runner |
| `tests/*.fnet` | one case per file: an input of the node |
| `tests/simple-server/` | a second, small node project used by some tests |
| `fnet/how-to.md`, `readme.md` | the texts of the published readme |
| `fnet/targets.yaml` | the npm target and its version |

Only `src/index.js` is fixed by the CLI. How the code behind it is split is up to the author.
Named exports beside the default one are published as they are.

## The project file

```yaml
name: shell-flow

features:
  s::runtime.type: bun
  dts: true
  app: false
  cli: false
  t::dev::cli: true
```

| Line | Effect |
| --- | --- |
| `s::runtime.type: bun` | the node is built with Bun |
| `dts: true` | type declarations (`.d.ts`) are generated from the source and its JSDoc types |
| `app: false`, `cli: false` | a library |
| `t::dev::cli: true` | a CLI entry in development builds only |

## The development loop

```bash
fnode build --ftag dev    # library + development CLI
frun test-basic           # one category
frun test-all             # all automated categories
frun --list               # every group with its description
```

Each category is a command group whose steps run one case:

```yaml
test-error:
  description: Error handling policy tests (stop, continue, capture)
  usage: frun test-error
  steps:
    - fnode cli --config error-01-stop || true
    - fnode cli --config error-02-continue
```

`|| true` marks a case that is expected to end with a failure. `test-all` is a list of
`frun test-<category>` steps. Cases that need a person at the keyboard have their own groups
(`test-interactive`, `test-signal`) and are left out of `test-all`.

## The test runner

Because `cli/index.js` exists, the generated CLI wraps it. It loads `tests/<config>.fnet` with
`@fnet/config` and calls the node with the content:

```yaml
# tests/basic-01-simple-commands.fnet
commands:
  - echo: "Test: Simple sequential commands"
  - "echo 'Command 1'"
```

A case file is exactly what a user of the node would pass. Adding a test is adding a file and
one line in a group.

## A project inside the project

```yaml
prepare-simple-server:
  description: Build and compile the simple-server test helper
  wdir: tests/simple-server
  steps:
    - fnode build
    - fnode cli:compile
    - ./.workspace/bun/.bin/simple-server --help
```

`tests/simple-server/` has its own `fnode.yaml` with an `input` schema. `wdir` runs the CLI
there; `fnode cli:compile` turns its CLI into a single executable under `.workspace/bun/.bin/`.

## Publishing

```yaml
# fnet/targets.yaml
npm-default:
  type: npm
  enabled: true
  version: "0.4.2"
  params:
    name: "@fnet/shell-flow"
```

`frun node-deploy` runs `fnode deploy`: a plain build without the `dev` tag, then the npm
target, which raises the patch version, publishes and writes the version back to this file.

## Related

- The same pattern in one file: the `@fnet/yaml` repo
- Command groups: `define-command-groups-and-run-them-with-frun.md`
