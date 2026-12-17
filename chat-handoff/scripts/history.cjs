#!/usr/bin/env node
// Read the local JSONL transcripts without persisting an index or invoking a model.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createInterface } = require('node:readline');
const { createZstdDecompress } = require('node:zlib');
const { parseArgs } = require('node:util');
const { join } = path;
const home = os.homedir();
const {values:o, positionals:[op,...rest]} = parseArgs({
  allowPositionals:true, options: Object.fromEntries([
    ...['source','limit','id','keyword','start','after','before','max-chars'].map(k=>[k,{type:'string'}]),
    ...['include-auto','metadata-only','tail'].map(k=>[k,{type:'boolean'}])
  ])
});
function requireThat(ok, message) { if(!ok) throw Error(message); }
function number(key, fallback, max) {
  const n = Number(o[key] ?? fallback);
  requireThat(Number.isSafeInteger(n) && n>0 && n<=max, '--'+key+' must be 1..'+max);
  return n;
}
const sources = ['claude','codex','antigravity'];
const source = o.source;
const idPattern = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const uuid = new RegExp('^'+idPattern+'$','i');
const rollout = new RegExp('^rollout-.*?('+idPattern+')\\.jsonl(?:\\.zst)?$','i');
function stamp(t) {
  const d=new Date(t);
  const z=-d.getTimezoneOffset();
  const two=n=>('0'+n).slice(-2);
  return new Date(t+z*60000).toISOString().slice(0,19)+(z>=0?'+':'-')+two(Math.floor(Math.abs(z)/60))+':'+two(Math.abs(z)%60);
}
function day(s) {
  if(!s) return;
  requireThat(/^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) &&
    new Date(s).toISOString().slice(0,10)===s,'Expected YYYY-MM-DD');
  return s;
}
const stat = {files:0,unreadable:0,badLines:0};
const roots=[];
function entries(dir) {
  try {return fs.readdirSync(dir,{withFileTypes:true});}
  catch(e) {if(e.code!=='ENOENT') ++stat.unreadable; return [];}
}
function discover() {
  const files=[];
  const want=k=>source===k || source==='all';
  function addRoot(label,dir) {
    const root={label,exists:fs.existsSync(dir),files:0};
    roots.push(root);
    return (file,id,tool)=>{
      if(o.id && !id.toLowerCase().startsWith(o.id.toLowerCase())) return;
      files.push({file, id, source:tool, origin:label}); ++root.files;
    };
  }
  if(want('claude')) {
    const dir=join(process.env.CLAUDE_CONFIG_DIR||join(home,'.claude'),'projects');
    const add=addRoot('claude',dir);
    for(const sub of entries(dir)) if(sub.isDirectory()) {
      const project=join(dir,sub.name);
      for(const f of entries(project)) {
        if(f.isFile() && f.name.endsWith('.jsonl') && uuid.test(f.name.slice(0,-6)))
          add(join(project,f.name), f.name.slice(0,-6), 'claude');
      }
    }
  }
  if(want('codex')) {
    const dir=join(process.env.CODEX_HOME||join(home,'.codex'),'sessions');
    const add=addRoot('codex',dir);
    const ids=new Map();
    function visit(base,level) {
      for(const f of entries(base)) {
        if(f.isDirectory() && level<3 && /^\d{2,4}$/.test(f.name)) visit(join(base,f.name),level+1);
        if(!f.isFile()) continue;
        const m=rollout.exec(f.name);
        if(!m || (o.id && !m[1].toLowerCase().startsWith(o.id.toLowerCase())))continue;
        const id=m[1].toLowerCase(), file=join(base,f.name);
        const record=ids.get(id)||{};
        if(/\.zst$/i.test(file))record.compressed=file;
        else record.plain=file;
        ids.set(id,record);
      }
    }
    visit(dir,0);
    stat.compressed=0;
    for(const [id,f] of ids) {
      if(!f.plain) ++stat.compressed;
      add(f.plain||f.compressed,id,'codex');
    }
    if(stat.compressed && !createZstdDecompress)
      stat.warning='读取 Codex .jsonl.zst 历史需要支持 Zstandard 的 Node.js，例如 Node.js 24。';
  }
  if(want('antigravity')) {
    for(const product of ['antigravity','antigravity-cli','antigravity-ide']) {
      const dir=join(home,'.gemini',product,'brain');
      const add=addRoot(product,dir);
      for(const sub of entries(dir)) if(sub.isDirectory() && uuid.test(sub.name)) {
        const logdir=join(dir,sub.name,'.system_generated','logs');
        const file=join(logdir,'transcript.jsonl');
        if(entries(logdir).some(f=>f.name==='transcript.jsonl' && f.isFile())) add(file,sub.name,'antigravity');
      }
    }
  }
  stat.files=files.length;
  return files;
}
function mask(s) {
  return s.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,'[redacted key]')
    .replace(/\b(?:https?|ftp):\/\/[^\s<>]+/gi,'[URL]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,'[email]')
    .replace(/\b(?:sk-[\w-]{12,}|gh[pousr]_[\w-]{10,}|github_pat_\S+|AIza[\w-]{15,}|AKIA[A-Z0-9]{16}|(?:Bearer|Basic)\s+\S{8,})/gi,'[redacted]')
    .replace(/((?:pass(?:word|wd)|api[-_ ]?key|(?:access[-_ ]?|refresh[-_ ]?)?token|authorization|secret|密码|密钥|令牌)["']?\s*[=:：]\s*["']?)[^\s"',}]+/gi,'$1[redacted]')
    .replace(/[A-Za-z0-9_+./=-]{96,}/g,'[long data]');
}
function preview(s,n) {return mask(s||'').replace(/\s+/g,' ').slice(0,n);}
function content(blocks) {
  if(typeof blocks==='string') return blocks;
  if(!Array.isArray(blocks)) return '';
  return blocks.filter(b=>['text','input_text','output_text'].includes(b?.type) && typeof b.text==='string')
    .map(b=>b.text).join('\n');
}
function parseRecord(s,r) {
  const p=r.payload||{};
  const t=r.type;
  let role, text, time=r.timestamp;
  if(s.source==='claude') {
    if(t==='custom-title' || t==='ai-title') {s.title=r.customTitle||r.aiTitle||s.title;return;}
    if(!['user','assistant'].includes(t) || r.isSidechain || r.isMeta || r.isCompactSummary) return;
    if(typeof r.cwd==='string')s.dirs.add(r.cwd);
    role=t;
    text=content(r.message?.content);
    if(role==='user' && /^\s*<(?:scheduled-task|scheduled_task)(?:\s|>)/i.test(text)) {
      s.auto=true;
      text='[scheduled task] '+(text.match(/\bname="([^"]+)"/)?.[1]||'');
    }
  } else if(s.source==='codex') {
    if(t==='session_meta') {
      if(p.parent_thread_id || p.source?.subagent || p.thread_source?.subagent) s.skip=true;
      if(typeof p.cwd==='string')s.dirs.add(p.cwd);
      return;
    }
    if(t==='response_item' && p.type==='message' && ['user','assistant'].includes(p.role)) {
      if(p.role==='assistant' && p.phase && p.phase!=='final_answer') return;
      role=p.role;
      text=content(p.content);
    } else if(t==='event_msg' && ['user_message','agent_message'].includes(p.type)) {
      if(p.phase && p.phase!=='final_answer')return;
      role=p.type==='user_message'?'user':'assistant';
      text=content(p.message);
      if(text) s.events.push({role,text,ts:Date.parse(time)});
      return;
    } else return;
  } else {
    time=r.created_at;
    if(t==='USER_INPUT' && (!r.source || r.source==='USER_EXPLICIT')) {
      role='user';
      const raw=content(r.content);
      text=(raw.match(/<USER_REQUEST>([\s\S]*?)(?:<\/USER_REQUEST>|<ADDITIONAL_METADATA>|$)/)?.[1]??raw.split('<ADDITIONAL_METADATA>')[0]);
    } else if(t==='PLANNER_RESPONSE' && (!r.source || r.source==='MODEL')) {
      role='assistant'; text=content(r.content);
    } else return;
    if(text && r.truncated_fields?.includes('content')) s.clipped=true;
  }
  return {role,text,ts:Date.parse(time)};
}
function filter(m) {
  if(!Number.isFinite(m.ts))return false;
  m.text=m.text.trim();
  if(m.role==='user') {
    m.text=m.text.replace(/<(?:system-reminder|ide_opened_file|ide_selection)>[\s\S]*?<\/(?:system-reminder|ide_opened_file|ide_selection)>/gi,'').trim();
    if(/^(?:<(?:local-command|command-name|command-message|task-notification|teammate-message|environment_context|permissions instructions|subagent_notification|turn_aborted|user_shell_command|app-context|skills_instructions|INSTRUCTIONS|collaboration_mode|codex_apps_client_time_context)\b|# AGENTS\.md instructions for |This session is being continued from|\[Request interrupted)/i.test(m.text)) return false;
  }
  return !!m.text;
}
async function load(f) {
  const s={...f,title:'',auto:false,clipped:false,skip:false,events:[],dirs:new Set()};
  if(s.source==='claude')s.dirs.add(path.basename(path.dirname(f.file)));
  const packed=/\.zst$/i.test(f.file);
  if(packed && !createZstdDecompress) {++stat.unreadable;return;}
  const raw=fs.createReadStream(f.file,{highWaterMark:256*1024});
  const input=packed?createZstdDecompress({chunkSize:256*1024}):raw;
  if(packed) {
    raw.on('error',error=>input.destroy(error));
    raw.pipe(input);
  }
  const lines=createInterface({input:input.setEncoding('utf8'),crlfDelay:Infinity});
  let rows=[];
  try {
    for await(const line of lines) {
      if(!line.trim())continue;
      let r;
      try {r=JSON.parse(line);} catch {++stat.badLines;continue;}
      if(!r || typeof r!=='object')continue;
      const row=parseRecord(s,r);
      if(s.skip)break;
      if(row)rows.push(row);
    }
  } finally {lines.close(); input.destroy(); raw.destroy();}
  if(s.skip) return;
  if(s.source==='codex') {
    for(const role of ['user','assistant']) {
      if(!rows.some(m=>m.role===role && filter(m))) rows.push(...s.events.filter(m=>m.role===role));
    }
  }
  rows=rows.filter(filter).sort((a,b)=>a.ts-b.ts);
  const requests=rows.filter(m=>m.role==='user');
  if(!requests.length) return;
  if(/^(?:#?\s*Automation:|<automation\b|<scheduled-task\b)/i.test(requests[0].text)) s.auto=true;
  if(op==='list' && s.auto && !o['include-auto']) return;
  const latest=rows.at(-1);
  const date=stamp(latest.ts).slice(0,10);
  if((o.after && date<o.after)||(o.before && date>o.before))return;
  const match=o.keyword && o.keyword.toLocaleLowerCase();
  const hit=match && rows.find(m=>m.text.toLocaleLowerCase().includes(match));
  const dirHit=match && [...s.dirs].some(d=>d.toLocaleLowerCase().includes(match));
  if(match && !hit && !dirHit && !s.title.toLocaleLowerCase().includes(match)) return;
  const summary={source:s.source,origin:s.origin,id:s.id,last:stamp(latest.ts),userTurns:requests.length,
    messages:rows.length,automated:s.auto,sourceTruncated:s.clipped};
  if(!o['metadata-only'] && op==='list') {
    summary.title=preview(s.title,100);
    if(dirHit) summary.matchedDirectory=true;
    summary.first=preview(requests[0].text,180);
    if(requests.length>1) summary.lastRequest=preview(requests.at(-1).text,160);
    if(latest.role==='assistant')summary.lastReply=preview(latest.text,200);
    if(hit) {
      const safe=mask(hit.text);
      const pos=Math.max(0,safe.toLocaleLowerCase().indexOf(match)-50);
      summary.match=preview(safe.slice(pos),170);
    }
  }
  return {summary,ts:latest.ts,rows:op==='show'?rows:undefined};
}
async function main() {
  requireThat(['list','show','check'].includes(op)&&!rest.length,'Use check, list or show --source claude|codex|antigravity|all');
  requireThat(sources.includes(source)||source==='all','Specify --source claude|codex|antigravity|all');
  const limit=number('limit',op==='show'?20:10,200);
  const start=number('start',1,1e8);
  const chars=number('max-chars',3000,1000000);
  requireThat(!o.id || /^[0-9a-f]{8}[-0-9a-f]{0,28}$/i.test(o.id),'Use at least the first 8 hex digits of a session ID');
  requireThat(op!=='show' || (o.id && source!=='all'),'show needs one source and --id');
  requireThat(op!=='show' || !(o.keyword || o.after || o.before || o['metadata-only'] || (o.tail&&o.start)),'Use filters with list. Use either --tail or --start with show.');
  day(o.after);day(o.before);
  const files=discover();
  if(op==='check')return {roots,stat};
  if(op==='show') requireThat(files.length===1,files.length?'Ambiguous ID. Use a longer ID or check the source.':'No matching transcript');
  const sessions=[];
  for(const f of files) {
    try {
      const entry=await load(f);
      if(entry)sessions.push(entry);
    } catch(e) {if(!e.code && !/\.zst$/i.test(f.file))throw e; ++stat.unreadable;}
  }
  sessions.sort((a,b)=>b.ts-a.ts||a.summary.id.localeCompare(b.summary.id));
  if(op==='list')return {stat,matched:sessions.length,sessions:sessions.slice(0,limit).map(s=>s.summary)};
  requireThat(sessions.length,stat.warning||'No readable main conversation with a user message. Check permissions and log format.');
  const {summary,rows}=sessions[0];
  const offset=o.tail?Math.max(0,rows.length-limit):start-1;
  const page=rows.slice(offset,offset+limit).map((m,i)=>{
    const body=mask(m.text);
    return {n:i+offset+1,time:stamp(m.ts),role:m.role,text:body.slice(0,chars),cut:body.length>chars};
  });
  return {stat,session:summary,from:offset+1,next:offset+limit<rows.length?offset+limit+1:null,page};
}
main().then(data=>console.log(JSON.stringify(data,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
