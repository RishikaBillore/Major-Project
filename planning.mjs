import { now, hash, remaining, weights, evaluate, signVote, addLedger, verifyLedger } from './domain.mjs';
import { id, find, text, choice, hours, audit, requireThat, leads, operators, metrics, logged, pending, sprints, capture, cancelApprovals, safeTicket } from './workspace.mjs';

export function planningRoutes(read, write, store) {
  read('/teams', s => s.teams);
  read('/workspace-projects', s => s.projects);
  read('/epics', s => s.epics);
  for (const [path, key] of [['/teams', 'teams'], ['/workspace-projects', 'projects'], ['/epics', 'epics']]) {
    const save = (s, q) => {
      const entry = q.params.id ? find(s[key], q.params.id) : { id: id(s) };
      entry.name = text(q.body.name, 'Name', 100);
      entry.description = text(q.body.description ?? '', 'Description', 3000, true);
      if (key === 'teams') {
        requireThat(Array.isArray(q.body.members), 'Select members');
        entry.members = [...new Set(q.body.members.map(u => find(s.users, u).id))];
      }
      if (key === 'projects') {
        const projectKey = text(q.body.key, 'Project key', 12).toUpperCase();
        requireThat(/^[A-Z][A-Z0-9]*$/.test(projectKey) && !s.projects.some(p => p.key === projectKey && p.id !== entry.id), 'Project key is invalid or already used');
        entry.key = projectKey;
        entry.teamId = find(s.teams, q.body.teamId).id;
      }
      if (!q.params.id) s[key].push(entry);
      audit(s, q.user, key.toUpperCase() + '_SAVED', null, null, entry.name);
      return entry;
    };
    write('post', path, leads, save);
    write('patch', path + '/:id', leads, save);
  }
  read('/sprints', sprints);
  read('/sprints/:id/tickets', (s, q) => {
    const sprint = find(s.sprints, q.params.id);
    return (sprint.closedTickets ?? s.tickets.filter(t => !t.deleted && t.sprintId === sprint.id)).map(safeTicket);
  });
  write('post', '/sprints', leads, (s, q) => {
    const { start, end } = q.body;
    const valid = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    requireThat(valid(start) && valid(end) && end >= start, 'Choose valid planned dates');
    const sprint = { id: id(s), name: text(q.body.name, 'Name', 100), goal: text(q.body.goal, 'Goal', 2000), start, end,
      capacity: hours(q.body.capacity, 'Capacity'), status: 'PLANNED' };
    s.sprints.push(sprint);
    audit(s, q.user, 'SPRINT_CREATED', null, sprint.id, sprint.name);
    return sprint;
  });
  write('post', '/sprints/:id/start', leads, (s, q) => {
    const sprint = find(s.sprints, q.params.id);
    requireThat(sprint.status === 'PLANNED' && !s.sprints.some(p => p.status === 'ACTIVE'), 'Start a planned sprint when no other sprint is active');
    Object.assign(sprint, { status: 'ACTIVE', startedAt: now() });
    audit(s, q.user, 'SPRINT_STARTED', null, sprint.id);
  });
  write('post', '/sprints/:id/close', leads, (s, q) => {
    const sprint = find(s.sprints, q.params.id);
    requireThat(sprint.status === 'ACTIVE', 'Only an active sprint can close');
    requireThat('destinationId' in q.body, 'Choose a carry-over destination');
    const next = q.body.destinationId === null ? null : find(s.sprints.filter(p => p.status === 'PLANNED' && p.start >= sprint.start), q.body.destinationId).id;
    const tickets = s.tickets.filter(t => !t.deleted && t.sprintId === sprint.id);
    sprint.summary = metrics(tickets, pending(s));
    sprint.closedTickets = structuredClone(tickets);
    sprint.closedEvents = structuredClone(s.events.filter(e => tickets.some(t => t.id === e.ticketId)));
    for (const t of tickets) {
      cancelApprovals(s, t, 'Sprint closed');
      if (t.status === 'DONE') continue;
      t.originSprintId ??= sprint.id;
      t.estimate = remaining(t.estimate, logged(t));
      for (const log of t.logs) log.carried = true;
      t.sprintId = next;
      t.version++;
      t.updatedAt = now();
      t.history.push({ action: 'CARRIED_OVER', detail: t.estimate + ' h remaining', actor: q.user.name, at: t.updatedAt });
      audit(s, q.user, 'TICKET_CARRIED', t.id, sprint.id, t.estimate + ' h remaining');
    }
    Object.assign(sprint, { status: 'CLOSED', closedAt: now(), destinationId: next,
      delivery: text(q.body.delivery ?? '', 'Delivery summary', 4000, true), carried: tickets.filter(t => t.status !== 'DONE').length });
    audit(s, q.user, 'SPRINT_CLOSED', null, sprint.id, sprint.carried + ' tickets carried over');
  });
  read('/sprints/:id/retrospective', (s, q) => find(s.sprints, q.params.id).retrospective ?? null);
  write('put', '/sprints/:id/retrospective', leads, (s, q) => {
    const sprint = find(s.sprints, q.params.id);
    requireThat(sprint.status === 'CLOSED' && !sprint.seal, 'Retrospectives require an unsealed closed sprint');
    sprint.retrospective = Object.fromEntries(['well', 'improvements', 'actions'].map(k => [k, text(q.body[k], k, 4000)]));
    audit(s, q.user, 'RETROSPECTIVE_SAVED', null, sprint.id);
    return sprint.retrospective;
  });
  write('post', '/sprints/:id/seal', leads, (s, q) => {
    const sprint = find(s.sprints, q.params.id);
    requireThat(sprint.status === 'CLOSED' && !sprint.seal, 'Seal an unsealed closed sprint');
    audit(s, q.user, 'SPRINT_SEALED', null, sprint.id);
    sprint.seal = capture(s, sprint);
    return { digest: sprint.seal.digest };
  });
  read('/sprints/:id/verify-seal', (s, q) => {
    const seal = find(s.sprints, q.params.id).seal;
    requireThat(seal, 'Sprint is not sealed');
    return { valid: hash(seal.snapshot) === seal.digest, digest: seal.digest, at: seal.at };
  });
  const proposalView = p => ({ ...p, result: { ...evaluate(p), status: p.status } });
  read('/proposals', s => s.proposals.map(proposalView));
  write('post', '/proposals', ['DEV', 'QA', 'LEAD'], (s, q) => {
    const p = { id: id(s), proposerId: q.user.id, title: text(q.body.title, 'Title', 150), description: text(q.body.description, 'Description', 4000),
      type: choice(q.body.type, ['GENERAL', 'TASK', 'DESIGN', 'SCOPE', 'DEADLINE'], 'Type'), at: now(), status: 'PENDING', votes: [],
      eligible: s.users.filter(u => u.active && u.id !== q.user.id && Object.hasOwn(weights, u.role)).map(u => ({ userId: u.id, role: u.role, weight: weights[u.role] })) };
    for (const field of ['feasibility', 'resources', 'time']) {
      requireThat(Number.isInteger(q.body[field]), 'Proposal scores must be integers');
      p[field] = hours(q.body[field], field, 0, 100);
    }
    s.proposals.push(p);
    addLedger(s.ledger, { action: 'CREATED', proposal: p.id, data: structuredClone(p) });
    audit(s, q.user, 'PROPOSAL_CREATED', null, null, p.title);
    return proposalView(p);
  });
  for (const formal of [false, true]) {
    write('post', '/proposals/:id/' + (formal ? 'decision' : 'votes'), formal ? ['COORD'] : ['DEV', 'QA', 'LEAD'], (s, q) => {
      const p = find(s.proposals, q.params.id);
      requireThat(p.status === 'PENDING', 'Proposal is already resolved', 409);
      requireThat(typeof q.body.approve === 'boolean', 'Choose approve or reject');
      const record = { userId: q.user.id, at: now(), approve: q.body.approve,
        reason: text(q.body.reason ?? '', 'Reason', 1000, !formal) };
      if (formal) {
        requireThat(['SCOPE', 'DEADLINE'].includes(p.type), 'This proposal does not need coordinator sign-off');
        requireThat(!p.formal, 'Coordinator already decided', 409);
        Object.assign(record, { role: 'COORD', weight: 0 });
        p.formal = record;
      } else {
        const voter = p.eligible.find(v => v.userId === q.user.id);
        requireThat(voter, 'You are not an eligible voter', 403);
        requireThat(!p.votes.some(v => v.userId === q.user.id), 'You already voted', 409);
        Object.assign(record, { role: voter.role, weight: voter.weight });
        p.votes.push(record);
      }
      record.signature = signVote(p.id, record, store.keys.vote);
      p.status = evaluate(p).status;
      const action = formal ? 'FORMAL_DECISION' : 'VOTE_CAST';
      addLedger(s.ledger, { action, proposal: p.id, data: record, status: p.status });
      audit(s, q.user, action, null, null, p.title);
      return proposalView(p);
    });
  }
  write('post', '/proposals/:id/withdraw', operators, (s, q) => {
    const p = find(s.proposals, q.params.id);
    requireThat(p.proposerId === q.user.id, 'Only the proposer can withdraw', 403);
    requireThat(p.status === 'PENDING', 'Proposal is already resolved', 409);
    p.status = 'WITHDRAWN';
    addLedger(s.ledger, { action: p.status, proposal: p.id, at: now(), userId: q.user.id });
    audit(s, q.user, 'PROPOSAL_WITHDRAWN', null, null, p.title);
  });
  read('/proposals/:id/votes/verify', (s, q) => {
    const p = find(s.proposals, q.params.id);
    return { valid: [...p.votes, ...(p.formal ? [p.formal] : [])].every(v => v.signature === signVote(p.id, v, store.keys.vote)) };
  });
  read('/ledger/verify', s => ({ valid: verifyLedger(s.ledger), entries: s.ledger.length }));
}
