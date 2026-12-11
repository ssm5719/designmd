#!/usr/bin/env node
// systems/ 에 모인 토큰과 문서로 라이브러리 사이트(dist/)를 만들어요.
//   node scripts/build-site.mjs
import { readFile, writeFile, mkdir, rm, cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMarkdown } from './lib/markdown.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const EXT = 'com.lab241.designmd';
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const library = JSON.parse(await readFile(path.join(ROOT, 'library.json'), 'utf8'));
const systems = [];
for (const s of library.systems) {
  const dir = path.join(ROOT, 'systems', s.id);
  systems.push({
    ...s,
    dir,
    meta: JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8')),
    tokens: JSON.parse(await readFile(path.join(dir, 'tokens.json'), 'utf8')),
  });
}

// ---------- 값 풀기 ----------
function makeResolver(tokens) {
  const byName = new Map(); const byRef = new Map();
  for (const [g, block] of Object.entries(tokens)) {
    if (g.startsWith('$')) continue;
    for (const [n, t] of Object.entries(block)) { if (n.startsWith('$')) continue; byName.set(n, t); byRef.set(`${g}.${n}`, t); }
  }
  const valueFor = (t, theme) => t.$extensions?.[EXT]?.modes?.[theme] ?? t.$value;
  const resolve = (v, theme, depth = 0) => {
    if (depth > 8 || typeof v !== 'string') return v;
    let out = v.replace(/^\{([^}]+)\}$/, (m, ref) => { const t = byRef.get(ref); return t ? resolve(valueFor(t, theme), theme, depth + 1) : m; });
    out = out.replace(/var\(--([\w-]+)\)/g, (m, n) => { const t = byName.get(n); return t ? resolve(valueFor(t, theme), theme, depth + 1) : m; });
    return out;
  };
  return { resolve, valueFor };
}

function luminance(hex) {
  const m = /^#([0-9a-f]{6})/i.exec(hex ?? ''); if (!m) return 0.5;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const onColor = hex => luminance(hex) > 0.36 ? '#16181D' : '#FFFFFF';
const shortDate = iso => iso ? iso.slice(0, 10).replace(/-/g, '.') : '';
const GROUP_LABEL = {
  color: '색', typography: '글자 스타일', fontFamily: '글꼴', fontSize: '글자 크기', fontWeight: '글자 굵기', lineHeight: '줄 높이', letterSpacing: '자간',
  spacing: '간격', radius: '모서리', shadow: '그림자', size: '크기', duration: '시간', easing: '움직임 곡선', scale: '배율', number: '숫자', zIndex: '쌓임 순서', other: '기타',
};
const GROUP_ORDER = ['color', 'typography', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'spacing', 'radius', 'shadow', 'size', 'duration', 'easing', 'scale', 'zIndex', 'number', 'other'];

// ---------- 공통 틀 ----------
const nav = current => {
  const groups = new Map();
  for (const s of systems) { if (!groups.has(s.group)) groups.set(s.group, []); groups.get(s.group).push(s); }
  return `<nav class="side" aria-label="디자인 시스템">
  <a class="brand" href="${current ? '../' : './'}"><span class="brand-mark" aria-hidden="true">${systems.map(s => `<i style="background:${esc(s.keyColor?.value ?? '#ccc')}"></i>`).join('')}</span>디자인 라이브러리</a>
  ${[...groups].map(([g, list]) => `<div class="side-group"><p>${esc(g)}</p><ul>${list.map(s => `<li><a href="${current ? '../' : './'}${s.id}/"${current === s.id ? ' aria-current="page"' : ''}><i style="background:${esc(s.keyColor?.value ?? '#ccc')}"></i>${esc(s.name)}</a></li>`).join('')}</ul></div>`).join('')}
</nav>`;
};

const page = ({ title, current, body, key }) => `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="stylesheet" href="${current ? '../' : './'}site.css">
</head>
<body${key ? ` style="--key:${esc(key)};--on-key:${onColor(key)}"` : ''}>
<div class="shell">
${nav(current)}
<main id="main">${body}</main>
</div>
<div class="toast" role="status" aria-live="polite"></div>
<script src="${current ? '../' : './'}site.js"></script>
</body>
</html>
`;

// ---------- 시스템 페이지 ----------
function tokenRows(block) {
  return Object.entries(block).filter(([n]) => !n.startsWith('$'));
}

function copyAttr(t, name) {
  const v = t.$extensions?.[EXT]?.cssVar;
  return v ? `data-copy="var(${esc(v)})"` : `data-copy="${esc(name)}"`;
}

function colorSection(sys, block, R) {
  const themes = sys.meta.themes;
  const tiles = tokenRows(block).map(([n, t]) => {
    const chips = themes.map(th => {
      const v = R.resolve(R.valueFor(t, th.id), th.id);
      return `<span class="chip" style="background:${esc(v)}" title="${esc(th.name)} ${esc(v)}"></span>`;
    }).join('');
    const vals = themes.map(th => `<span>${themes.length > 1 ? `<em>${esc(th.name)}</em> ` : ''}${esc(R.valueFor(t, th.id) ?? '—')}</span>`).join('');
    return `<li class="swatch">
  <div class="chips">${chips}</div>
  <button class="tok" ${copyAttr(t, n)}>${esc(n)}</button>
  <div class="vals">${vals}</div>
  ${t.$description ? `<p>${esc(t.$description)}</p>` : ''}
</li>`;
  }).join('');
  return `<ul class="swatches">${tiles}</ul>`;
}

function typographySection(sys, block, R) {
  const th = sys.meta.themes[0].id;
  return `<ul class="type-list">${tokenRows(block).map(([n, t]) => {
    const v = t.$value; const x = t.$extensions?.[EXT] ?? {};
    const fam = R.resolve(v.fontFamily, th) || x.familyStack || 'inherit';
    const style = `font-family:${fam};font-size:${v.fontSize ?? 'inherit'};font-weight:${v.fontWeight ?? 400};line-height:${v.lineHeight ?? 'normal'};letter-spacing:${v.letterSpacing ?? 'normal'}`;
    const spec = [v.fontSize, v.lineHeight && `/ ${v.lineHeight}`, v.fontWeight, v.letterSpacing && v.letterSpacing !== '0' ? `자간 ${v.letterSpacing}` : ''].filter(Boolean).join(' ');
    return `<li><div class="type-sample" style="${esc(style)}">${esc(x.sample || '다람쥐 헌 쳇바퀴에 타고파 0123')}</div>
<div class="type-meta"><button class="tok" data-copy="${esc(n)}">${esc(n)}</button><span>${esc(spec)}</span>${t.$description ? `<p>${esc(t.$description)}</p>` : ''}</div></li>`;
  }).join('')}</ul>`;
}

function visual(group, v) {
  const px = parseFloat(v);
  if (group === 'spacing' || group === 'size') {
    const w = /px$/.test(v) && px <= 400 ? `${px}px` : null;
    return w ? `<span class="bar" style="width:${w}"></span>` : '';
  }
  if (group === 'radius') return `<span class="corner" style="border-radius:${esc(v)}"></span>`;
  if (group === 'shadow') return `<span class="lift" style="box-shadow:${esc(v)}"></span>`;
  if (group === 'fontFamily') return `<span class="fam" style="font-family:${esc(v)}">가나다 Aa 123</span>`;
  if (group === 'fontSize') return /px$/.test(v) && px <= 72 ? `<span class="fam" style="font-size:${esc(v)}">가</span>` : '';
  if (group === 'easing') return `<span class="ease" style="--ease:${esc(v)}"><i></i></span>`;
  return '';
}

function tableSection(sys, group, block, R) {
  const themes = sys.meta.themes;
  const multi = themes.length > 1 && tokenRows(block).some(([, t]) => Object.keys(t.$extensions?.[EXT]?.modes ?? {}).length > 1);
  return `<div class="rows">${tokenRows(block).map(([n, t]) => {
    const raw = R.valueFor(t, themes[0].id);
    const resolved = R.resolve(raw, themes[0].id);
    const val = multi
      ? themes.map(th => `<span><em>${esc(th.name)}</em> ${esc(R.valueFor(t, th.id) ?? '—')}</span>`).join('')
      : `<span>${esc(raw)}${resolved !== raw ? ` <em>= ${esc(resolved)}</em>` : ''}</span>`;
    return `<div class="row"><div class="row-vis">${visual(group, resolved)}</div><button class="tok" ${copyAttr(t, n)}>${esc(n)}</button><div class="row-val">${val}</div>${t.$description ? `<p>${esc(t.$description)}</p>` : '<p></p>'}</div>`;
  }).join('')}</div>`;
}

async function docsSection(sys) {
  const docs = sys.meta.files.filter(f => /\.md$/i.test(f.path));
  const comps = sys.meta.components;
  let html = '';
  if (comps.length) {
    html += `<section id="components"><h2>컴포넌트 <span class="count">${comps.length}</span></h2><div class="docs">`;
    for (const c of comps) {
      const md = await readFile(path.join(sys.dir, c.file), 'utf8');
      html += `<details class="doc"><summary>${esc(c.name)}</summary><div class="md">${renderMarkdown(md)}</div></details>`;
    }
    html += '</div></section>';
  }
  if (docs.length) {
    html += `<section id="docs"><h2>문서</h2><div class="docs">`;
    for (const d of docs) {
      const md = await readFile(path.join(sys.dir, d.path), 'utf8');
      html += `<details class="doc"><summary>${esc(d.from.split('/').pop())} <small>${esc(d.from)}</small></summary><div class="md">${renderMarkdown(md)}</div></details>`;
    }
    html += '</div></section>';
  }
  return html;
}

async function systemPage(sys) {
  const R = makeResolver(sys.tokens);
  const m = sys.meta;
  const key = m.keyColor?.value ?? '#16181D';
  const groups = GROUP_ORDER.filter(g => sys.tokens[g]).concat(Object.keys(sys.tokens).filter(g => !g.startsWith('$') && !GROUP_ORDER.includes(g)));
  const total = Object.values(m.tokenCounts).reduce((a, b) => a + b, 0);
  let body = `<header class="sys-head">
  <p class="sys-group">${esc(m.group)}</p>
  <h1>${esc(m.name)}</h1>
  <dl class="sys-facts">
    <div><dt>원본</dt><dd><a href="${esc(m.source.url)}">${esc(m.source.repo)}/${esc(m.source.tokensPath)}</a></dd></div>
    <div><dt>버전</dt><dd><a href="https://github.com/${esc(m.source.repo)}/commit/${esc(m.source.commit)}">${esc(m.source.commit.slice(0, 7))}</a>, ${esc(shortDate(m.source.commitDate))}</dd></div>
    <div><dt>테마</dt><dd>${m.themes.map(t => esc(t.name)).join(', ')}</dd></div>
    <div><dt>토큰</dt><dd>${total}개${m.components.length ? `, 컴포넌트 ${m.components.length}개` : ''}</dd></div>
  </dl>
  <p class="downloads"><a href="tokens.json" download>tokens.json 받기</a>${m.files.filter(f => /tokens\.css$|\.css$/.test(f.path)).map(f => `<a href="${esc(f.path)}" download>${esc(f.path.split('/').pop())} 받기</a>`).join('')}</p>
</header>`;
  if (m.notes?.length) body += `<aside class="notes">${m.notes.map(n => `<p>${esc(n)}</p>`).join('')}</aside>`;
  body += `<nav class="toc" aria-label="이 페이지">${groups.map(g => `<a href="#${g}">${esc(GROUP_LABEL[g] ?? g)}</a>`).join('')}${m.components.length ? '<a href="#components">컴포넌트</a>' : ''}${m.files.some(f => /\.md$/i.test(f.path)) ? '<a href="#docs">문서</a>' : ''}</nav>`;
  for (const g of groups) {
    const block = sys.tokens[g];
    const count = tokenRows(block).length;
    body += `<section id="${g}"><h2>${esc(GROUP_LABEL[g] ?? g)} <span class="count">${count}</span></h2>${block.$description ? `<p class="group-note">${esc(block.$description)}</p>` : ''}`;
    if (g === 'color') body += colorSection(sys, block, R);
    else if (g === 'typography') body += typographySection(sys, block, R);
    else body += tableSection(sys, g, block, R);
    body += '</section>';
  }
  body += await docsSection(sys);
  return page({ title: `${m.name} · 디자인 라이브러리`, current: sys.id, body, key });
}

// ---------- 첫 화면 ----------
function firstToken(sys, group, pick) {
  const block = sys.tokens[group]; if (!block) return null;
  const rows = tokenRows(block);
  const found = pick ? rows.find(([n]) => pick.test(n)) : rows[0];
  return found ? [found[0], found[1].$value] : null;
}

function indexPage() {
  const band = systems.map(s => {
    const c = s.keyColor?.value ?? '#ccc';
    return `<a class="band-col" href="${s.id}/" style="background:${esc(c)};color:${onColor(c)}"><span>${esc(s.name)}</span><small>${esc(c)}</small></a>`;
  }).join('');
  const rows = systems.map(s => {
    const R = makeResolver(s.tokens);
    const th = s.meta.themes[0].id;
    const fam = firstToken(s, 'fontFamily');
    const famName = fam ? (R.resolve(fam[1], th).split(',')[0] || '').replace(/["']/g, '') : '—';
    const radius = s.tokens.radius ? tokenRows(s.tokens.radius).map(([, t]) => R.resolve(t.$value, th)).filter(v => /px$/.test(v)).join(' · ') : '—';
    const space = s.tokens.spacing ? tokenRows(s.tokens.spacing).map(([, t]) => R.resolve(t.$value, th)).filter(v => /^\d+(\.\d+)?px$/.test(v)).slice(0, 8).join(' ') : '—';
    return `<tr>
  <th scope="row"><a href="${s.id}/"><i style="background:${esc(s.keyColor?.value ?? '#ccc')}"></i>${esc(s.name)}</a></th>
  <td><code>${esc(s.keyColor?.value ?? '—')}</code> <small>${esc(s.keyColor?.name ?? '')}</small></td>
  <td>${esc(famName)}</td>
  <td>${esc(radius)}</td>
  <td>${esc(space)}</td>
  <td>${s.meta.themes.map(t => esc(t.name)).join(', ')}</td>
  <td><a href="https://github.com/${esc(s.repo)}/commit/${esc(s.commit)}">${esc(shortDate(s.commitDate))}</a></td>
</tr>`;
  }).join('');
  const body = `<header class="home-head">
  <h1>랩241 디자인 라이브러리</h1>
  <p>서비스마다 저장소에 흩어진 디자인 토큰과 문서를 한곳에서 봐요. 원본 저장소가 바뀌면 자동으로 다시 모아요.</p>
</header>
<div class="band" aria-label="서비스별 대표 색">${band}</div>
<section id="compare">
  <h2>서비스끼리 비교</h2>
  <div class="md-table compare"><table>
    <thead><tr><th>서비스</th><th>대표 색</th><th>글꼴</th><th>모서리</th><th>간격 단계</th><th>테마</th><th>원본 갱신</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>
</section>
<section id="how">
  <h2>쓰는 법</h2>
  <div class="how">
    <div><h3>개발자</h3><p>서비스 페이지에서 토큰 이름을 누르면 <code>var(--이름)</code>이 복사돼요. 값 전체는 <code>tokens.json</code>(W3C 디자인 토큰 형식)으로 받을 수 있어요. 바뀐 내용은 저장소의 <code>CHANGES.md</code>에 쌓여요.</p></div>
    <div><h3>디자이너</h3><p>값은 각 서비스 저장소에서 고치면 여기로 따라와요. 새 서비스를 넣거나 경로가 바뀌면 designmd의 <code>sources.json</code>만 고치면 돼요.</p></div>
  </div>
</section>`;
  return page({ title: '랩241 디자인 라이브러리', current: null, body });
}

// ---------- 스타일 · 스크립트 ----------
const CSS = `
:root{--bg:#F3F4F6;--surface:#FFFFFF;--ink:#16181D;--ink-2:#565C66;--ink-3:#868C96;--line:#DDE0E5;--key:#16181D;--on-key:#FFFFFF;
--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--r:6px;}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 'Pretendard Variable',Pretendard,-apple-system,'Apple SD Gothic Neo',system-ui,sans-serif;letter-spacing:-0.01em;-webkit-font-smoothing:antialiased}
a{color:inherit}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.shell{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:100vh}
.side{position:sticky;top:0;align-self:start;height:100vh;overflow:auto;padding:24px 16px;border-right:1px solid var(--line);background:var(--surface)}
.brand{display:flex;flex-direction:column;gap:10px;font-weight:700;font-size:16px;text-decoration:none;margin:0 8px 28px}
.brand-mark{display:flex;height:6px;border-radius:3px;overflow:hidden}
.brand-mark i{flex:1}
.side-group p{margin:16px 8px 4px;font-size:12px;color:var(--ink-3);font-weight:600}
.side ul{list-style:none;margin:0;padding:0}
.side li a{display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:var(--r);text-decoration:none;font-size:14px;color:var(--ink-2)}
.side li a:hover{background:var(--bg);color:var(--ink)}
.side li a[aria-current]{background:var(--bg);color:var(--ink);font-weight:600}
.side li i,.compare th i{width:12px;height:12px;border-radius:3px;box-shadow:inset 0 0 0 1px rgba(0,0,0,.12);flex:none;display:inline-block}
main{padding:0 0 96px;min-width:0}
main>section,main>.notes,main>.toc,.home-head{max-width:1120px;margin-left:48px;margin-right:48px}
h1,h2,h3{letter-spacing:-0.02em;line-height:1.3}
h2{font-size:22px;margin:56px 0 16px;display:flex;align-items:baseline;gap:8px}
.count{font-size:14px;color:var(--ink-3);font-weight:500}
.group-note{color:var(--ink-2);margin:-8px 0 16px;max-width:70ch}
code{font-family:var(--mono);font-size:.88em;background:var(--bg);padding:1px 5px;border-radius:4px}

/* 시스템 머리: 그 시스템의 대표 색이 그대로 바탕이 돼요 */
.sys-head{background:var(--key);color:var(--on-key);padding:56px 48px 32px}
.sys-group{margin:0;opacity:.75;font-weight:600}
.sys-head h1{font-size:clamp(40px,6vw,72px);margin:4px 0 32px;letter-spacing:-0.035em;line-height:1.05}
.sys-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px 32px;margin:0;max-width:1120px}
.sys-facts dt{font-size:12px;opacity:.7;margin-bottom:2px}
.sys-facts dd{margin:0;font-weight:500;word-break:break-all}
.downloads{display:flex;flex-wrap:wrap;gap:8px;margin:28px 0 0}
.downloads a{font-size:13px;font-weight:600;text-decoration:none;padding:6px 12px;border-radius:999px;border:1px solid currentColor;opacity:.9}
.downloads a:hover{opacity:1;background:rgba(127,127,127,.15)}
.notes{margin-top:24px;padding:14px 18px;border-left:3px solid var(--key);background:var(--surface);border-radius:0 var(--r) var(--r) 0}
.notes p{margin:4px 0;color:var(--ink-2)}
.toc{position:sticky;top:0;z-index:2;display:flex;gap:4px;overflow-x:auto;padding:12px 0;background:var(--bg);border-bottom:1px solid var(--line);margin-top:24px}
.toc a{white-space:nowrap;text-decoration:none;font-size:13px;color:var(--ink-2);padding:5px 10px;border-radius:999px}
.toc a:hover{background:var(--surface);color:var(--ink)}

.tok{font:600 13px/1.4 var(--mono);color:var(--ink);background:none;border:0;padding:0;cursor:copy;text-align:left;word-break:break-all}
.tok:hover{text-decoration:underline}

.swatches{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}
.swatch{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:0 0 12px;overflow:hidden;display:flex;flex-direction:column;gap:6px}
.chips{display:flex;height:72px;background-image:linear-gradient(45deg,#e9eaee 25%,transparent 25%,transparent 75%,#e9eaee 75%),linear-gradient(45deg,#e9eaee 25%,transparent 25%,transparent 75%,#e9eaee 75%);background-size:12px 12px;background-position:0 0,6px 6px;margin-bottom:4px}
.chip{flex:1}
.swatch .tok,.swatch .vals,.swatch p{padding:0 12px}
.vals{display:flex;flex-direction:column;font:12px/1.5 var(--mono);color:var(--ink-2)}
.vals em,.row-val em{font-style:normal;color:var(--ink-3);font-family:inherit}
.swatch p,.row p,.type-meta p{margin:0;font-size:12.5px;line-height:1.5;color:var(--ink-2)}

.type-list{list-style:none;margin:0;padding:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--r)}
.type-list li{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:24px;padding:20px;border-top:1px solid var(--line);align-items:center}
.type-list li:first-child{border-top:0}
.type-sample{overflow-wrap:anywhere}
.type-meta{display:flex;flex-direction:column;gap:2px}
.type-meta span{font:12px var(--mono);color:var(--ink-2)}

.rows{background:var(--surface);border:1px solid var(--line);border-radius:var(--r)}
.row{display:grid;grid-template-columns:140px minmax(160px,1fr) minmax(160px,1fr) minmax(0,1.6fr);gap:16px;padding:12px 16px;border-top:1px solid var(--line);align-items:center}
.row:first-child{border-top:0}
.row-vis{min-height:20px;display:flex;align-items:center;overflow:hidden}
.row-val{display:flex;flex-direction:column;font:12.5px/1.5 var(--mono);color:var(--ink);word-break:break-all}
.bar{display:block;height:10px;max-width:100%;background:var(--key);border-radius:2px;min-width:1px}
.corner{display:block;width:40px;height:40px;border:2px solid var(--ink);border-right-color:transparent;border-bottom-color:transparent;max-width:40px}
.lift{display:block;width:72px;height:36px;background:var(--surface);border-radius:4px;margin:10px}
.fam{font-size:16px;white-space:nowrap}
.ease{display:block;width:100%;height:20px;position:relative;background:var(--bg);border-radius:10px}
.ease i{position:absolute;left:2px;top:2px;width:16px;height:16px;border-radius:50%;background:var(--key);animation:ease 1.8s var(--ease) infinite alternate}
@keyframes ease{to{left:calc(100% - 18px)}}
@media (prefers-reduced-motion:reduce){.ease i{animation:none}}

.docs{display:flex;flex-direction:column;gap:6px}
.doc{background:var(--surface);border:1px solid var(--line);border-radius:var(--r)}
.doc summary{cursor:pointer;padding:12px 16px;font-weight:600}
.doc summary small{font-weight:400;color:var(--ink-3);margin-left:8px;font-family:var(--mono);font-size:12px}
.doc[open] summary{border-bottom:1px solid var(--line)}
.md{padding:8px 24px 20px;max-width:80ch}
.md h2{font-size:19px;margin:28px 0 8px;display:block}.md h3{font-size:16px;margin:22px 0 6px}.md h4,.md h5,.md h6{font-size:15px;margin:18px 0 4px}
.md pre{background:var(--bg);padding:12px 14px;border-radius:var(--r);overflow:auto;font:12.5px/1.55 var(--mono)}
.md pre code{background:none;padding:0}
.md blockquote{margin:12px 0;padding:4px 14px;border-left:3px solid var(--line);color:var(--ink-2)}
.md-table{overflow-x:auto;margin:12px 0}
.md-table table{border-collapse:collapse;width:100%;font-size:13.5px}
.md-table th,.md-table td{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}
.md-table th{color:var(--ink-2);font-weight:600}
.md-img,.md-link{color:var(--ink-3)}

.home-head{padding-top:64px}
.home-head h1{font-size:clamp(36px,5vw,56px);margin:0 0 12px;letter-spacing:-0.035em;line-height:1.1}
.home-head p{color:var(--ink-2);font-size:17px;max-width:56ch;margin:0}
.band{display:flex;height:260px;margin:40px 0 0}
.band-col{flex:1;display:flex;flex-direction:column;justify-content:flex-end;padding:16px 14px;text-decoration:none;min-width:0;transition:flex-grow .25s ease}
.band-col:hover,.band-col:focus-visible{flex-grow:1.8}
.band-col span{font-weight:700;font-size:15px;line-height:1.25}
.band-col small{font:12px var(--mono);opacity:.8}
@media (prefers-reduced-motion:reduce){.band-col{transition:none}}
.compare{background:var(--surface);border:1px solid var(--line);border-radius:var(--r)}
.compare th a{display:flex;align-items:center;gap:8px;text-decoration:none;font-weight:600;color:var(--ink);white-space:nowrap}
.compare td small{color:var(--ink-3)}
.compare td{white-space:nowrap}
.how{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:32px}
.how h3{margin:0 0 6px;font-size:16px}.how p{margin:0;color:var(--ink-2);max-width:60ch}

.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(16px);opacity:0;background:var(--ink);color:#fff;padding:8px 14px;border-radius:999px;font-size:13px;pointer-events:none;transition:opacity .15s,transform .15s}
.toast.on{opacity:1;transform:translateX(-50%) translateY(0)}

@media (max-width:860px){
  .shell{grid-template-columns:1fr}
  .side{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line);padding:16px}
  .side-group{display:inline-block;vertical-align:top;margin-right:16px}
  .brand{margin-bottom:8px}
  main>section,main>.notes,main>.toc,.home-head{margin-left:20px;margin-right:20px}
  .sys-head{padding:40px 20px 24px}
  .row{grid-template-columns:1fr;gap:6px}
  .type-list li{grid-template-columns:1fr;gap:8px}
  .band{height:auto;flex-direction:column}
  .band-col{min-height:56px;flex-direction:row;justify-content:space-between;align-items:center}
}
`;

const JS = `
document.addEventListener('click', e => {
  const b = e.target.closest('[data-copy]'); if (!b) return;
  const text = b.getAttribute('data-copy');
  const t = document.querySelector('.toast');
  const done = () => { t.textContent = text + ' 복사됨'; t.classList.add('on'); clearTimeout(window.__tt); window.__tt = setTimeout(() => t.classList.remove('on'), 1400); };
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, done); else done();
});
`;

// ---------- 쓰기 ----------
await rm(DIST, { recursive: true, force: true });
await mkdir(DIST, { recursive: true });
await writeFile(path.join(DIST, 'site.css'), CSS.trim() + '\n');
await writeFile(path.join(DIST, 'site.js'), JS.trim() + '\n');
await writeFile(path.join(DIST, 'index.html'), indexPage());
await cp(path.join(ROOT, 'library.json'), path.join(DIST, 'library.json'));
for (const sys of systems) {
  const out = path.join(DIST, sys.id);
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, 'index.html'), await systemPage(sys));
  await cp(path.join(sys.dir, 'tokens.json'), path.join(out, 'tokens.json'));
  await cp(path.join(sys.dir, 'meta.json'), path.join(out, 'meta.json'));
  if (existsSync(path.join(sys.dir, 'source'))) await cp(path.join(sys.dir, 'source'), path.join(out, 'source'), { recursive: true });
}
console.log(`dist/ 에 ${systems.length}개 시스템 페이지를 만들었어요.`);
