'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { zstdCompressSync } = require('node:zlib');

test('find all three sources and exchange handoff notes', t => {
  const temp = fs.realpathSync(os.tmpdir());
  const home = fs.mkdtempSync(path.join(temp, 'chat-handoff-test-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(home)), temp);
    assert.ok(path.basename(home).startsWith('chat-handoff-test-'));
    fs.rmSync(home, { recursive: true, force: true });
  });
  const env = {
    ...process.env, USERPROFILE: home, HOME: home,
    CODEX_HOME: path.join(home, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CHAT_HANDOFF_DIR: path.join(home, 'notes')
  };
  const probe = spawnSync(process.execPath, ['-p', "require('node:os').homedir()"], {env, encoding:'utf8'});
  assert.equal(probe.stdout.trim(), home);
  function run(tool, args, input = '') {
    const script = path.resolve(__dirname, '../chat-handoff/scripts', tool + '.cjs');
    const result = spawnSync(process.execPath, [script, ...args], {env, input, encoding:'utf8'});
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  function fixture(relative, row) {
    const filename = path.join(home, relative);
    fs.mkdirSync(path.dirname(filename), {recursive:true});
    const bytes = Buffer.from(JSON.stringify(row) + '\n');
    fs.writeFileSync(filename, relative.endsWith('.zst') ? zstdCompressSync(bytes) : bytes);
  }
  const ids = {claude:randomUUID(), codex:randomUUID(), antigravity:randomUUID()};
  const timestamp = '2025-01-02T12:00:00Z';
  fixture('.claude/projects/demo/' + ids.claude + '.jsonl',
    {timestamp, type:'user', message:{content:'demo claude'}});
  fixture('.codex/sessions/2025/01/02/rollout-2025-01-02T12-00-00-' + ids.codex + '.jsonl.zst',
    {timestamp, type:'event_msg', payload:{type:'user_message', message:'demo codex'}});
  fixture('.gemini/antigravity-cli/brain/' + ids.antigravity + '/.system_generated/logs/transcript.jsonl',
    {created_at:timestamp, type:'USER_INPUT', content:'<USER_REQUEST>demo antigravity</USER_REQUEST>'});
  const results = JSON.parse(run('history', ['list','--source','all','--metadata-only']));
  assert.equal(results.matched, 3);
  assert.equal(results.stat.unreadable, 0);
  assert.ok(results.sessions.every(s => !Object.hasOwn(s,'first')));
  for (const [source, id] of Object.entries(ids)) {
    const page = JSON.parse(run('history', ['show','--source',source,'--id',id]));
    assert.equal(page.page[0].text, 'demo ' + source);
    const meta = JSON.parse(run('notes', ['save','--project','demo','--from',source,'--id',id], '交接 ' + source));
    const note = run('notes', ['open','--project','demo','--key',meta.key]);
    assert.ok(note.includes('交接 ' + source));
  }
  assert.equal(JSON.parse(run('notes', ['list','--project','demo'])).length, 3);
});
