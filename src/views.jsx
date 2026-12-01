import React,{useState,useEffect} from 'react';
import {Badge,Empty,Form,Table,field,required,number,dropdown,selectOptions,opt,fmt,name,item,labels} from './ui.jsx';
import {permitted} from './tickets.jsx';

export function Sprints({d,modal,read,mutate,run,open}) {
  const lead=permitted(d.me.role);
  const create=()=>modal('Create sprint',close=><Form action="Create sprint" fields={[
    required('name','Sprint name'),required('goal','Goal',{type:'textarea'}),required('start','Planned start',{type:'date'}),
    required('end','Planned end',{type:'date'}),number('capacity','Capacity (hours)')
  ]} submit={async b=>{await mutate('/sprints',b);close();}}/>);
  return <><div className="toolbar">{lead&&<button className="primary" onClick={create}>+ Create sprint</button>}</div>
    {!d.sprints.length&&<div className="panel"><Empty>No sprints planned. A lead can create the first sprint.</Empty></div>}
    {d.sprints.map(s=><article className="panel sprint" key={s.id}>
      <div className="panel-head"><div><h2>{s.name}</h2><small>{s.start} → {s.end} · {s.capacity} h capacity</small></div><Badge tone={s.status}>{s.sealed?'SEALED':s.status}</Badge></div>
      <p>{s.goal}</p><progress aria-label={s.name+' completion'} value={s.metrics.done} max={Math.max(1,s.metrics.total)}/>
      <p className="muted">{s.metrics.completion===null?'Completion N/A':s.metrics.done+' / '+s.metrics.total+' delivered'} · {s.metrics.planned} h planned · {s.metrics.logged} h logged · {s.metrics.remaining} h remaining · {s.carried??s.metrics.carry} carry-over · {s.metrics.pending} pending at reporting time</p>
      {s.delivery&&<p className="multiline">{s.delivery}</p>}
      {s.retrospective&&<div className="properties">{[['Went well','well'],['Improvements','improvements'],['Action items','actions']].map(([label,k])=><div key={k}><b>{label}</b><p className="multiline">{s.retrospective[k]}</p></div>)}</div>}
      <div className="actions">
        <button onClick={()=>modal(s.name+' tickets',()=><SprintRecords sprint={s} read={read} open={open} d={d}/>)}>View tickets</button>
        {lead&&s.status==='PLANNED'&&!d.overview.active&&<button onClick={()=>run('/sprints/'+s.id+'/start',{})}>Start sprint</button>}
        {lead&&s.status==='ACTIVE'&&<button onClick={()=>modal('Close '+s.name,close=><Form action="Close sprint" fields={[
          field('delivery','Delivery summary',{type:'textarea'}),dropdown('destinationId','Incomplete work destination',selectOptions(d.sprints.filter(p=>p.status==='PLANNED'&&p.start>=s.start)),null,{numeric:true,placeholder:'Backlog'})
        ]} submit={async b=>{await mutate('/sprints/'+s.id+'/close',b);close();}}/>)}>Close sprint</button>}
        {lead&&s.status==='CLOSED'&&!s.sealed&&<><button onClick={()=>modal('Sprint retrospective',close=><Form fields={[
          required('well','Went well',{type:'textarea',value:s.retrospective?.well}),required('improvements','Improvements',{type:'textarea',value:s.retrospective?.improvements}),
          required('actions','Action items',{type:'textarea',value:s.retrospective?.actions})
        ]} submit={async b=>{await mutate('/sprints/'+s.id+'/retrospective',b,'PUT');close();}}/>)}>Record retrospective</button>
        <button onClick={()=>{if(confirm('Seal this sprint and lock its records?'))run('/sprints/'+s.id+'/seal',{});}}>Seal sprint</button></>}
        {s.sealed&&<button onClick={()=>run('/sprints/'+s.id+'/verify-seal',undefined,'GET',r=>r.valid?'Sprint seal verified':'Sprint seal failed verification')}>Verify seal</button>}
      </div></article>)}</>;
}
function SprintRecords({sprint,read,d}) {
  const [rows,setRows]=useState([]);
  const [error,setError]=useState('');
  useEffect(()=>{read('/sprints/'+sprint.id+'/tickets').then(setRows).catch(e=>setError(e.message));},[sprint.id]);
  return error?<p role="alert" className="error">{error}</p>:<Table rows={rows} columns={[
    ['Ticket',t=>t.key+' · '+t.title],['Status',t=>labels[t.status]],['Assigned',t=>name(d,t.assigneeId)],['Estimate','estimate'],['Logged','logged']
  ]}/>;
}

export function Team({d,modal,mutate,run}) {
  const [invite,setInvite]=useState(null);
  const lead=permitted(d.me.role);
  const objectForm=(path,title,fields,record)=>modal(title,close=><Form fields={fields} submit={async b=>{await mutate(path+(record?'/'+record.id:''),b,record?'PATCH':'POST');close();}}/>);
  const dirFields=(r={})=>[required('name','Name',{value:r.name}),field('description','Description',{type:'textarea',value:r.description})];
  const team=r=>objectForm('/teams',r?'Edit team':'Create team',[...dirFields(r),dropdown('members','Members (select one or more)',selectOptions(d.users),r?.members,{multiple:true})],r);
  const project=r=>objectForm('/workspace-projects',r?'Edit project':'Register project',[...dirFields(r),required('key','Project key',{value:r?.key}),
    dropdown('teamId','Team',selectOptions(d.teams),r?.teamId,{numeric:true,required:true})],r);
  const epic=r=>objectForm('/epics',r?'Edit epic':'Create epic',dirFields(r),r);
  return <>
    <article className="panel"><div className="panel-head"><h2>Member directory</h2>{lead&&<button className="primary" onClick={()=>modal('Generate invitation',close=><Form action="Generate link" fields={[
      dropdown('role','Workspace role',['DEV','QA','LEAD','COORD'].map(r=>opt(r,r)),'DEV',{empty:false})
    ]} submit={async b=>{const result=await mutate('/invitations',b);setInvite({...result,url:location.origin+result.path});close();}}/>)}>+ Invite member</button>}</div>
    {invite&&<div className="invite-result"><label>Single-use invitation link<input readOnly value={invite.url} onFocus={e=>e.target.select()}/></label>
      <button onClick={async()=>{try{await navigator.clipboard.writeText(invite.url);setInvite({...invite,copied:true});}catch{document.querySelector('.invite-result input')?.select();}}}>{invite.copied?'Copied':'Copy link'}</button>
      <a href={invite.url} target="_blank" rel="noopener noreferrer">Open in new tab ↗</a><small>Expires {fmt(invite.expires)}. Use incognito to keep your demo sessions separate.</small></div>}
    <Table rows={d.users} columns={[[ 'Name','name'],['Role','role'],['GitHub','github'],['Account',u=>u.active?'Active':'Disabled'],...(d.me.role==='ADMIN'?[['Manage',u=>u.id!==d.me.id?<button onClick={()=>run('/users/'+u.id,{active:!u.active},'PATCH')}>{u.active?'Disable':'Enable'}</button>:'—']]:[])]}/></article>
    <div className="split">
      <article className="panel"><div className="panel-head"><h2>Teams</h2>{lead&&<button onClick={()=>team()}>Create team</button>}</div>
        <Table rows={d.teams} onRow={lead?team:undefined} columns={[[ 'Name','name'],['Description','description'],['Members',t=>t.members.map(u=>name(d,u)).join(', ')||'—']]}/></article>
      <article className="panel"><div className="panel-head"><h2>Projects</h2>{lead&&<button onClick={()=>project()}>Register project</button>}</div>
        <Table rows={d.projects} onRow={lead?project:undefined} columns={[[ 'Key','key'],['Name','name'],['Team',p=>item(d.teams,p.teamId)?.name??'—']]}/></article>
      <article className="panel"><div className="panel-head"><h2>Epics</h2>{lead&&<button onClick={()=>epic()}>Create epic</button>}</div>
        <Table rows={d.epics} onRow={lead?epic:undefined} columns={[[ 'Name','name'],['Description','description']]}/></article>
    </div></>;
}

export function Github({d,mutate,run,read,revision}) {
  const g=d.overview.github;
  const [events,setEvents]=useState([]);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    read('/github/events').then(rows=>{if(active){setEvents(rows);setError('');}}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[revision,read]);
  return <><div className="split"><article className="panel"><div className="panel-head"><h2>Shared GitHub repository</h2><Badge>{g?'Configured':'Not configured'}</Badge></div>
    <p>Use a fine-grained personal access token limited to the selected repository, with Contents and Pull requests set to Read-only.</p>
    <Form action="Save connection" fields={[required('owner','Repository owner',{value:g?.owner}),required('repo','Repository name',{value:g?.repo}),
      required('token','Fine-grained GitHub PAT',{type:'password',placeholder:'github_pat_…',autoComplete:'off'})
    ]} submit={async(b,form)=>{await mutate('/github/config',b);document.querySelector('input[name=token]').value='';}}/></article>
    <article className="panel"><div className="panel-head"><h2>Repository sync</h2></div><p>Polling runs every five minutes. Include an AgileFlow ticket key such as AF-12 in a commit message, PR title, or PR branch.</p>
      <p>Last successful sync · {fmt(g?.lastSync)}</p>{g?.error&&<p className="error">{g.error}</p>}
      <button disabled={!g} className="primary" onClick={()=>run('/github/sync',{},'POST',r=>r.added+' new repository records synced')}>Sync now</button>
    </article></div>
    <article className="panel"><div className="panel-head"><h2>Repository activity</h2><Badge>{events.length}</Badge></div>
      {error?<p role="alert" className="error">{error}</p>:<Table rows={events} columns={[[ 'Evidence',e=><a href={e.url} target="_blank" rel="noreferrer">{e.title}</a>],
        ['Repository','repo'],['Type',e=>e.kind==='pr'?'Pull request':'Commit'],['Author','author'],['Ticket',e=>item(d.tickets,e.ticketId)?.key??'Unlinked'],['Updated',e=>fmt(e.at)]]}/>}</article></>;
}

export function Governance({d,modal,mutate,run,formal=false}) {
  const eligible=['DEV','QA','LEAD'].includes(d.me.role);
  const coord=d.me.role==='COORD';
  const make=()=>modal('Submit proposal',close=><Form action="Submit proposal" fields={[
    required('title','Proposal title'),required('description','Change and rationale',{type:'textarea'}),
    dropdown('type','Type',['GENERAL','TASK','DESIGN','SCOPE','DEADLINE'].map(x=>opt(x,x)),'GENERAL',{empty:false}),
    number('feasibility','Technical feasibility (0–100)',80,100,1),number('resources','Resource availability (0–100)',70,100,1),number('time','Time feasibility (0–100)',90,100,1)
  ]} submit={async b=>{await mutate('/proposals',b);close();}}/>);
  const decide=(p,formal)=>modal(formal?'Record formal decision':'Cast your vote',close=><Form fields={[
    dropdown('decision','Decision',[opt('Approve','approve'),opt('Reject','reject')],null,{required:true}),
    field('reason','Reason',{type:'textarea',required:formal})
  ]} submit={async b=>{await mutate('/proposals/'+p.id+(formal?'/decision':'/votes'),{approve:b.decision==='approve',reason:b.reason});close();}}/>);
  const proposals=d.proposals.filter(p=>!formal||['SCOPE','DEADLINE'].includes(p.type));
  return <><div className="toolbar">{eligible&&!formal&&<button className="primary" onClick={make}>+ Submit proposal</button>}
    <button onClick={()=>run('/ledger/verify',undefined,'GET',r=>r.valid?'Ledger verified · '+r.entries+' entries':'Ledger verification failed')}>Verify ledger</button></div>
    {!proposals.length&&<article className="panel"><Empty>No proposals in this view.</Empty></article>}
    {proposals.map(p=><article className="panel" key={p.id}><div className="panel-head"><div><h2>{p.title}</h2><small>{p.type} · {name(d,p.proposerId)} · {fmt(p.at)}</small></div><Badge tone={p.status}>{p.status}</Badge></div>
      <p className="multiline">{p.description}</p><div className="properties">{[['Feasibility',p.feasibility],['Resources',p.resources],['Time',p.time],['Approval',p.result.approval.toFixed(1)+'%'],['Weighted score',p.result.score.toFixed(2)],
        ['Quorum',p.result.cast+' / '+p.result.eligible+' weight'],['Approval weight',p.result.approve],['Rejection weight',p.result.reject],['Formal decision',p.formal?(p.formal.approve?'Approved':'Rejected')+(p.formal.reason?' · '+p.formal.reason:''):['SCOPE','DEADLINE'].includes(p.type)?'Awaiting coordinator':'Not required']].map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div>
      <details><summary>Votes and attestations</summary><Table rows={p.votes} columns={[[ 'Voter',v=>name(d,v.userId)],['Role','role'],['Weight',v=>v.weight/10],['Decision',v=>v.approve?'Approve':'Reject'],['Reason','reason'],['Time',v=>fmt(v.at)],['Attestation',v=><code title={v.signature}>{v.signature.slice(0,12)}…</code>]]}/></details>
      <div className="actions"><button onClick={()=>run('/proposals/'+p.id+'/votes/verify',undefined,'GET',r=>r.valid?'Vote attestations verified':'Vote attestation verification failed')}>Verify votes</button>
      {p.status==='PENDING'&&eligible&&p.eligible.some(v=>v.userId===d.me.id)&&!p.votes.some(v=>v.userId===d.me.id)&&<button className="primary" onClick={()=>decide(p,false)}>Vote</button>}
      {p.status==='PENDING'&&p.proposerId===d.me.id&&<button onClick={()=>{if(confirm('Withdraw this proposal?'))run('/proposals/'+p.id+'/withdraw',{});}}>Withdraw</button>}
      {formal&&coord&&p.status==='PENDING'&&!p.formal&&<button className="primary" onClick={()=>decide(p,true)}>Record formal decision</button>}</div>
    </article>)}</>;
}

export function Contributions({d,download}) {
  return <><div className="toolbar"><button onClick={()=>download('/reports/contribution.csv')}>Download CSV</button></div>
    <div className="panel"><div className="panel-head"><h2>Contribution summary</h2></div><p className="muted">Repository counts show linked evidence. Logged hours are shown separately.</p>
    <Table rows={d.contributions} columns={[[ 'Member','name'],['Role','role'],['Assigned','assigned'],['Done','done'],['Hours','hours'],['Linked commits','commits'],['Linked PRs','prs'],['Reviews decided','reviews']]}/></div></>;
}
export function Audit({d,read,download,revision,coordinator,open}) {
  const [filters,setFilters]=useState({});
  const [group,setGroup]=useState('none');
  const [rows,setRows]=useState([]);
  const [error,setError]=useState('');
  const query=new URLSearchParams(Object.entries(filters).filter(([,v])=>v!==''&&v!==null)).toString();
  useEffect(()=>{
    let active=true;
    read((coordinator?'/coordinator/audit':'/audit')+'?'+query).then(r=>{if(active){setRows(r);setError('');}}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[query,revision,coordinator]);
  const buckets=Map.groupBy(rows,a=>group==='hour'?a.at.slice(0,13)+':00 UTC':group==='day'?a.at.slice(0,10):group==='sprint'?item(d.sprints,a.sprintId)?.name||'No sprint':'Activity');
  return <><div className="panel"><div className="panel-head"><h2>Filter activity</h2></div><Form compact action="Apply filters" fields={[
    dropdown('userId','Member',selectOptions(d.users),null,{numeric:true,placeholder:'All members'}),field('action','Action code'),
    dropdown('ticketId','Ticket',d.tickets.map(t=>opt(t.key+' · '+t.title,t.id)),null,{numeric:true,placeholder:'All tickets'}),
    dropdown('sprintId','Sprint',selectOptions(d.sprints),null,{numeric:true,placeholder:'All sprints'}),
    field('from','From date',{type:'date'}),field('to','Through date',{type:'date'})
  ]} submit={async b=>setFilters(b)}/><div className="toolbar audit-tools"><label>Group by <select value={group} onChange={e=>setGroup(e.target.value)}><option value="none">None</option><option value="hour">Hour</option><option value="day">Day</option><option value="sprint">Sprint</option></select></label>
    {coordinator&&<><button onClick={()=>download('/reports/audit.csv?'+query)}>Download CSV</button><button onClick={()=>download('/reports/audit.pdf?'+query)}>Download PDF</button></>}</div></div>
    {error&&<p role="alert" className="error">{error}</p>}
    {!rows.length&&<Empty>No matching activity.</Empty>}
    {[...buckets].map(([label,records])=><article className="panel" key={label}><div className="panel-head"><h2>{label}</h2><Badge>{records.length}</Badge></div>
      <Table rows={records} columns={[[ 'Time',a=>fmt(a.at)],['Actor','actor'],['Action','action'],['Ticket',a=>a.ticketId?<button className="link" onClick={()=>open(a.ticketId)}>{'AF-'+a.ticketId}</button>:'—'],['Detail','detail']]}/></article>)}</>;
}
export function Activity({d,run,open}) {
  return <article className="panel"><div className="panel-head"><h2>Notifications</h2><button onClick={()=>run('/notifications/read',{})}>Mark all read</button></div>
    {d.notifications.length?<ul className="plain">{d.notifications.map(n=><li key={n.id}>{n.ticketId?<button className="link" onClick={()=>open(n.ticketId)}>{n.message}</button>:n.message}
      <span>{n.read?'':'Unread · '}{fmt(n.at)}</span></li>)}</ul>:<Empty>No notifications yet.</Empty>}</article>;
}
