import { writeFileSync, unlinkSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import { now, statuses } from './domain.mjs';
import { id, find, text, hours, choice, link, audit, notify, ticket, mutable, version, cancelApprovals, requireThat, safeTicket, operators, leads } from './workspace.mjs';

const priority = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const moves = { TODO: ['IN_PROGRESS'], IN_PROGRESS: ['REVIEW'], REVIEW: ['IN_PROGRESS', 'DONE'], DONE: [] };

function edit(state, t, data) {
  for (const field of ['title', 'description', 'priority', 'estimate', 'assigneeId', 'reviewerId', 'sprintId', 'epicId']) {
    if (!(field in data)) continue;
    const value = data[field];
    if (field === 'title' || field === 'description') t[field] = text(value, field, field === 'title' ? 150 : 8000, field === 'description');
    if (field === 'estimate') t.estimate = hours(value, 'Estimate');
    if (field === 'priority') t.priority = choice(value, priority, 'Priority');
    if (['assigneeId', 'reviewerId'].includes(field)) t[field] = link(state.users.filter(u => operators.includes(u.role) && u.active), value);
    if (field === 'epicId') t.epicId = link(state.epics, value);
    if (field === 'sprintId' && value !== t.sprintId) {
      t.sprintId = link(state.sprints.filter(s => s.status !== 'CLOSED'), value);
    }
  }
}
function checkDone(state, t) {
  requireThat(t.subtasks.every(s => s.status === 'DONE'), 'Complete all subtasks first');
  requireThat(t.logs.length, 'Add a work log before completing this ticket');
  const config = state.github;
  requireThat(config && state.events.some(e => e.ticketId === t.id && e.repo.toLowerCase() === (config.owner + '/' + config.repo).toLowerCase()), 'Link GitHub evidence from the shared repository first');
}
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 } });
const allowed = {
  '.pdf': b => b.subarray(0, 5).toString() === '%PDF-',
  '.png': b => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  '.jpg': b => b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
  '.jpeg': b => allowed['.jpg'](b),
  '.txt': b => !b.includes(0) && !b.toString('utf8').includes('\uFFFD'),
  '.csv': b => allowed['.txt'](b),
  '.md': b => allowed['.txt'](b)
};
export function ticketRoutes(api, read, write, auth, store, publish) {
  read('/tickets', s => s.tickets.filter(t => !t.deleted).map(safeTicket), operators);
  read('/tickets/:id', (s, q) => ({ ...safeTicket(ticket(s, q.params.id)), events: s.events.filter(e => e.ticketId === Number(q.params.id)) }));
  write('post', '/tickets', operators, (s, q) => {
    const t = { id: id(s), description: '', priority: 'MEDIUM', status: 'TODO', estimate: 0, assigneeId: null, reviewerId: null, epicId: null,
      sprintId: null, originSprintId: null, version: 1, logs: [], subtasks: [], comments: [], attachments: [], history: [], updatedAt: now() };
    t.key = 'AF-' + t.id;
    if (!leads.includes(q.user.role)) requireThat(q.body.reviewerId == null && q.body.sprintId == null, 'Lead access required to assign reviewers or sprints', 403);
    edit(s, t, { ...q.body, title: q.body.title });
    s.tickets.push(t);
    audit(s, q.user, 'TICKET_CREATED', t.id, t.sprintId, t.title);
    if (t.assigneeId) notify(s, t.assigneeId, t.key + ' assigned to you', t.id);
    return safeTicket(t);
  });
  function change(s, q, t, action, detail = '', bump = false) {
    t.updatedAt = now();
    if (bump) t.version++;
    t.history.push({ action, detail, actor: q.user.name, at: t.updatedAt });
    audit(s, q.user, action, t.id, t.sprintId, detail);
  }
  write('patch', '/tickets/:id', operators, (s, q) => {
    const t = mutable(s, ticket(s, q.params.id));
    version(t, q.body.version);
    const { reviewerId, assigneeId, sprintId } = t;
    if ('reviewerId' in q.body && q.body.reviewerId !== reviewerId) requireThat(leads.includes(q.user.role), 'Lead access required to assign a reviewer', 403);
    if ('sprintId' in q.body && q.body.sprintId !== sprintId) requireThat(leads.includes(q.user.role), 'Lead access required to assign a sprint', 403);
    edit(s, t, q.body);
    cancelApprovals(s, t, reviewerId !== t.reviewerId ? 'Reviewer changed' : 'Ticket changed');
    if (assigneeId !== t.assigneeId && t.assigneeId) notify(s, t.assigneeId, t.key + ' assigned to you', t.id);
    change(s, q, t, 'TICKET_EDITED', Object.keys(q.body).filter(k => k !== 'version').join(', '), true);
    return safeTicket(t);
  });
  write('delete', '/tickets/:id', leads, (s, q) => {
    const t = mutable(s, ticket(s, q.params.id));
    version(t, q.body.version);
    t.deleted = true;
    cancelApprovals(s, t, 'Ticket deleted');
    change(s, q, t, 'TICKET_DELETED', '', true);
  });
  write('post', '/tickets/:id/move', operators, (s, q) => {
    const t = mutable(s, ticket(s, q.params.id));
    version(t, q.body.version);
    const to = choice(q.body.status, moves[t.status], 'Transition');
    if (to === 'DONE') checkDone(s, t);
    if (['REVIEW', 'DONE'].includes(to)) {
      requireThat(t.reviewerId && s.users.some(u => u.id === t.reviewerId && u.active), 'Assign an active reviewer first');
      requireThat(t.reviewerId !== q.user.id, 'The assigned reviewer cannot request their own approval');
      requireThat(!s.approvals.some(a => a.ticketId === t.id && a.status === 'PENDING'), 'A review is already pending', 409);
      const request = { id: id(s), ticketId: t.id, sprintId: t.sprintId, reviewerId: t.reviewerId, requesterId: q.user.id,
        from: t.status, to, version: t.version, status: 'PENDING', at: now() };
      s.approvals.push(request);
      notify(s, t.reviewerId, t.key + ' needs approval for ' + to.replace('_', ' '), t.id);
      change(s, q, t, 'REVIEW_REQUESTED', to);
      return request;
    }
    cancelApprovals(s, t, 'Alternate transition');
    t.status = to;
    change(s, q, t, 'TICKET_MOVED', to, true);
    return safeTicket(t);
  });
  read('/approvals', (s, q) => s.approvals.filter(a => a.reviewerId === q.user.id || a.requesterId === q.user.id || leads.includes(q.user.role)), operators);
  write('post', '/approvals/:id/decision', operators, (s, q) => {
    const a = find(s.approvals, q.params.id);
    requireThat(a.reviewerId === q.user.id, 'Only the assigned reviewer may decide', 403);
    requireThat(a.status === 'PENDING', 'Review already resolved', 409);
    const t = mutable(s, ticket(s, a.ticketId));
    version(t, a.version);
    requireThat(t.reviewerId === a.reviewerId && t.status === a.from && moves[t.status].includes(a.to), 'Stale review request', 409);
    requireThat(typeof q.body.approve === 'boolean', 'Choose approve or reject');
    const reason = text(q.body.reason ?? '', 'Reason', 1000, q.body.approve);
    if (q.body.approve && a.to === 'DONE') checkDone(s, t);
    Object.assign(a, { status: q.body.approve ? 'APPROVED' : 'REJECTED', decidedAt: now(), decidedBy: q.user.id, reason });
    if (q.body.approve) t.status = a.to;
    a.resultingStatus = t.status;
    change(s, q, t, 'REVIEW_' + a.status, a.to + (reason ? ' — ' + reason : ''), q.body.approve);
    notify(s, a.requesterId, t.key + ' review ' + a.status.toLowerCase(), t.id);
    return a;
  });
  read('/tickets/:id/subtasks', (s, q) => ticket(s, q.params.id).subtasks);
  write('post', '/tickets/:id/subtasks', operators, (s, q) => {
    const t = mutable(s, ticket(s, q.params.id));
    requireThat(t.status !== 'DONE', 'Completed tickets cannot receive new subtasks');
    const sub = { id: id(s), title: text(q.body.title, 'Title', 150), status: 'TODO', estimate: hours(q.body.estimate ?? 0, 'Estimate'),
      assigneeId: link(s.users.filter(u => operators.includes(u.role) && u.active), q.body.assigneeId) };
    t.subtasks.push(sub);
    change(s, q, t, 'SUBTASK_CREATED', sub.title);
    return sub;
  });
  write('patch', '/subtasks/:id', operators, (s, q) => {
    const t = mutable(s, ticket(s, s.tickets.find(t => t.subtasks.some(sub => sub.id === Number(q.params.id)))?.id));
    requireThat(t.status !== 'DONE', 'Completed ticket subtasks are locked');
    const sub = find(t.subtasks, q.params.id);
    if ('title' in q.body) sub.title = text(q.body.title, 'Title', 150);
    if ('status' in q.body) sub.status = choice(q.body.status, statuses, 'Status');
    if ('estimate' in q.body) sub.estimate = hours(q.body.estimate, 'Estimate');
    if ('assigneeId' in q.body) sub.assigneeId = link(s.users.filter(u => operators.includes(u.role) && u.active), q.body.assigneeId);
    change(s, q, t, 'SUBTASK_EDITED', sub.title);
    return sub;
  });
  const comment = (s, q) => {
    const t = mutable(s, ticket(s, q.params.id));
    const parent = q.params.parentId ? find(t.comments, q.params.parentId).id : null;
    const c = { id: id(s), userId: q.user.id, body: text(q.body.body, 'Comment', 4000), parent, at: now(), edits: [] };
    t.comments.push(c);
    change(s, q, t, 'COMMENT_ADDED');
    return c;
  };
  write('post', '/tickets/:id/comments', operators, comment);
  write('post', '/tickets/:id/comments/:parentId/replies', operators, comment);
  for (const method of ['patch', 'delete']) {
    write(method, '/comments/:id', operators, (s, q) => {
      const t = mutable(s, ticket(s, s.tickets.find(t => t.comments.some(c => c.id === Number(q.params.id)))?.id));
      const c = find(t.comments, q.params.id);
      requireThat(c.userId === q.user.id, 'Only the author may change this comment', 403);
      if (method === 'delete') {
        requireThat(!t.comments.some(reply => reply.parent === c.id), 'A comment with replies cannot be deleted');
        t.comments = t.comments.filter(item => item.id !== c.id);
      } else {
        const body = text(q.body.body, 'Comment', 4000);
        c.edits.push({ from: c.body, to: body, at: now() });
        c.body = body;
      }
      change(s, q, t, method === 'delete' ? 'COMMENT_DELETED' : 'COMMENT_EDITED');
    });
  }
  write('post', '/tickets/:id/worklogs', operators, (s, q) => {
    const t = mutable(s, ticket(s, q.params.id));
    const log = { id: id(s), userId: q.user.id, hours: hours(q.body.hours, 'Hours', .01, 24), note: text(q.body.note ?? '', 'Note', 1000, true), at: now(), sprintId: t.sprintId };
    t.logs.push(log);
    change(s, q, t, 'WORK_LOGGED', log.hours + ' h');
    return log;
  });
  read('/tickets/:id/attachments', (s, q) => safeTicket(ticket(s, q.params.id)).attachments);
  api.post('/tickets/:id/attachments', auth(operators), upload.single('file'), (q, r) => {
    const f = q.file;
    requireThat(f?.size, 'Select a file');
    const name = text(basename(f.originalname).replace(/[\x00-\x1f\x7f]/g, ''), 'Filename', 250);
    const extension = extname(name).toLowerCase();
    requireThat(Object.hasOwn(allowed, extension) && allowed[extension](f.buffer), 'Upload PDF, PNG, JPEG, TXT, CSV or Markdown files only');
    const storage = randomUUID();
    const path = join(store.directory, 'attachments', storage);
    writeFileSync(path, f.buffer, { flag: 'wx', mode: 0o600 });
    let result;
    try {
      result = store.update(s => {
        const t = mutable(s, ticket(s, q.params.id));
        const a = { id: id(s), name, size: f.size, storage, at: now(), userId: q.user.id };
        t.attachments.push(a);
        change(s, q, t, 'FILE_ATTACHED', name);
        return safeTicket(t).attachments.at(-1);
      });
    } catch (error) {
      unlinkSync(path);
      throw error;
    }
    publish();
    r.status(201).json(result);
  });
  api.get('/attachments/:id', auth(), (q, r) => {
    const state = store.get();
    const file = find(state.tickets.filter(t => !t.deleted).flatMap(t => t.attachments), q.params.id);
    requireThat(/^[0-9a-f-]{36}$/.test(file.storage), 'Attachment missing', 404);
    r.type('application/octet-stream').download(join(store.directory, 'attachments', file.storage), file.name);
  });
}
