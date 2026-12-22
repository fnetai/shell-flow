import treeKill from 'tree-kill';
import { carriers, isDeaf, readTable } from './process-table.js';

/** How long everything has, from the event on, before it is killed. */
export const GRACE = 5000;
const LOOK = 100;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function signal(pid, name) {
  try {
    process.kill(pid, name);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// Who was told, by number and start, over all ends of this program: nobody is told twice by us.
const told = new Set();

/** Processes by number and start, so that a number used again is another process. */
class Tree {
  #members = new Map();
  #above = new Map(); // who was the parent when it was first seen: the system forgets that when the parent ends

  add(pid, table) {
    if (pid <= 1 || pid === process.pid || !table.has(pid)) return;
    this.#members.set(pid, table.get(pid).started);
    if (!this.#above.has(pid)) this.#above.set(pid, table.get(pid).parent);
  }

  /** Is it one of `pids`, or was it started below one of them? */
  isBelow(pid, pids) {
    for (let at = pid; at !== undefined; at = this.#above.get(at)) if (pids.has(at)) return true;
    return false;
  }

  /** Drops who has ended, and takes in what the others have started. */
  update(table) {
    for (const [pid, started] of this.#members) if (table.get(pid)?.started !== started) this.#members.delete(pid);
    const children = new Map();
    for (const [pid, { parent }] of table) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(pid);
    }
    const next = [...this.#members.keys()];
    while (next.length > 0) {
      for (const child of children.get(next.pop()) ?? []) {
        if (child === process.pid || this.#members.has(child)) continue;
        this.add(child, table);
        next.push(child);
      }
    }
  }

  has(pid) {
    return this.#members.has(pid);
  }

  get pids() {
    return [...this.#members.keys()];
  }
}

/**
 * What a command of ours left behind when its shell ended: processes of our own group that have lost their
 * parent, started after us, and carry the mark that this program gives to everything it starts. The mark is
 * what counts: in a script the group holds programs of others as well, and they lose their parent, too. Who
 * does not show it (macOS: the system's own programs) is left alone.
 *
 * An orphan belongs to process 1, or on a Linux desktop to the session
 * manager, which lives in another session. What the shell of the terminal starts beside us is not an orphan.
 */
async function orphansOfOurs(table, mark, known) {
  const self = table.get(process.pid);
  if (!self) return [];
  const unknown = [...table].filter(([pid, one]) => {
    if (known.has(`${pid} ${one.started}`) || pid === process.pid || one.group !== self.group) return false;
    if (one.at < self.at || (one.at === self.at && pid < process.pid)) return false;
    const { session } = table.get(one.parent) ?? {};
    return one.parent === 1 || Boolean(session && self.session && session !== self.session);
  }).map(([pid]) => pid);
  const ours = await carriers(unknown, mark);
  if (ours === null) return [];
  for (const pid of unknown) known.add(`${pid} ${table.get(pid).started}`);
  return ours;
}

/**
 * Ends the processes in `roots` and everything below them, and resolves when all of it has ended.
 *
 * | when | what |
 * | --- | --- |
 * | at once | the roots get SIGTERM; after Ctrl+C (`heard`) only who has not heard the terminal: another group than ours, or it ignores SIGINT |
 * | when the parent of one is gone | that one: a shell ends by SIGTERM and passes nothing on |
 * | after half of `grace` | everybody of the tree who was not told, but for those below a process that ends its own tree |
 * | after `grace` | SIGKILL to all that is left |
 *
 * What a program starts while it is ending is followed and not told: it is most likely cleaning up.
 *
 * - `heard`: the signal that everybody has heard already, or false.
 * - `mark`: the program was told to end: take in what a command left behind, too (see `orphansOfOurs`).
 * - `endedItself`: did this root end by itself, and not by a signal?
 * - `speakers`: gives the processes that said that they end their own tree.
 * - `hurry`: an object whose `now` becomes true when the grace is over at once.
 */
export async function endTrees(roots, { grace = GRACE, heard = false, mark = null, endedItself = () => false, speakers = () => [], hurry = {} } = {}) {
  const began = Date.now();
  const tree = new Tree();
  const over = () => hurry.now === true || Date.now() - began >= grace;
  const known = new Set();
  const leftBehind = async () => { if (mark) for (const pid of await orphansOfOurs(table, mark, known)) tree.add(pid, table); };
  let table;
  const tell = (pid) => {
    const who = `${pid} ${table?.get(pid)?.started}`;
    if (!told.has(who)) signal(pid, 'SIGTERM');
    told.add(who);
  };

  // A signal that went to the whole group is ending our commands in this moment: see that it did.
  if (mark && !heard && process.platform === 'linux') await sleep(20);
  // The tree is read before anybody is told, while the parents that lead to it are there; but a machine that is
  // slow to answer does not keep them waiting.
  const reading = readTable();
  table = await Promise.race([reading, sleep(300)]);
  const quick = table !== undefined;
  if (!quick) {
    if (!heard) roots.forEach((pid) => signal(pid, 'SIGTERM'));
    table = await reading;
    if (table && !heard) for (const pid of roots) told.add(`${pid} ${table.get(pid)?.started}`);
  }
  if (table === null) return endWithoutTable(roots, { over, heard });

  for (const pid of roots) tree.add(pid, table);
  await leftBehind();
  tree.update(table);
  const original = new Set(tree.pids);
  // One of ours is gone, and we have told nobody: the signal went to the whole group (`timeout`, a service
  // manager), and so everybody has heard it.
  if (!heard && quick && mark !== null && roots.some((pid) => !tree.has(pid) && !endedItself(pid))) heard = 'SIGTERM';
  const ours = table.get(process.pid)?.group;
  for (const pid of roots) if (tree.has(pid) && !(heard && table.get(pid).group === ours)) tell(pid);
  if (heard === 'SIGINT') for (const pid of tree.pids) if (isDeaf(pid)) tell(pid);

  let everybody = false;
  while (tree.pids.length > 0) {
    if (over()) {
      tree.pids.forEach((pid) => signal(pid, 'SIGKILL'));
      // One more look: what was started between the last list and the kill.
      await sleep(20);
      const last = await readTable();
      if (last) {
        tree.update(last);
        tree.pids.forEach((pid) => signal(pid, 'SIGKILL'));
      }
      return undefined;
    }
    everybody ||= Date.now() - began >= grace / 2;
    if (!heard || everybody) {
      const own = new Set(speakers());
      for (const pid of tree.pids) {
        const parentGone = !tree.has(table.get(pid).parent) && !roots.includes(pid);
        // Linux says who heard the Ctrl+C: it does not need to be told again.
        const knows = heard === 'SIGINT' && isDeaf(pid) === false;
        if ((parentGone || (everybody && original.has(pid))) && !knows && !tree.isBelow(pid, own)) tell(pid);
      }
    }
    await sleep(LOOK);
    const next = await readTable();
    if (next === null) continue; // Not known is not ended
    table = next;
    await leftBehind();
    tree.update(table);
  }
  return undefined;
}

/** Windows, and a machine without `ps`: the roots are all that can be followed. */
async function endWithoutTable(roots, { over, heard }) {
  const all = (name) => Promise.all(roots.map((pid) => new Promise((resolve) => {
    // Without `ps` tree-kill never answers on Linux, and it tells nobody.
    if (process.platform !== 'win32') signal(pid, name);
    treeKill(pid, name, () => resolve());
    setTimeout(resolve, 1000).unref?.();
  })));
  if (!heard || process.platform === 'win32') await all('SIGTERM');
  while (roots.some((pid) => signal(pid, 0))) {
    if (over()) {
      await all('SIGKILL');
      return;
    }
    await sleep(LOOK);
  }
}
