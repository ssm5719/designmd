// 원본 형식별로 토큰을 읽어 같은 모양(내부 토큰 목록)으로 바꿔요.
// 내부 토큰: { group, name, type, value, modes, description, cssVar, extra }
//   group  : color · typography · spacing · radius · shadow · size …
//   value  : 기본 테마 값 (문자열, typography는 객체)
//   modes  : { 테마id: 값 } — 테마가 하나여도 채워요
//   cssVar : 원본에서 쓰는 변수 이름 (없으면 null)

const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\(.+\)|hsla?\(.+\)|color-mix\(.+\)|oklch\(.+\)|transparent|white|black|currentcolor)$/i;

export function inferType(value) {
  const v = String(value).trim();
  if (COLOR_RE.test(v)) return 'color';
  if (/^var\(--[\w-]+\)$/.test(v)) return 'alias';
  if (/^cubic-bezier\(/.test(v)) return 'cubicBezier';
  if (/^-?[\d.]+m?s$/.test(v)) return 'duration';
  if (/^-?[\d.]+(px|rem|em|vw|vh|%|dvh|svh)$/.test(v) || /^(clamp|calc|min|max)\(/.test(v)) return 'dimension';
  if (/^-?[\d.]+$/.test(v)) return 'number';
  if (/(inset|-?\d+px\s+-?\d+px)/.test(v) && /(rgba?|#|hsla?)/.test(v)) return 'shadow';
  if (/(sans-serif|serif|monospace|system-ui|Pretendard|['"])/.test(v) && !/\(/.test(v.replace(/var\([^)]*\)/g, ''))) return 'fontFamily';
  return 'other';
}

const GROUP_RULES = [
  [/(^|-)(radius|rounded)(-|$)/, 'radius'],
  [/^r-/, 'radius'],
  [/(^|-)(shadow|elevation|ring)(-|$)/, 'shadow'],
  [/(^|-)(sp|space|spacing|gap|pad|padding|margin|inset)(-|$)/, 'spacing'],
  [/(^|-)(fs|font-size|text-size)(-|$)/, 'fontSize'],
  [/(^|-)(lh|line-height|leading)(-|$)/, 'lineHeight'],
  [/(^|-)(fw|font-weight|weight)(-|$)/, 'fontWeight'],
  [/(^|-)(ls|letter-spacing|tracking)(-|$)/, 'letterSpacing'],
  [/(^|-)(ease|easing|curve)(-|$)/, 'easing'],
  [/(^|-)(dur|duration)(-|$)/, 'duration'],
  [/(^|-)(z|z-index|layer)(-|$)/, 'zIndex'],
];

export function inferGroup(name, type) {
  if (type === 'color') return 'color';
  if (type === 'fontFamily' || /(^|-)(font|family)(-|$)/.test(name) && type === 'fontFamily') return 'fontFamily';
  if (type === 'cubicBezier') return 'easing';
  if (type === 'duration') return 'duration';
  for (const [re, g] of GROUP_RULES) if (re.test(name)) return g;
  if (type === 'shadow') return 'shadow';
  if (type === 'dimension') return 'size';
  if (type === 'number') return 'number';
  return 'other';
}

const GROUP_TYPE = {
  color: 'color', spacing: 'dimension', radius: 'dimension', size: 'dimension', fontSize: 'dimension',
  shadow: 'shadow', duration: 'duration', easing: 'cubicBezier', scale: 'number', fontFamily: 'fontFamily',
  fontWeight: 'fontWeight', lineHeight: 'number', letterSpacing: 'dimension', zIndex: 'number',
};

// ---------- design-json: Claude Design 형식 tokens.json ----------
export function parseDesignJson(text) {
  const d = JSON.parse(text);
  const themes = d.color?.themes?.map(t => ({ id: t.id, name: t.name })) ?? [{ id: 'default', name: '기본' }];
  const defaultTheme = themes[0].id;
  const tokens = [];

  const pushToken = (group, t) => {
    let modes;
    if (t.value && typeof t.value === 'object') modes = { ...t.value };
    else modes = { [defaultTheme]: t.value };
    const value = modes[defaultTheme] ?? Object.values(modes)[0];
    const type = GROUP_TYPE[group] ?? inferType(value);
    tokens.push({
      group, name: t.name, type, value, modes,
      description: t.usage ?? t.description ?? '',
      cssVar: `--${t.name}`,
    });
  };

  for (const [key, block] of Object.entries(d)) {
    if (key === 'type' || !block || typeof block !== 'object' || !Array.isArray(block.tokens)) continue;
    for (const t of block.tokens) pushToken(key, t);
  }

  // 글자
  const type = d.type;
  const fonts = [];
  if (type) {
    for (const [fam, stack] of Object.entries(type.families ?? {})) {
      tokens.push({ group: 'fontFamily', name: fam, type: 'fontFamily', value: stack, modes: { [defaultTheme]: stack }, description: '', cssVar: null });
    }
    for (const g of type.groups ?? []) {
      for (const s of g.styles ?? []) {
        const famKey = s.family || g.family || 'sans';
        const value = {
          fontFamily: `{fontFamily.${famKey}}`,
          fontSize: s.fontSize, fontWeight: Number(s.fontWeight) || s.fontWeight,
          lineHeight: s.lineHeight, letterSpacing: s.letterSpacing,
        };
        tokens.push({
          group: 'typography', name: s.name, type: 'typography', value, modes: { [defaultTheme]: value },
          description: s.usage ?? '', cssVar: null,
          extra: { sample: s.sample ?? '', styleGroup: g.name, familyStack: type.families?.[famKey] ?? '' },
        });
      }
    }
    for (const f of type.fonts ?? []) fonts.push(f);
  }

  const notes = Object.fromEntries(Object.entries(d)
    .filter(([, b]) => b && typeof b === 'object' && typeof b.note === 'string' && b.note)
    .map(([k, b]) => [k, b.note]));

  return { themes, tokens, fonts, groupNotes: notes, sourceName: d.name ?? null, sourceVersion: d.version ?? null };
}

// ---------- css-vars: CSS 사용자 정의 속성 ----------
// CSS를 블록 단위로 나눠요: [{ selector, body, atRule }]
function cssBlocks(css) {
  const blocks = [];
  let i = 0; const stack = [];
  const n = css.length;
  let buf = '';
  while (i < n) {
    const c = css[i];
    if (c === '/' && css[i + 1] === '*') { // 주석은 그대로 보존
      const end = css.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      buf += css.slice(i, stop); i = stop; continue;
    }
    if (c === '"' || c === "'") {
      const end = css.indexOf(c, i + 1);
      const stop = end === -1 ? n : end + 1;
      buf += css.slice(i, stop); i = stop; continue;
    }
    if (c === '{') {
      const header = buf.replace(/\/\*[\s\S]*?\*\//g, '').trim();
      stack.push({ header, bodyStart: i + 1 });
      buf = ''; i++; continue;
    }
    if (c === '}') {
      const top = stack.pop();
      if (top) {
        const atRule = stack.filter(s => s.header.startsWith('@')).map(s => s.header).join(' ');
        blocks.push({ selector: top.header, body: css.slice(top.bodyStart, i), atRule });
      }
      buf = ''; i++; continue;
    }
    if (c === ';' && stack.length === 0) { buf = ''; i++; continue; }
    buf += c; i++;
  }
  return blocks;
}

const normSel = s => s.replace(/\s+/g, '').replace(/["']/g, '').toLowerCase();

function parseDecls(body) {
  // 중첩 블록 제거
  let depth = 0, flat = '';
  for (const ch of body) {
    if (ch === '{') depth++;
    if (depth === 0) flat += ch;
    if (ch === '}') depth--;
  }
  const out = [];
  const re = /(--[\w-]+)\s*:\s*([^;]+?)\s*;([ \t]*\/\*([\s\S]*?)\*\/)?/g;
  let m;
  while ((m = re.exec(flat))) {
    const value = m[2].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
    out.push({ cssVar: m[1], value, description: (m[4] ?? '').replace(/\s+/g, ' ').trim() });
  }
  return out;
}

export function parseCssVars(text, opts = {}) {
  const themes = (opts.themes?.length ? opts.themes : [{ id: 'default', name: '기본', selectors: [':root'] }]);
  const blocks = cssBlocks(text).filter(b => !b.atRule.includes('@keyframes'));
  const byVar = new Map();
  for (const theme of themes) {
    const wanted = theme.selectors.map(normSel);
    for (const b of blocks) {
      if (b.atRule) continue; // @media 안 중복 정의는 건너뛰어요
      if (!wanted.includes(normSel(b.selector))) continue;
      for (const d of parseDecls(b.body)) {
        if (!byVar.has(d.cssVar)) byVar.set(d.cssVar, { cssVar: d.cssVar, modes: {}, description: '' });
        const t = byVar.get(d.cssVar);
        t.modes[theme.id] = d.value;
        if (!t.description && d.description) t.description = d.description;
      }
    }
  }
  // var() 참조를 풀어서 종류를 판단해요
  const resolve = (v, theme, seen = new Set()) => {
    const m = /^var\((--[\w-]+)\)$/.exec(String(v).trim());
    if (!m || seen.has(m[1])) return v;
    seen.add(m[1]);
    const t = byVar.get(m[1]);
    if (!t) return v;
    return resolve(t.modes[theme] ?? Object.values(t.modes)[0], theme, seen);
  };
  const defaultTheme = themes[0].id;
  const tokens = [];
  for (const t of byVar.values()) {
    const value = t.modes[defaultTheme] ?? Object.values(t.modes)[0];
    const resolved = resolve(value, defaultTheme);
    let type = inferType(resolved);
    const name = t.cssVar.slice(2);
    if (type === 'alias' || type === 'other') type = inferType(value) === 'alias' ? 'other' : type;
    let group = inferGroup(name, type);
    if (group === 'fontWeight') type = 'fontWeight';
    if (group === 'lineHeight' && type === 'number') type = 'number';
    const ref = /^var\((--[\w-]+)\)$/.exec(value);
    tokens.push({
      group, name, type, value, modes: t.modes, description: t.description, cssVar: t.cssVar,
      extra: ref ? { ref: ref[1].slice(2), resolved } : (resolved !== value ? { resolved } : undefined),
    });
  }
  return { themes: themes.map(({ id, name }) => ({ id, name })), tokens, fonts: [], groupNotes: {} };
}

// ---------- flutter-dart: AppTokens 같은 상수 클래스 ----------
const argb = hex => {
  const h = hex.replace(/^0x/i, '').padStart(8, 'F').toUpperCase();
  const a = h.slice(0, 2), rgb = h.slice(2);
  return a === 'FF' ? `#${rgb}` : `#${rgb}${a}`;
};

export function parseFlutterDart(text) {
  const theme = 'light';
  const tokens = [];
  const add = (group, name, type, value, description = '') =>
    tokens.push({ group, name, type, value, modes: { [theme]: value }, description, cssVar: null, extra: { dartName: name } });

  // 바로 위 줄의 /// 또는 // 주석을 설명으로 써요
  const lines = text.split('\n');
  const commentAbove = idx => {
    const out = [];
    for (let j = idx - 1; j >= 0; j--) {
      const l = lines[j].trim();
      if (l.startsWith('//')) out.unshift(l.replace(/^\/\/\/?\s?/, ''));
      else break;
    }
    return out.join(' ');
  };
  const lineOf = pos => text.slice(0, pos).split('\n').length - 1;

  let m;
  const colorRe = /static\s+const\s+Color\s+(\w+)\s*=\s*Color\((0x[0-9a-fA-F]{6,8})\)/g;
  while ((m = colorRe.exec(text))) add('color', m[1], 'color', argb(m[2]), commentAbove(lineOf(m.index)));

  const mapRe = /static\s+const\s+Map<\s*(\w+)\s*,\s*Color\s*>\s+(\w+)\s*=\s*\{([\s\S]*?)\};/g;
  while ((m = mapRe.exec(text))) {
    const mapName = m[2].replace(/^_/, '');
    const entryRe = /\w+\.(\w+)\s*:\s*Color\((0x[0-9a-fA-F]{6,8})\)/g;
    let e;
    while ((e = entryRe.exec(m[3]))) add('color', `${mapName}-${e[1]}`, 'color', argb(e[2]));
  }

  const numRe = /static\s+const\s+(double|int)\s+(\w+)\s*=\s*([\d.]+)\s*;/g;
  while ((m = numRe.exec(text))) {
    const name = m[2]; const n = Number(m[3]);
    const desc = commentAbove(lineOf(m.index));
    if (/^space/i.test(name)) add('spacing', name, 'dimension', `${n}px`, desc);
    else if (/^radius/i.test(name)) add('radius', name, 'dimension', `${n}px`, desc);
    else if (m[1] === 'int') add('number', name, 'number', String(n), desc);
    else add('size', name, 'dimension', `${n}px`, desc);
  }

  const strRe = /static\s+const\s+String\s+(fontFamily\w*)\s*=\s*'([^']+)'/g;
  while ((m = strRe.exec(text))) add('fontFamily', m[1], 'fontFamily', m[2]);

  const tsRe = /static\s+const\s+TextStyle\s+(\w+)\s*=\s*TextStyle\(([\s\S]*?)\);/g;
  while ((m = tsRe.exec(text))) {
    const body = m[2];
    const get = k => (new RegExp(`${k}\\s*:\\s*([^,\\n]+)`).exec(body) ?? [])[1]?.trim();
    const fs = get('fontSize'); const fw = get('fontWeight'); const h = get('height'); const ls = get('letterSpacing');
    const value = {
      fontFamily: '{fontFamily.fontFamily}',
      fontSize: fs ? `${fs}px` : undefined,
      fontWeight: fw ? Number((/w(\d+)/.exec(fw) ?? [])[1]) || fw : undefined,
      lineHeight: h, letterSpacing: ls ? `${ls}px` : undefined,
    };
    tokens.push({ group: 'typography', name: m[1], type: 'typography', value, modes: { [theme]: value }, description: commentAbove(lineOf(m.index)), cssVar: null, extra: { dartName: m[1], familyStack: 'Pretendard' } });
  }

  return { themes: [{ id: theme, name: '라이트' }], tokens, fonts: [], groupNotes: {} };
}

export function parseTokens(text, spec) {
  switch (spec.format) {
    case 'design-json': return parseDesignJson(text);
    case 'css-vars': return parseCssVars(text, spec);
    case 'flutter-dart': return parseFlutterDart(text);
    default: throw new Error(`모르는 형식이에요: ${spec.format}`);
  }
}
