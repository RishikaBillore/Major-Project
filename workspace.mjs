import { statuses, remaining, now, canonical, hash } from './domain.mjs';

export const operators = ['ADMIN', 'LEAD', 'DEV', 'QA'];
export const leads = ['ADMIN', 'LEAD'];
export const roles = [...operators, 'COORD'];
export const id = state => state.next++;
export const publicUser = ({ password, ...user }) => user;
export function requireThat(condition, message, status = 422) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
export function find(list, key, message = 'Record not found') {
  const result = list.find(item => item.id === Number(key));
  requireThat(result, message, 404);
  return result;
}
export function text(value, label, max = 300, optional = false) {
  requireThat(typeof value === 'string' && (optional || value.trim()) && value.length <= max, label + ' is invalid');
  return value.trim();
}
export function hours(value, name, min = 0, max = 10000) {
  requireThat(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max, name + ' is invalid');
  return Math.round(value * 100) / 100;
}
export function choice(value, options, name) {
  requireThat(options.includes(value), name + ' is invalid');
  return value;
}
export function link(list, value) {
  return value == null ? null : find(list, value).id;
}
export function audit(state, user, action, ticketId = null, sprintId = null, detail = '') {
  state.audit.push({ id: id(state), userId: user?.id ?? null, actor: user?.name ?? 'System', action, at: now(), ticketId, sprintId, detail });
}
export function notify(state, userId, message, ticketId = null) {
  state.notifications.push({ id: id(state), userId, message, ticketId, at: now(), read: false });
}
export function ticket(state, ticketId) {
  return find(state.tickets.filter(t => !t.deleted), ticketId, 'Ticket not found');
}
export function mutable(state, t) {
  requireThat(!state.sprints.find(s => s.id === t.sprintId)?.seal, 'This sprint is sealed');
  return t;
}
export function version(t, expected) {
  requireThat(t.version === expected, 'This ticket changed. Refresh and try again.', 409);
}
export function cancelApprovals(state, t, reason, except = null) {
  for (const req of state.approvals) {
    if (req.ticketId === t.id && req.status === 'PENDING' && req.id !== except) {
      Object.assign(req, { status: 'CANCELED', reason, decidedAt: now() });
      notify(state, req.requesterId, t.key + ' review canceled: ' + reason, t.id);
    }
  }
}
export const logged = t => Math.round(t.logs.reduce((sum, log) => sum + (log.carried ? 0 : log.hours), 0) * 100) / 100;
export const pending = state => state.approvals.filter(a => a.status === 'PENDING');
export function safeTicket(t) {
  return { ...t, attachments: t.attachments.map(({ storage, ...file }) => file), logged: logged(t) };
}
export function metrics(tickets, approvals) {
  const counts = Object.fromEntries(statuses.map(status => [status, tickets.filter(t => t.status === status).length]));
  const total = field => Math.round(tickets.reduce((sum, t) => sum + field(t), 0) * 100) / 100;
  return {
    counts, total: tickets.length, done: counts.DONE, completion: tickets.length ? Math.round(counts.DONE / tickets.length * 100) : null,
    planned: total(t => t.estimate), logged: total(logged), remaining: total(t => t.status === 'DONE' ? 0 : remaining(t.estimate, logged(t))),
    carry: tickets.filter(t => t.originSprintId != null).length,
    pending: approvals.filter(a => tickets.some(t => t.id === a.ticketId)).length
  };
}
export function filteredAudit(state, query) {
  const { userId, action, ticketId, from, to, sprintId } = query;
  for (const date of [from, to].filter(Boolean)) requireThat(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)), 'Invalid audit date');
  return state.audit.filter(a => (!userId || a.userId === Number(userId)) && (!ticketId || a.ticketId === Number(ticketId))
    && (!sprintId || a.sprintId === Number(sprintId)) && (!action || a.action === action)
    && (!from || a.at.slice(0, 10) >= from) && (!to || a.at.slice(0, 10) <= to)).reverse();
}
export function sprints(state) {
  return [...state.sprints].sort((a, b) => a.start.localeCompare(b.start)).map(({ seal, closedTickets, closedEvents, ...s }) => ({
    ...s, sealed: Boolean(seal), digest: seal?.digest, metrics: s.summary ?? metrics(state.tickets.filter(t => !t.deleted && t.sprintId === s.id), pending(state))
  }));
}
export function githubStatus(state) {
  if (!state.github) return null;
  const { owner, repo, lastSync, error } = state.github;
  return { owner, repo, lastSync, error };
}
export function contributions(state) {
  const active = state.tickets.filter(t => !t.deleted);
  return state.users.map(user => ({
    id: user.id, name: user.name, role: user.role, github: user.github,
    assigned: active.filter(t => t.assigneeId === user.id).length,
    done: active.filter(t => t.assigneeId === user.id && t.status === 'DONE').length,
    hours: Math.round(state.tickets.flatMap(t => t.logs).filter(l => l.userId === user.id).reduce((sum, l) => sum + l.hours, 0) * 100) / 100,
    commits: state.events.filter(e => e.userId === user.id && e.ticketId && e.kind === 'commit').length,
    prs: state.events.filter(e => e.userId === user.id && e.ticketId && e.kind === 'pr').length,
    reviews: state.approvals.filter(a => a.decidedBy === user.id).length
  }));
}
export function overview(state) {
  const active = state.sprints.find(s => s.status === 'ACTIVE');
  const tickets = state.tickets.filter(t => !t.deleted && (active ? t.sprintId === active.id : true));
  return { ...metrics(tickets, pending(state)), active: active?.id ?? null, at: now(), github: githubStatus(state),
    risks: state.alerts, reviews: pending(state).filter(a => tickets.some(t => t.id === a.ticketId)) };
}
export function capture(state, sprint) {
  const tickets = state.tickets.filter(t => t.sprintId === sprint.id || sprint.closedTickets?.some(ct => ct.id === t.id));
  const snapshot = canonical({ sprint, tickets: sprint.closedTickets ?? tickets, audit: state.audit.filter(a => a.sprintId === sprint.id),
    events: sprint.closedEvents ?? state.events.filter(e => tickets.some(t => t.id === e.ticketId)),
    approvals: state.approvals.filter(a => a.sprintId === sprint.id) });
  return { snapshot, digest: hash(snapshot), at: now() };
}
