#!/usr/bin/env node
'use strict';

// Portable, append-only Markdown handoffs. No project label or supplied key becomes a path.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomBytes} = require('node:crypto');
const root = process.env.CHAT_HANDOFF_DIR ?? path.join(os.homedir(), '.agents', 'chat-handoffs');
const sources = ['claude', 'codex', 'antigravity'];
const keyPattern = /^\d{8}T\d{9}Z-[a-f0-9]{12}$/;
const maxBody = 16 * 1024;
const usage = 'node notes.cjs save --project 名称 --from codex|claude|antigravity [--id 会话ID] [--file 路径]\n' +
  'node notes.cjs list [--project 名称] [--limit 10]\nnode notes.cjs open --project 名称 [--key 交接编号]';

function check(test, message) {
  if (!test) throw new Error(message);
}

function checkSecrets(text) {
  const secret = /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk-(?:proj-|ant-)?[\w-]{16,}|gh[pousr]_[\w-]{20,}|github_pat_\w{20,}|AIza[\w-]{30,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{10,}|Bearer\s+[\w.+/=-]{8,})|https?:\/\/[^\s/]+:[^\s/@]+@/i;
  const assignment = /(?:\b(?:password|passwd|api[-_ ]?key|(?:access|refresh)[-_ ]?token|client[-_ ]?secret|token|secret)\b|密码|密钥|令牌)["']?\s*[:=：]\s*["']?[^\s"'<>[【*]{4,}/i;
  check(!secret.test(text) && !assignment.test(text), '疑似包含凭据，请删除敏感值后再交接。');
}

function readSummary(file) {
  check(file || !process.stdin.isTTY, '请通过 UTF-8 标准输入或 --file 提供交接摘要。');
  if (file) check(!/\.jsonl?$/i.test(file) && fs.lstatSync(file).isFile(), '请指定普通的 Markdown 摘要文件。');
  const fd = file ? fs.openSync(file, 'r') : 0;
  const data = Buffer.alloc(maxBody + 1);
  let n = 0, chunk;
  try {
    while (n < data.length && (chunk = fs.readSync(fd, data, n, data.length - n, null))) n += chunk;
  } finally {
    if (file) fs.closeSync(fd);
  }
  check(n <= maxBody, '摘要超过 16 KiB，请先精简。');
  const body = new TextDecoder('utf-8', {fatal: true}).decode(data.subarray(0, n)).trim();
  check(body && !body.includes('\0'), '请提供非空的 UTF-8 Markdown 摘要。');
  check(!/^\s*\{[^\n]*"(?:type|role)"\s*:[^\n]*\}\s*$/m.test(body), '请写交接摘要，勿粘贴原始对话日志。');
  checkSecrets(body);
  return body;
}

function save({project, from, id, file}) {
  check(sources.includes(from), usage);
  check(!id || /^[a-z0-9][a-z0-9._:-]{0,95}$/i.test(id), '会话 ID 格式不符。');
  checkSecrets(id || '');
  const body = readSummary(file);
  const created = new Date().toISOString();
  const key = created.replace(/[-:.]/g, '') + '-' + randomBytes(6).toString('hex');
  const note = path.join(root, key + '.md');
  const meta = {project, from, created, id: id || ''};
  const header = Object.entries(meta).map(([k, v]) => k + ': ' + JSON.stringify(v)).join('\n');
  fs.mkdirSync(root, {recursive: true, mode: 0o700});
  fs.writeFileSync(note, '---\n' + header + '\n---\n\n' + body + '\n', {flag: 'wx', mode: 0o600});
  console.log(JSON.stringify({key, ...meta, file: note}));
}

function load({project, key, limit = '10'}, open) {
  check(!key || keyPattern.test(key), '交接编号格式不符。');
  check(/^(?:[1-9]\d?|100)$/.test(limit), '条数应为 1 到 100 的整数。');
  const entries = fs.existsSync(root) ? fs.readdirSync(root, {withFileTypes: true}) : [];
  const names = entries.filter(e => e.isFile() && e.name.endsWith('.md') && keyPattern.test(e.name.slice(0, -3)))
    .map(e => e.name).sort().reverse();
  const rows = [];
  for (const name of names) {
    const noteKey = name.slice(0, -3);
    if (key && noteKey !== key) continue;
    const file = path.join(root, name);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(1024);
    try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    const match = /^---\nproject: (.+)\nfrom: (.+)\ncreated: (.+)\nid: (.+)\n---\n/.exec(buf.toString('utf8').replace(/\r\n/g, '\n'));
    if (!match) continue;
    let fields;
    try { fields = match.slice(1).map(value => JSON.parse(value)); } catch { continue; }
    const [label, from, created, id] = fields;
    if (!fields.every(v => typeof v === 'string') || !sources.includes(from) || (project && label !== project)) continue;
    if (open) {
      check(fs.statSync(file).size <= maxBody + 1024, '交接文件大小异常。');
      const text = fs.readFileSync(file, 'utf8');
      checkSecrets(text);
      process.stdout.write(text);
      return;
    }
    rows.push({key: noteKey, project: label, from, created, id});
    if (rows.length >= Number(limit)) break;
  }
  check(!open, '没有找到匹配此项目的交接记录。');
  console.log(JSON.stringify(rows));
}

function main([action, ...args]) {
  const allowed = {save: ['project', 'from', 'id', 'file'], list: ['project', 'limit'], open: ['project', 'key']};
  check(Object.hasOwn(allowed, action), usage);
  const opts = Object.create(null);
  for (let i = 0; i < args.length; i += 2) {
    const k = args[i].slice(2), v = args[i + 1];
    check(args[i].startsWith('--') && allowed[action].includes(k) && !(k in opts) && v && !v.startsWith('--'), usage);
    opts[k] = v;
  }
  check(path.isAbsolute(root) && !/^[\\/]{2}/.test(root), 'CHAT_HANDOFF_DIR 需为本机绝对路径。');
  if (fs.existsSync(root)) check(fs.lstatSync(root).isDirectory(), '交接目录不可为链接或文件。');
  if (action !== 'list' || opts.project !== undefined) {
    opts.project = (opts.project || '').normalize('NFC').trim();
    check(/^[^\x00-\x1f\x7f/\\\u2028\u2029]{1,100}$/u.test(opts.project) && !/^\.{1,2}$/.test(opts.project), '请指定 1 至 100 字符的项目名，勿使用路径。');
    checkSecrets(opts.project);
  }
  if (action === 'save') save(opts);
  else load(opts, action === 'open');
}

try { main(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
