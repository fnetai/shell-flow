import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import shellFlow from '../.workspace/bun/dist/default/esm/index.js';

// A run that fails sets the exit code of the program it lives in, here the test program.
after(() => {
  process.exitCode = 0;
});

const TOKEN = '{{k}}';
const DOLLAR_TOKEN = '{{$.secret}}';
// Shell-safe emitters so processTemplates on the flow-written command line does not expand TOKEN itself.
const EMIT_TOKEN_CMD = `node -e "process.stdout.write('{'+'{k}}')"`;
const EMIT_TRIM_TOKEN_CMD = `node -e "process.stdout.write(' {'+'{k}} ')"`;
const EMIT_DOLLAR_CMD = `node -e "process.stdout.write('{'+'{$.secret}}')"`;
const EMIT_JSON_CMD = `node -e "process.stdout.write(JSON.stringify({msg:'{'+'{k}}'}))"`;

test('built-in operations do not fill templates twice (by name and in pipe::)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-no-dt-'));
  const notesPath = path.join(dir, 'notes.txt');
  const jsonPath = path.join(dir, 'data.json');
  const outPath = path.join(dir, 'out.txt');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(TOKEN);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;

  try {
    await fs.writeFile(notesPath, TOKEN, 'utf8');
    await fs.writeFile(jsonPath, JSON.stringify({ msg: TOKEN }), 'utf8');

    const res = await shellFlow({
      context: { k: 'LEAKED', secret: 'LEAKED' },
      env: { SF_DT_ENV: TOKEN },
      commands: [
        // Read raw outside data holding {{k}} and {{$.secret}}
        { 'file::read::q': notesPath },
        { 'file::read::jraw': jsonPath },
        { 'http::get::h': url },
        { 'env::get::ev': 'SF_DT_ENV' },

        // Flow-written templates still resolve once
        { 'json::parse::obj': '{"a":1}' },
        { 'txt::split::arr': { input: 'x,y', delimiter: ',' } },
        { 'txt::trim::flow_tpl': '  {{k}}  ' },
        { 'json::stringify::obj_str': '{{$.obj}}' },
        { 'txt::join::arr_join': { input: '{{$.arr}}', delimiter: '-' } },

        // json::
        { 'json::parse::jp': '{{$.jraw}}' },
        { 'json::stringify::js': '{{$.q}}' },
        { 'json::get::jg': '$.jp.msg' },
        { 'pipe::jp_pipe': [EMIT_JSON_CMD, 'json::parse::tmp_jp'] },
        { 'pipe::js_pipe': [EMIT_DOLLAR_CMD, 'json::stringify::tmp_js'] },

        // txt::
        { 'txt::trim::tt': '{{$.q}}' },
        { 'txt::upper::tu': '{{$.q}}' },
        { 'txt::lower::tl': '{{$.q}}' },
        { 'txt::replace::tr': { input: '{{$.q}}', search: 'k', replace: 'x' } },
        { 'txt::split::ts': { input: '{{$.q}}', delimiter: 'k' } },
        { 'txt::join::tj': { input: ['{{$.q}}', 'z'], delimiter: '-' } },
        { 'pipe::tt_pipe': [EMIT_TRIM_TOKEN_CMD, 'txt::trim::tmp_tt'] },

        // encode:: / decode:: / hash::
        { 'encode::base64::eb': '{{$.q}}' },
        { 'decode::base64::db': '{{$.eb}}' },
        { 'encode::url::eu': '{{$.q}}' },
        { 'decode::url::du': '{{$.eu}}' },
        { 'hash::sha256::hs': '{{$.q}}' },
        { 'hash::md5::hm': '{{$.q}}' },
        { 'pipe::eb_pipe': [EMIT_TOKEN_CMD, 'encode::base64::tmp_eb'] },
        { 'pipe::db_pipe': [`node -e "process.stdout.write('${Buffer.from(TOKEN).toString('base64')}')"`, 'decode::base64::tmp_db'] },
        { 'pipe::hs_pipe': [EMIT_TOKEN_CMD, 'hash::sha256::tmp_hs'] },

        // time::
        { 'time::parse::tp_fail_check': '2025-01-15T00:00:00Z' },
        { 'time::format::tf': { timestamp: '{{$.tp_fail_check}}', format: 'YYYY-{{k}}' } },
        { 'time::format::tf_data': { timestamp: '{{$.tp_fail_check}}', format: '{{$.q}}' } },
        { 'pipe::tp_pipe': [EMIT_TOKEN_CMD, 'time::parse::tmp_tp'] },

        // assert:: (compare outside data holding {{k}} against itself; flow-written TOKEN would expand once to LEAKED)
        { 'assert::equal::ae': ['{{$.q}}', '{{$.ev}}'] },
        { 'assert::contains::ac': ['{{$.h.body}}', '{{$.q}}'] },
        { 'assert::not_equal::ane': ['{{$.q}}', 'LEAKED'] },

        // env::
        { 'env::set::es': ['SF_DT_OUT', '{{$.q}}'] },
        { 'env::get::eg': 'SF_DT_OUT' },
        { 'pipe::env_pipe': [`node -e "process.stdout.write('SF_DT_OUT')"`, 'env::get::tmp_eg'] },

        // file::
        { 'file::write::fw': { path: outPath, content: '{{$.q}}' } },
        { 'file::read::fr': outPath },
        { 'pipe::fr_pipe': [`node -e "process.stdout.write('${notesPath.replace(/\\/g, '\\\\')}')"`, 'file::read::tmp_fr'] },

        // http::
        { 'http::get::hg_from_val': { url, headers: { 'X-Raw': '{{$.q}}' } } },
        { 'pipe::hg_pipe': [`node -e "process.stdout.write('${url}')"`, 'http::get::tmp_hg'] },
      ],
      onError: 'continue',
    });

    assert.equal(res.$.q, TOKEN);
    assert.equal(res.$.h.body, TOKEN);
    assert.equal(res.$.ev, TOKEN);

    // Flow-written templates resolve once
    assert.equal(res.$.flow_tpl, 'LEAKED');
    assert.equal(res.$.obj_str, JSON.stringify({ a: 1 }, null, 2));
    assert.equal(res.$.arr_join, 'x-y');

    // json::
    assert.deepEqual(res.$.jp, { msg: TOKEN });
    assert.equal(res.$.js, JSON.stringify(TOKEN));
    assert.equal(res.$.jg, TOKEN);
    assert.deepEqual(res.$.jp_pipe, { msg: TOKEN });
    assert.equal(res.$.js_pipe, JSON.stringify(DOLLAR_TOKEN));

    // txt::
    assert.equal(res.$.tt, TOKEN);
    assert.equal(res.$.tu, '{{K}}');
    assert.equal(res.$.tl, '{{k}}');
    assert.equal(res.$.tr, '{{x}}');
    assert.deepEqual(res.$.ts, ['{{', '}}']);
    assert.equal(res.$.tj, `${TOKEN}-z`);
    assert.equal(res.$.tt_pipe, TOKEN);

    // encode:: / decode:: / hash::
    assert.equal(res.$.eb, Buffer.from(TOKEN).toString('base64'));
    assert.equal(res.$.db, TOKEN);
    assert.equal(res.$.eu, encodeURIComponent(TOKEN));
    assert.equal(res.$.du, TOKEN);
    assert.equal(res.$.hs, crypto.createHash('sha256').update(TOKEN).digest('hex'));
    assert.equal(res.$.hm, crypto.createHash('md5').update(TOKEN).digest('hex'));
    assert.equal(res.$.eb_pipe, Buffer.from(TOKEN).toString('base64'));
    assert.equal(res.$.db_pipe, TOKEN);
    assert.equal(res.$.hs_pipe, crypto.createHash('sha256').update(TOKEN).digest('hex'));

    // time::
    assert.equal(res.$.tf, '2025-LEAKED');
    assert.equal(res.$.tf_data, TOKEN);
    assert.ok(res.errors?.some((e) => /Invalid date string: \{\{k\}\}/.test(e.message || '')), JSON.stringify(res.errors));

    // assert::
    assert.equal(res.$.ae.passed, true);
    assert.equal(res.$.ac.passed, true);
    assert.equal(res.$.ane.passed, true);

    // env::
    assert.equal(res.$.eg, TOKEN);
    assert.equal(res.$.env_pipe, TOKEN);

    // file::
    assert.equal(res.$.fr, TOKEN);
    assert.equal(res.$.fr_pipe, TOKEN);

    // http::
    assert.equal(res.$.hg_from_val.body, TOKEN);
    assert.equal(res.$.hg_pipe.body, TOKEN);
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('built-in operations do not expand templates inside pipe:: input for assert:: and file::', async () => {
  const res = await shellFlow({
    context: { k: 'LEAKED' },
    commands: [
      { 'pipe::p_eq': [EMIT_TOKEN_CMD, 'assert::truthy::tmp_at'] },
      { 'pipe::p_dec': [`node -e "process.stdout.write('${encodeURIComponent(TOKEN)}')"`, 'decode::url::tmp_du'] },
      { 'pipe::p_enc': [EMIT_TOKEN_CMD, 'encode::url::tmp_eu'] },
      { 'pipe::p_md5': [EMIT_TOKEN_CMD, 'hash::md5::tmp_hm'] },
    ],
  });

  assert.equal(res.$.p_eq.value, TOKEN);
  assert.equal(res.$.p_dec, TOKEN);
  assert.equal(res.$.p_enc, encodeURIComponent(TOKEN));
  assert.equal(res.$.p_md5, crypto.createHash('md5').update(TOKEN).digest('hex'));
});

test('nested blocks, pipe::, echo:, group context, and each:: do not fill templates twice', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-no-dt-nest-'));
  const f = path.join(dir, 't.txt');
  await fs.writeFile(f, TOKEN, 'utf8');
  try {
    const read = { 'file::read::q': f };
    const T = (name) => ({ [`txt::trim::${name}`]: '{{$.q}}' });
    const res = await shellFlow({
      context: { k: 'SECRET', lst: [1], tl: [TOKEN], raw: TOKEN },
      commands: [
        read,
        { 'json::parse::obj': '{"a":1}' },
        { 'txt::split::arr': { input: 'x,y', delimiter: ',' } },
        { steps: [T('s1'), { steps: [T('s2')] }] },
        { parallel: [T('par')] },
        { fork: [T('fk')] },
        'sleep 0.1',
        { 'retry::2': T('rt') },
        { when: { equal: ['1', '1'] }, steps: [T('ws')] },
        { 'each::i::lst': [{ steps: [T('es')] }] },
        { 'each::i::tl': [{ steps: [{ 'txt::trim::ev': '{{i}}' }] }] },
        { context: { z: '{{raw}}' }, steps: [{ 'txt::trim::own': '{{z}}' }] },
        { steps: [{ 'txt::trim::n': 'N' }, { 'txt::trim::inner': '{{$.n}}' }] },
        { steps: [{ 'json::stringify::obj_in_steps': '{{$.obj}}' }, { 'txt::join::arr_in_steps': { input: '{{$.arr}}', delimiter: '-' } }] },
        { 'pipe::pipe_cmd': [EMIT_TOKEN_CMD, 'txt::trim::tmp_pc', `node -e "process.stdout.write('{{$.q}}')"`, 'txt::trim::tmp_pc2'] },
        { steps: [{ 'pipe::pipe_in_steps': [`cat ${JSON.stringify(f)}`, 'txt::trim::tmp_ps'] }] },
        { echo: 'E {{$.q}}' },
      ],
      onError: 'continue',
    });
    assert.equal(res.$.s1, TOKEN);
    assert.equal(res.$.s2, TOKEN);
    assert.equal(res.$.par, TOKEN);
    assert.equal(res.$.fk, TOKEN);
    assert.equal(res.$.rt, TOKEN);
    assert.equal(res.$.ws, TOKEN);
    assert.equal(res.$.es, TOKEN);
    assert.equal(res.$.ev, TOKEN);
    assert.equal(res.$.own, TOKEN);
    assert.equal(res.$.inner, '');
    assert.equal(res.$.obj_in_steps, JSON.stringify({ a: 1 }, null, 2));
    assert.equal(res.$.arr_in_steps, 'x-y');
    assert.equal(res.$.pipe_cmd, TOKEN);
    assert.equal(res.$.pipe_in_steps, TOKEN);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('pipe:: resolves strict {{x!}} before its first step runs (top level and inside steps:)', async () => {
  const savedExitCode = process.exitCode;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-pipe-strict-'));
  const topFile = path.join(dir, 'top.txt');
  const stepFile = path.join(dir, 'step.txt');
  try {
    const rTop = await shellFlow({
      onError: 'stop',
      commands: [
        { 'pipe::p': [`touch ${JSON.stringify(topFile)}`, 'echo {{x!}}'] },
      ],
    });
    assert.equal(rTop.exitCode, 1);
    assert.match(rTop.error?.message || '', /Required template variable not found: x/);
    await assert.rejects(() => fs.access(topFile));

    const rStep = await shellFlow({
      onError: 'stop',
      commands: [
        { steps: [{ 'pipe::p': [`touch ${JSON.stringify(stepFile)}`, 'echo {{x!}}'] }] },
      ],
    });
    assert.equal(rStep.exitCode, 1);
    assert.match(rStep.error?.message || '', /Required template variable not found: x/);
    await assert.rejects(() => fs.access(stepFile));
  } finally {
    process.exitCode = savedExitCode;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
