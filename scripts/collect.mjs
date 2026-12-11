#!/usr/bin/env node
// 디자인 원본 수집기
//   node scripts/collect.mjs                 GitHub에서 가져와요 (DESIGN_SOURCES_TOKEN 사용)
//   node scripts/collect.mjs --local ../     이미 받아 둔 저장소 폴더에서 가져와요
//   node scripts/collect.mjs --force         바뀐 게 없어도 다시 만들어요
//   node scripts/collect.mjs --only laby     한 시스템만
import { readFile, writeFile, mkdir, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTokens } from './lib/parsers.mjs';
import { githubProvider, localProvider, globToRegExp } from './lib/providers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SYSTEMS_DIR = path.join(ROOT, 'systems');
const EXT = 'com.lab241.designmd';

const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

const config = JSON.parse(await readFile(path.join(ROOT, 'sources.json'), 'utf8'));
const provider = opt('--local')
  ? localProvider({ root: path.resolve(opt('--local')) })
  : githubProvider({ token: process.env.DESIGN_SOURCES_TOKEN || process.env.GITHUB_TOKEN });
const only = opt('--only');

const sha7 = s => s.slice(0, 7);
const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 12);
const writeJson = (p, v) => writeFile(p, JSON.stringify(v, null, 2) + '\n');
const readJson = async p => existsSync(p) ? JSON.parse(await readFile(p, 'utf8')) : null;

function commonDir(files) {
  const dirs = files.map(f => f.split('/').slice(0, -1));
  if (!dirs.length) return '';
  let prefix = dirs[0];
  for (const d of dirs) { let i = 0; while (i < prefix.length && prefix[i] === d[i]) i++; prefix = prefix.slice(0, i); }
  return prefix.length ? prefix.join('/') + '/' : '';
}

// 내부 토큰 → W3C 디자인 토큰(DTCG) JSON
function toDtcg(sys, parsed, src) {
  const defaultTheme = parsed.themes[0].id;
  const groupOf = new Map(parsed.tokens.map(t => [t.name, t.group]));
  const asRef = v => {
    const m = /^var\(--([\w-]+)\)$/.exec(String(v));
    return m && groupOf.has(m[1]) ? `{${groupOf.get(m[1])}.${m[1]}}` : v;
  };
  const out = {
    $description: `${sys.name} 디자인 토큰 — 원본 ${sys.repo}/${sys.tokens.path} @ ${sha7(src.sha)}. 직접 고치지 말고 원본 저장소에서 고쳐 주세요.`,
    $extensions: {
      [EXT]: {
        system: sys.id, name: sys.name, repo: sys.repo, path: sys.tokens.path, commit: src.sha,
        themes: parsed.themes, defaultTheme,
      },
    },
  };
  for (const t of parsed.tokens) {
    const g = (out[t.group] ??= {});
    if (parsed.groupNotes?.[t.group] && !g.$description) g.$description = parsed.groupNotes[t.group];
    const ext = {};
    if (t.cssVar) ext.cssVar = t.cssVar;
    const modeVals = Object.fromEntries(Object.entries(t.modes).map(([k, v]) => [k, asRef(v)]));
    if (parsed.themes.length > 1) ext.modes = modeVals;
    if (t.extra) Object.assign(ext, Object.fromEntries(Object.entries(t.extra).filter(([, v]) => v !== undefined && v !== '')));
    const tok = { $value: t.type === 'typography' ? t.value : asRef(t.value), $type: t.type };
    if (t.description) tok.$description = t.description;
    if (Object.keys(ext).length) tok.$extensions = { [EXT]: ext };
    g[t.name] = tok;
  }
  return out;
}

function flatten(dtcg) {
  const map = new Map();
  if (!dtcg) return map;
  for (const [g, block] of Object.entries(dtcg)) {
    if (g.startsWith('$')) continue;
    for (const [n, t] of Object.entries(block)) {
      if (n.startsWith('$')) continue;
      const modes = t.$extensions?.[EXT]?.modes;
      map.set(`${g}.${n}`, JSON.stringify(modes ?? t.$value));
    }
  }
  return map;
}

function diff(oldD, newD) {
  const a = flatten(oldD), b = flatten(newD);
  const changed = [], added = [], removed = [];
  for (const [k, v] of b) { if (!a.has(k)) added.push(k); else if (a.get(k) !== v) changed.push([k, a.get(k), v]); }
  for (const k of a.keys()) if (!b.has(k)) removed.push(k);
  return { changed, added, removed };
}

const show = v => { try { const p = JSON.parse(v); return typeof p === 'string' ? p : Object.entries(p).map(([k, x]) => `${k} ${typeof x === 'string' ? x : JSON.stringify(x)}`).join(' / '); } catch { return v; } };

async function collect(sys) {
  const dir = path.join(SYSTEMS_DIR, sys.id);
  const metaPath = path.join(dir, 'meta.json');
  const oldMeta = await readJson(metaPath);
  const src = await provider.head(sys.repo, sys.branch ?? 'main');
  const specHash = hash(sys);
  if (!flag('--force') && oldMeta?.source?.commit === src.sha && oldMeta?.specHash === specHash) {
    return { sys, skipped: true };
  }

  // 가져올 파일 목록
  const wantFiles = new Set([sys.tokens.path, ...(sys.files ?? [])]);
  const compPatterns = (sys.components ?? []).map(globToRegExp);
  let compFiles = [];
  if (compPatterns.length) {
    const all = await provider.list(sys.repo, src.sha);
    compFiles = all.filter(f => compPatterns.some(re => re.test(f))).sort();
  }
  const allFiles = [...wantFiles, ...compFiles];
  const base = commonDir(allFiles);

  const texts = new Map();
  const missing = [];
  for (const f of allFiles) {
    try { texts.set(f, await provider.read(sys.repo, src.sha, f)); }
    catch (e) { if (f === sys.tokens.path) throw e; missing.push(f); }
  }

  const parsed = parseTokens(texts.get(sys.tokens.path), sys.tokens);
  const dtcg = toDtcg(sys, parsed, src);
  const oldTokens = await readJson(path.join(dir, 'tokens.json'));
  const changes = diff(oldTokens, dtcg);

  // 쓰기: source/ 는 매번 새로 만들어 원본에서 지운 파일도 같이 지워져요
  await rm(path.join(dir, 'source'), { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const files = [];
  for (const [f, text] of texts) {
    const rel = f.slice(base.length);
    const out = path.join(dir, 'source', rel);
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, text);
    files.push({ path: `source/${rel}`, from: f });
  }
  const components = compFiles.filter(f => texts.has(f)).map(f => {
    const parts = f.split('/');
    const file = parts.at(-1);
    const name = /^readme\.md$/i.test(file) ? parts.at(-2) : file.replace(/\.md$/i, '');
    return { name, file: `source/${f.slice(base.length)}` };
  });

  const counts = {};
  for (const t of parsed.tokens) counts[t.group] = (counts[t.group] ?? 0) + 1;
  const keyTok = parsed.tokens.find(t => t.name === sys.keyColor) ?? parsed.tokens.find(t => t.type === 'color');
  const meta = {
    id: sys.id, name: sys.name, group: sys.group ?? sys.name,
    source: {
      repo: sys.repo, branch: sys.branch ?? 'main', commit: src.sha, commitDate: src.date,
      url: `https://github.com/${sys.repo}/tree/${src.sha}/${base}`,
      tokensPath: sys.tokens.path, format: sys.tokens.format,
    },
    specHash,
    themes: parsed.themes,
    keyColor: keyTok ? { name: keyTok.name, value: keyTok.extra?.resolved ?? keyTok.value } : null,
    tokenCounts: counts,
    fonts: parsed.fonts,
    files, components,
    missing,
    notes: sys.notes ?? [],
  };
  await writeJson(path.join(dir, 'tokens.json'), dtcg);
  await writeJson(metaPath, meta);
  return { sys, src, changes, meta, first: !oldTokens };
}

await mkdir(SYSTEMS_DIR, { recursive: true });
const results = [];
const failures = [];
for (const sys of config.systems) {
  if (only && sys.id !== only) continue;
  try {
    const r = await collect(sys);
    results.push(r);
    console.log(r.skipped ? `= ${sys.name}: 바뀐 것 없음` : `✓ ${sys.name}: ${sha7(r.src.sha)} · 토큰 ${Object.values(r.meta.tokenCounts).reduce((a, b) => a + b, 0)}개 · 바뀜 ${r.changes.changed.length} 추가 ${r.changes.added.length} 삭제 ${r.changes.removed.length}`);
  } catch (e) {
    failures.push({ sys, error: e.message });
    console.error(`✗ ${sys.name}: ${e.message}`);
  }
}

// sources.json에서 빠진 시스템 폴더는 지워요
if (!only) {
  const keep = new Set(config.systems.map(s => s.id));
  for (const d of await readdir(SYSTEMS_DIR)) if (!keep.has(d)) await rm(path.join(SYSTEMS_DIR, d), { recursive: true, force: true });
}

// 전체 목록
const library = [];
for (const sys of config.systems) {
  const meta = await readJson(path.join(SYSTEMS_DIR, sys.id, 'meta.json'));
  if (meta) library.push({ id: meta.id, name: meta.name, group: meta.group, repo: meta.source.repo, commit: meta.source.commit, commitDate: meta.source.commitDate, keyColor: meta.keyColor, themes: meta.themes, tokenCounts: meta.tokenCounts, componentCount: meta.components.length, notes: meta.notes });
}
await writeJson(path.join(ROOT, 'library.json'), { systems: library });

// 바뀐 내용 기록 (CHANGES.md 맨 위에 추가)
const updated = results.filter(r => !r.skipped);
const lines = [];
const today = new Date().toISOString().slice(0, 10);
for (const r of updated) {
  const { changed, added, removed } = r.changes;
  if (!r.first && !changed.length && !added.length && !removed.length) continue;
  lines.push(`### ${r.sys.name} · [${r.sys.repo}@${sha7(r.src.sha)}](https://github.com/${r.sys.repo}/commit/${r.src.sha})`);
  if (r.first) { lines.push(`- 처음 수집: 토큰 ${added.length}개`); lines.push(''); continue; }
  for (const [k, a, b] of changed.slice(0, 40)) lines.push(`- 바뀜 \`${k}\`: ${show(a)} → ${show(b)}`);
  if (changed.length > 40) lines.push(`- 바뀜 ${changed.length - 40}개 더`);
  if (added.length) lines.push(`- 추가: ${added.slice(0, 30).map(k => `\`${k}\``).join(', ')}${added.length > 30 ? ` 외 ${added.length - 30}개` : ''}`);
  if (removed.length) lines.push(`- 삭제: ${removed.slice(0, 30).map(k => `\`${k}\``).join(', ')}${removed.length > 30 ? ` 외 ${removed.length - 30}개` : ''}`);
  lines.push('');
}
const changesPath = path.join(ROOT, 'CHANGES.md');
const head = '# 바뀐 내용\n\n원본 저장소에서 수집할 때마다 자동으로 위에 추가돼요.\n\n';
if (lines.length) {
  const old = existsSync(changesPath) ? (await readFile(changesPath, 'utf8')).replace(head, '') : '';
  await writeFile(changesPath, `${head}## ${today}\n\n${lines.join('\n')}\n${old}`);
}

const summary = updated.length
  ? `디자인 원본 수집: ${updated.map(r => `${r.sys.name}(${sha7(r.src.sha)})`).join(', ')}`
  : '디자인 원본 수집: 바뀐 것 없음';
await writeFile(path.join(ROOT, '.collect-summary.txt'), summary + '\n');
console.log(summary);
if (failures.length) {
  console.error(`\n수집하지 못한 시스템 ${failures.length}개. 나머지는 반영했어요.`);
  process.exitCode = 1;
}
