/**
 * How the runs of a program end: one place for every run and every ProcessManager in it, so that they end
 * together and the program ends once, when the last of them is done (fnetai/cli#515).
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GRACE, endTrees } from './end-trees.js';
import ShellError from './ShellError.js';

const SIGNALS = { SIGINT: 130, SIGTERM: 143 };
const ERRORS = ['uncaughtException', 'unhandledRejection'];
/** A second Ctrl+C sooner than this is still the first one: a flow in a flow hears one press more than once. */
const TWICE = 500;

/**
 * What the copies of this package in one program share, and with them other code that ends processes of its own
 * (a flow's `pipeline:`):
 * - `ending`: a promise of each, from when it begins to end. The program does not leave before all are kept.
 * - `listeners`: their listeners for signals. Any other listener belongs to the program.
 * - `id`: the mark of this program. Everything it starts inherits it, below those of the programs above.
 */
const shared = (globalThis[Symbol.for('@fnet/ending')] ??= { ending: new Set(), listeners: new Set(), id: null });

const managers = new Set();
const running = new Map(); // child process -> how long it has to end
let lastGrace = GRACE; // for what the last command left behind
let struck = 0; // when a command was last ended by a signal, and not by us
let first = null; // the signal or error that ends the runs, while they end
let leaving = false; // and the program with them
let over = null; // a promise: they have ended
let ends = 0; // how often runs were told to end: those that began before the last time are over
let last = null; // by what
let pressed = 0; // the last SIGINT
let hurry = { now: false };
const cleanups = new Set();

const report = (error) => {
  try {
    console.error(error instanceof Error ? (error.stack || error.message) : error);
  } catch {
    // Standard error may be gone; the exit code still says it.
  }
};

/** The mark of this program. Only what its runs start gets it (`childEnv`), not what the program starts itself. */
const mark = () => (shared.id ??= randomBytes(12).toString('hex'));

/** FNET_RUNS as our commands inherit it: a mark for each program above, and ours. */
const marks = () => [process.env.FNET_RUNS, mark()].filter(Boolean).join(':');

/** The environment for a command of a run. Whoever starts a process and gives it to `track` starts it with this. */
export const childEnv = (env) => ({ ...process.env, ...env, FNET_RUNS: marks() });

/**
 * The folder of a whole tree of programs, named by the mark of the topmost. It exists only while they end: each
 * writes its number in it, and those above leave what is below that number to it.
 */
function meeting() {
  const [topmost] = marks().split(':');
  return { folder: path.join(os.tmpdir(), `fnet-ending-${topmost}`), ours: topmost === shared.id };
}

function speak() {
  const { folder, ours } = meeting();
  const file = path.join(folder, String(process.pid));
  try {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, '');
  } catch {
    // Nobody knows then, and those above tell everybody
  }
  return () => {
    try {
      // One below us may have been killed before it could take its own number back.
      if (ours) fs.rmSync(folder, { recursive: true, force: true });
      else {
        fs.unlinkSync(file);
        fs.rmdirSync(folder); // the last one, when nobody above us is ending
      }
    } catch {
      // Others are still in it, or it is gone
    }
  };
}

function speakers() {
  try {
    return fs.readdirSync(meeting().folder).map(Number).filter((pid) => pid !== process.pid);
  } catch {
    return [];
  }
}

async function endAll({ heard }) {
  const children = [...running.keys()];
  const grace = running.size > 0 ? Math.max(...running.values()) : lastGrace;
  // A listener of whoever started a process itself would end the program while others are still ending.
  for (const child of children) if (!child[OURS]) child.removeAllListeners();
  const endedItself = (pid) => {
    const { exitCode } = children.find((child) => child.pid === pid);
    return exitCode !== null && !Object.values(SIGNALS).includes(exitCode);
  };
  await endTrees(children.map((child) => child.pid), { grace, heard, mark: mark(), endedItself, speakers, hurry });
}
const OURS = Symbol('a command of a run');

/**
 * The `pipeline:` and `call: bin:` steps of a flow that the Flownet CLI built up to 1.71.0. They end their own
 * processes and know nothing of `shared`; a second signal means "kill now" to them. They stop listening when they
 * are done.
 */
const isPipeline = (listener) => listener.name === 'onSigInt' || listener.name === 'onSigTerm';
const pipelinesEnd = async () => {
  while (Object.keys(SIGNALS).some((name) => process.listeners(name).some(isPipeline))) await new Promise((resolve) => setTimeout(resolve, 25));
};

/**
 * Does the program listen itself? Then it decides whether it ends, and only the runs do. `signal-exit`, which many
 * packages bring along, does not count: it cleans up and ends the program when nobody else listens any more.
 */
function othersListen(name) {
  const others = process.listeners(name).filter((one) => !shared.listeners.has(one) && !isPipeline(one)).length;
  const signalExit = globalThis[Symbol.for('signal-exit emitter')] ?? process.__signal_exit_emitter__;
  return others > (signalExit && name in SIGNALS ? signalExit.count ?? 1 : 0);
}

function begin(name, { heard = false, leaves, end }) {
  first = name;
  last = name;
  leaving = leaves;
  ends += 1;
  hurry = { now: false };
  const silent = speak();
  const ended = endAll({ heard }).catch(() => {});
  shared.ending.add(ended);
  over = settle(ended).then(() => {
    silent();
    if (leaving) {
      for (const clean of cleanups) clean();
      end();
      return;
    }
    // The program goes on, and may start new runs.
    first = null;
    pressed = 0;
    listenNoMore({ at: 'once' });
  });
}

/** Waits for everybody in this program that ends processes; at most a while longer than any of them should take. */
async function settle(ours) {
  await ours;
  if (leaving) {
    let late;
    const enough = new Promise((resolve) => { late = setTimeout(resolve, GRACE + 2000, true); });
    if (first in SIGNALS) await Promise.race([pipelinesEnd(), enough]);
    while (shared.ending.size > 0) {
      const all = [...shared.ending];
      if (await Promise.race([Promise.all(all), enough]) === true) break;
      for (const one of all) shared.ending.delete(one);
    }
    clearTimeout(late);
  }
  shared.ending.delete(ours);
  // What the commands wrote last
  await new Promise((resolve) => setTimeout(resolve, 50));
}

function onSignal(name) {
  if (first !== null) {
    if (name !== 'SIGINT') return;
    const now = Date.now();
    if (pressed > 0 && now - pressed >= TWICE) hurry.now = true;
    pressed ||= now;
    return;
  }
  if (name === 'SIGINT') pressed = Date.now();
  begin(name, {
    // A command that the same signal has just ended: it went to the whole group, and everybody has heard it.
    heard: name === 'SIGINT' || Date.now() - struck < 200 ? name : false,
    leaves: [...managers].some((manager) => manager.leaves) || !othersListen(name),
    end() {
      // By the signal itself, so that whoever started this program sees how it ended.
      for (const one of Object.keys(SIGNALS)) process.off(one, listeners[one]);
      setTimeout(() => process.exit(SIGNALS[name]), 500);
      process.kill(process.pid, name);
    },
  });
}

function onError(kind, error) {
  // Who listens to this kind beside us has its own way with it.
  if (othersListen(kind)) return;
  report(error);
  if (first !== null) return;
  begin('error', { leaves: true, end: () => process.exit(1) });
}

const listeners = Object.fromEntries(Object.keys(SIGNALS).map((name) => [name, () => onSignal(name)]));
const errorListeners = Object.fromEntries(ERRORS.map((kind) => [kind, (error) => onError(kind, error)]));
for (const one of Object.values({ ...listeners, ...errorListeners })) shared.listeners.add(one);
let listening = false;
let notYet = null;

/** Signals are listened to while a command runs. Between two of them the program just ends, as any other. */
function listen() {
  clearTimeout(notYet);
  if (listening) return;
  listening = true;
  for (const name of Object.keys(SIGNALS)) process.on(name, listeners[name]);
}

function listenNoMore({ at } = {}) {
  clearTimeout(notYet);
  const stop = () => {
    if (running.size > 0 || first !== null || !listening) return;
    listening = false;
    for (const name of Object.keys(SIGNALS)) process.off(name, listeners[name]);
  };
  if (at === 'once') return stop();
  // A moment later: at Ctrl+C the command may have ended before we hear it, and left something behind.
  notYet = setTimeout(stop, 150);
  notYet.unref?.();
  return undefined;
}

/** Something to undo when the program ends in the middle of a run. Returns how to take it back. */
export function atEnd(clean) {
  cleanups.add(clean);
  return () => cleanups.delete(clean);
}

/** Follows a child process until it ends. `ours`: a command of a run, which asks `mayGoOn` when it has ended. */
export function follow(child, grace, { ours = false } = {}) {
  if (!child.pid) return; // It did not start, and says so itself
  child[OURS] = ours;
  lastGrace = grace;
  running.set(child, grace);
  listen();
  child.once('exit', (code, signal) => {
    running.delete(child);
    if (signal in SIGNALS || Object.values(SIGNALS).includes(code)) struck = Date.now();
    if (running.size === 0) listenNoMore();
  });
}

/** Ends these children and everything below them. The rest of the program goes on. */
export async function endChildren(children, grace) {
  for (const child of children) child.removeAllListeners();
  const ended = endTrees(children.map((child) => child.pid), { grace, speakers, hurry });
  // Told to end meanwhile, the program waits for these as well: their shells may be gone, and only this end
  // knows what was below them.
  const kept = ended.catch(() => {});
  shared.ending.add(kept);
  await ended.finally(() => shared.ending.delete(kept));
  for (const child of children) running.delete(child);
  if (running.size === 0) listenNoMore();
}

/** While a manager lives, an error that nothing catches is said, the commands end, and the program with 1. */
export function guard(manager) {
  if (managers.size === 0) for (const kind of ERRORS) process.on(kind, errorListeners[kind]);
  managers.add(manager);
}

export function guardNoMore(manager) {
  if (!managers.delete(manager) || managers.size > 0) return;
  for (const kind of ERRORS) process.off(kind, errorListeners[kind]);
}

/** One run: the processes of a manager, which other runs may share, and when it began. */
export class Run {
  #manager;
  #began = ends;

  constructor(manager) {
    this.#manager = manager;
  }

  track(child) {
    this.#manager.track(child, { ours: true });
  }

  terminateAll() {
    return this.#manager.terminateAll();
  }

  /** Was it told to end? */
  get isOver() {
    return this.#began < ends;
  }

  /**
   * Asked before each step, and when a command has ended (`how`). Resolves when the run may go on. When it was told
   * to end: never, if the program ends as well, and with an error, if the program stays.
   */
  async mayGoOn(how) {
    // A command that ended by the signal of a Ctrl+C is often heard before the Ctrl+C itself.
    const bySignal = how && (how.signal in SIGNALS || Object.values(SIGNALS).includes(how.code));
    if (bySignal && first === null) await new Promise((resolve) => setTimeout(resolve, 50));
    if (first !== null) {
      // Nothing starts any more in a program that is leaving, also not a run that begins only now.
      if (leaving) await new Promise(() => {});
      await over;
    }
    if (this.isOver) throw new ShellError(`The run was ended by ${last}.`, undefined, SIGNALS[last] ?? 1);
  }
}
