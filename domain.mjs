import { createHash, createHmac, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const statuses = ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE'];
export const weights = { DEV: 10, QA: 12, LEAD: 15 };
export const hash = x => createHash('sha256').update(x).digest('hex');
export const now = () => new Date().toISOString();
export const remaining = (estimate, logged) => Math.max(0, Math.round((estimate - logged) * 100) / 100);
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
export function evaluate(proposal) {
  const eligible = proposal.eligible.reduce((sum, vote) => sum + vote.weight, 0);
  const approve = proposal.votes.filter(v => v.approve).reduce((sum, vote) => sum + vote.weight, 0);
  const reject = proposal.votes.filter(v => !v.approve).reduce((sum, vote) => sum + vote.weight, 0);
  const cast = approve + reject;
  const approval = cast ? 100 * approve / cast : 0;
  const score = .4 * proposal.feasibility + .3 * approval + .2 * proposal.resources + .1 * proposal.time;
  const quorum = eligible > 0 && 2 * cast >= eligible;
  const formal = ['SCOPE', 'DEADLINE'].includes(proposal.type);
  let status = 'PENDING';
  if (proposal.formal?.approve === false || 2 * reject > cast) status = 'REJECTED';
  else if (quorum && 5 * approve >= 3 * cast && score >= 65 - 1e-10 && (!formal || proposal.formal?.approve)) status = 'ACCEPTED';
  return { status, approval, score, quorum, eligible: eligible / 10, cast: cast / 10, approve: approve / 10, reject: reject / 10 };
}
export const signVote = (id, vote, key) => {
  const { signature, ...fields } = vote;
  return createHmac('sha256', key).update(canonical({ id, ...fields })).digest('hex');
};
export function addLedger(entries, payload) {
  const entry = { sequence: entries.length + 1, previous: entries.at(-1)?.digest ?? 'GENESIS', payload };
  entries.push({ ...entry, digest: hash(canonical(entry)) });
}
export function verifyLedger(entries) {
  let previous = 'GENESIS';
  return entries.every(({ digest, ...entry }, index) => {
    const valid = entry.sequence === index + 1 && entry.previous === previous && hash(canonical(entry)) === digest;
    previous = digest;
    return valid;
  });
}
export function encrypt(value, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(x => x.toString('base64')).join('.');
}
export function decrypt(value, key) {
  const [iv, tag, data] = value.split('.').map(x => Buffer.from(x, 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', key, iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8');
}
