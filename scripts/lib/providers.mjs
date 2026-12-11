// 원본 저장소에서 파일을 읽어 와요.
//  - github: GitHub API (Actions에서 씀). 비공개 저장소는 DESIGN_SOURCES_TOKEN이 필요해요.
//  - local : 이미 받아 둔 저장소 폴더 (--local <폴더>, 폴더 안에 저장소 이름별 폴더)
import { readFile, readdir, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export function globToRegExp(glob) {
  const esc = glob.split('/').map(seg =>
    seg.split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*'));
  return new RegExp(`^${esc.join('/')}$`);
}

export function githubProvider({ token }) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'designmd-collector', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const api = async (url, accept) => {
    const res = await fetch(`https://api.github.com${url}`, { headers: accept ? { ...headers, Accept: accept } : headers });
    if (!res.ok) {
      const hint = res.status === 404 ? ' (저장소가 비공개면 DESIGN_SOURCES_TOKEN에 이 저장소 읽기 권한이 있는지 확인해 주세요)' : '';
      throw new Error(`GitHub ${res.status} ${url}${hint}`);
    }
    return accept === 'application/vnd.github.raw' ? res.text() : res.json();
  };
  const treeCache = new Map();
  const commitCache = new Map();
  return {
    kind: 'github',
    async head(repo, branch) {
      const key = `${repo}@${branch}`;
      if (!commitCache.has(key)) {
        const c = await api(`/repos/${repo}/commits/${encodeURIComponent(branch)}`);
        commitCache.set(key, { sha: c.sha, date: c.commit.committer.date });
      }
      return commitCache.get(key);
    },
    async read(repo, sha, file) {
      return api(`/repos/${repo}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`, 'application/vnd.github.raw');
    },
    async list(repo, sha) {
      if (!treeCache.has(sha)) {
        const t = await api(`/repos/${repo}/git/trees/${sha}?recursive=1`);
        treeCache.set(sha, t.tree.filter(e => e.type === 'blob').map(e => e.path));
      }
      return treeCache.get(sha);
    },
  };
}

export function localProvider({ root }) {
  const dirOf = repo => path.join(root, repo.split('/')[1]);
  const walk = async (base, rel = '') => {
    const out = [];
    for (const ent of await readdir(path.join(base, rel), { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === 'node_modules') continue;
      const p = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) out.push(...await walk(base, p));
      else out.push(p);
    }
    return out;
  };
  return {
    kind: 'local',
    async head(repo) {
      const out = execFileSync('git', ['-C', dirOf(repo), 'log', '-1', '--format=%H %cI'], { encoding: 'utf8' }).trim().split(' ');
      return { sha: out[0], date: out[1] };
    },
    async read(repo, _sha, file) { return readFile(path.join(dirOf(repo), file), 'utf8'); },
    async list(repo) { return walk(dirOf(repo)); },
    async size(repo, file) { return (await stat(path.join(dirOf(repo), file))).size; },
  };
}
