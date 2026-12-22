import fs from 'node:fs';
import { execFile } from 'node:child_process';

/**
 * The machine's processes, as a Map of pid to
 * - `parent`, `group`, and `session` (Linux only, else null)
 * - `started`: tells a process from a later one that was given the same number
 * - `at`: the same as a number, to say which of two started first
 *
 * Those that have ended and only wait to be asked for (zombies) are not in it. It is null when the machine
 * does not say: Windows, or no usable `ps`.
 */
export function readTable() {
  if (process.platform === 'win32') return Promise.resolve(null);
  if (process.platform === 'linux') {
    const table = fromProc();
    if (table) return Promise.resolve(table);
  }
  return fromPs();
}

/** Which of these processes were started with `mark` in their environment? Who hides it is not among them; null: not known. */
export async function carriers(pids, mark) {
  if (pids.length === 0) return [];
  if (process.platform === 'linux') {
    return pids.filter((pid) => {
      try {
        return fs.readFileSync(`/proc/${pid}/environ`, 'latin1').includes(mark);
      } catch {
        return false;
      }
    });
  }
  // macOS does not show the environment of its own programs (/bin/sh, /bin/sleep).
  const said = await ps(['eww', '-o', 'pid=,command=', '-p', pids.join(',')]);
  return said === null ? null : said.split('\n').filter((line) => line.includes(mark)).map((line) => Number.parseInt(line, 10));
}

/** Does it ignore SIGINT? Null where the machine does not say. */
export function isDeaf(pid) {
  try {
    const ignored = /^SigIgn:\s*([0-9a-f]+)$/m.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
    return ignored ? (Number.parseInt(ignored[1].at(-1), 16) & 2) !== 0 : null;
  } catch {
    return null;
  }
}

function ps(args) {
  const options = { env: { ...process.env, LC_ALL: 'C' }, timeout: 1000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 };
  return new Promise((resolve) => execFile('ps', args, options, (error, stdout) => resolve(error ? null : stdout)));
}

// Linux: read directly. Small images have no `ps`.
function fromProc() {
  let names;
  try {
    names = fs.readdirSync('/proc');
  } catch {
    return null;
  }
  const table = new Map();
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    let stat;
    try {
      stat = fs.readFileSync(`/proc/${name}/stat`, 'utf8');
    } catch {
      continue; // It has ended meanwhile
    }
    // The name of the program stands in brackets and may hold spaces and brackets itself.
    const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const [state, parent, group, session] = rest;
    if (rest.length < 20 || state === 'Z' || state === 'X') continue;
    table.set(Number(name), { parent: Number(parent), group: Number(group), session: Number(session) || null, started: rest[19], at: Number(rest[19]) });
  }
  return table.size > 0 ? table : null;
}

async function fromPs() {
  const said = await ps(['-A', '-o', 'pid=,ppid=,pgid=,stat=,lstart=']);
  const table = new Map();
  for (const line of (said ?? '').split('\n')) {
    const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (!found || found[4].startsWith('Z')) continue;
    table.set(Number(found[1]), { parent: Number(found[2]), group: Number(found[3]), session: null, started: found[5], at: Date.parse(found[5]) });
  }
  return table.size > 0 ? table : null;
}
