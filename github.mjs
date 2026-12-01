import { decrypt, now } from './domain.mjs';
import { audit, requireThat } from './workspace.mjs';

const api = 'https://api.github.com';
export function normalize(kind, item, repo) {
  if (kind === 'commit') return {
    kind, repo, remoteId: item.sha, title: item.commit.message, branch: '', author: item.author?.login ?? '',
    at: item.commit.author?.date ?? now(), url: 'https://github.com/' + repo + '/commit/' + encodeURIComponent(item.sha)
  };
  return {
    kind, repo, remoteId: String(item.number), title: item.title, branch: item.head.ref, author: item.user?.login ?? '',
    at: item.updated_at, url: 'https://github.com/' + repo + '/pull/' + encodeURIComponent(item.number)
  };
}
export function ingest(state, items) {
  let count = 0;
  for (const item of items) {
    const existing = state.events.find(e => e.kind === item.kind && e.repo === item.repo && e.remoteId === item.remoteId);
    if (existing) continue;
    const keys = (item.title + ' ' + item.branch).match(/\bAF-\d+\b/gi)?.map(k => k.toUpperCase()) ?? [];
    const match = state.tickets.find(t => !t.deleted && keys.includes(t.key) && !state.sprints.find(s => s.id === t.sprintId)?.seal);
    const user = item.author && state.users.find(u => u.github && u.github.toLowerCase() === item.author.toLowerCase());
    state.events.push({ ...item, ticketId: match?.id ?? null, sprintId: match?.sprintId ?? null, userId: user?.id ?? null });
    count++;
  }
  return count;
}
export function githubService(store, publish, transport = globalThis.fetch) {
  let running = false;
  return async actor => {
    const config = store.get().github;
    requireThat(config, 'Configure a repository first');
    requireThat(!running, 'A GitHub sync is already running', 409);
    running = true;
    const repo = config.owner + '/' + config.repo;
    async function request(resource) {
      const response = await transport(api + '/repos/' + repo + '/' + resource, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Authorization: 'Bearer ' + decrypt(config.secret, store.keys.github), Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'AgileFlow' }
      });
      requireThat(response.ok, 'GitHub returned HTTP ' + response.status + '. Check access and rate limits.', 502);
      const result = await response.json();
      requireThat(Array.isArray(result), 'Unexpected GitHub response', 502);
      return result.slice(0, 100);
    }
    try {
      const [commits, prs] = await Promise.all([request('commits?per_page=100'), request('pulls?state=all&sort=updated&direction=desc&per_page=100')]);
      const items = [...commits.map(e => normalize('commit', e, repo)), ...prs.map(e => normalize('pr', e, repo))];
      const result = store.update(state => {
        requireThat(state.github?.revision === config.revision, 'Repository configuration changed during sync', 409);
        const added = ingest(state, items);
        Object.assign(state.github, { lastSync: now(), error: null });
        audit(state, actor, 'GITHUB_SYNC', null, null, added + ' evidence records added');
        return { ...state.github, added };
      });
      publish();
      return { added: result.added, lastSync: result.lastSync };
    } catch (error) {
      const message = error.status ? error.message : 'GitHub could not be reached or returned invalid data.';
      store.update(state => {
        if (state.github?.revision === config.revision) state.github.error = message;
      });
      publish();
      requireThat(false, message, error.status || 502);
    } finally {
      running = false;
    }
  };
}
