import React, {useState,useEffect} from 'react';
import {Badge,Empty,Form,Table,field,required,number,dropdown,selectOptions,people,opt,fmt,name,item,statuses,labels} from './ui.jsx';

const priorities=['LOW','MEDIUM','HIGH','CRITICAL'];
export const permitted=role=>['ADMIN','LEAD'].includes(role);
export function ticketFields(d,t={}) {
  const lead=permitted(d.me.role);
  return [required('title','Summary',{value:t.title}),field('description','Description',{type:'textarea',value:t.description}),
    dropdown('priority','Priority',priorities.map(p=>opt(p,p)),t.priority||'MEDIUM',{empty:false}),
    number('estimate','Estimated hours',t.estimate??0),
    dropdown('assigneeId','Assignee',people(d),t.assigneeId,{numeric:true,placeholder:'Unassigned'}),
    ...(lead?[dropdown('reviewerId','Reviewer',people(d),t.reviewerId,{numeric:true,placeholder:'Unassigned'}),
      dropdown('sprintId','Sprint',selectOptions(d.sprints.filter(s=>s.status!=='CLOSED'||s.id===t.sprintId)),t.sprintId,{numeric:true,placeholder:'Backlog'})]:[]),
    dropdown('epicId','Epic',selectOptions(d.epics??[]),t.epicId,{numeric:true,placeholder:'No epic'})];
}
export function Tickets({d,mode,open,run}) {
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('');
  const [sprintFilter,setSprintFilter]=useState('');
  const [assignee,setAssignee]=useState('');
  const list=d.tickets.filter(t=>(mode!=='backlog'||t.sprintId===null)&&(mode!=='assigned'||t.assigneeId===d.me.id)
    && (!filter||t.status===filter) && (!sprintFilter || (sprintFilter==='backlog'?t.sprintId===null:t.sprintId===Number(sprintFilter)))
    && (!assignee || (assignee==='unassigned'?t.assigneeId===null:t.assigneeId===Number(assignee)))
    && (t.key+' '+t.title+' '+t.description).toLowerCase().includes(query.toLowerCase()));
  const move=(t,status)=>run('/tickets/'+t.id+'/move',{status,version:t.version});
  return <>
    <div className="toolbar"><input aria-label="Search tickets" placeholder="Search by key or summary…" value={query} onChange={e=>setQuery(e.target.value)}/>
      <select aria-label="Filter by status" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All statuses</option>{statuses.map(s=><option key={s} value={s}>{labels[s]}</option>)}</select>
      {mode!=='backlog'&&<select aria-label="Filter by sprint" value={sprintFilter} onChange={e=>setSprintFilter(e.target.value)}><option value="">All sprints</option><option value="backlog">Backlog</option>{d.sprints.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>}
      {mode!=='assigned'&&<select aria-label="Filter by assignee" value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">All assignees</option><option value="unassigned">Unassigned</option>{d.users.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select>}</div>
    {mode==='board'?<div className="board">{statuses.map((status,i)=><section className="lane" key={status} onDragOver={e=>e.preventDefault()}
      onDrop={e=>{e.preventDefault();const t=item(d.tickets,Number(e.dataTransfer.getData('text/plain')));if(t&&t.status!==status) move(t,status);}}>
      <div className="lane-head"><i className={'status-dot status-'+i}/><h2>{labels[status]}</h2><Badge>{list.filter(t=>t.status===status).length}</Badge></div>
      {list.filter(t=>t.status===status).map(t=><button className="ticket-card" draggable onDragStart={e=>e.dataTransfer.setData('text/plain',t.id)} key={t.id} onClick={()=>open(t.id)}>
        <div><b>{t.key}</b><Badge tone={t.priority}>{t.priority}</Badge></div><strong>{t.title}</strong>
        <div><span>{name(d,t.assigneeId)}</span><span>{t.estimate} h</span></div>
        {t.epicId&&<small>{item(d.epics,t.epicId)?.name}</small>}
      </button>)}
      {!list.some(t=>t.status===status)&&<Empty>No tickets</Empty>}
    </section>)}</div>:<Table onRow={t=>open(t.id)} rows={list} columns={[
      ['Ticket',t=>t.key+' · '+t.title],['Status',t=><Badge tone={t.status}>{labels[t.status]}</Badge>],
      ['Priority',t=><Badge tone={t.priority}>{t.priority}</Badge>],['Assignee',t=>name(d,t.assigneeId)],
      ['Reviewer',t=>name(d,t.reviewerId)],['Sprint',t=>item(d.sprints,t.sprintId)?.name??'Backlog'],['Estimate',t=>t.estimate+' h']
    ]}/>}
  </>;
}
export function TicketDetail({d,id,read,mutate,download,revision,readonly,onDelete}) {
  const [t,setT]=useState();
  const [err,setErr]=useState('');
  const [actionError,setActionError]=useState('');
  const [edit,setEdit]=useState(false);
  const [reply,setReply]=useState(null);
  const [editComment,setEditComment]=useState(null);
  const [subEdit,setSubEdit]=useState(null);
  const [tab,setTab]=useState('Details');
  useEffect(()=>{
    let live=true;
    read('/tickets/'+id).then(data=>{if(live){setT(data);setErr('');}}).catch(e=>{if(live)setErr(e.message);});
    return ()=>{live=false;};
  },[id,revision]);
  if(err) return <p role="alert" className="error">{err}</p>;
  if(!t) return <Empty>Loading ticket…</Empty>;
  const path='/tickets/'+id;
  const locked=readonly||item(d.sprints,t.sprintId)?.sealed;
  const next={TODO:['IN_PROGRESS'],IN_PROGRESS:['REVIEW'],REVIEW:['IN_PROGRESS','DONE'],DONE:[]};
  const change=async(url,body,method)=>{setActionError('');try{await mutate(url,body,method);}catch(e){setActionError(e.message);}};
  const renderComment=c=><div className="comment" key={c.id}>
    <div><b>{name(d,c.userId)}</b> <small>{fmt(c.at)}{c.edits.length?' · edited':''}</small></div>
    {editComment===c.id?<Form fields={[required('body','Edit comment',{type:'textarea',value:c.body})]} submit={async b=>{await mutate('/comments/'+c.id,b,'PATCH');setEditComment(null);}}/>:<p className="multiline">{c.body}</p>}
    {c.edits.length>0&&<details><summary>Edit history</summary>{c.edits.map((e,i)=><p key={i}>{fmt(e.at)} · {e.from} → {e.to}</p>)}</details>}
    {!locked&&<div className="actions"><button className="link" onClick={()=>setReply(reply===c.id?null:c.id)}>Reply</button>
      {c.userId===d.me.id&&<><button className="link" onClick={()=>setEditComment(editComment===c.id?null:c.id)}>Edit</button>
      {!t.comments.some(x=>x.parent===c.id)&&<button className="link danger" onClick={()=>change('/comments/'+c.id,{},'DELETE')}>Delete</button>}</>}</div>}
    {reply===c.id&&<Form action="Post reply" fields={[required('body','Reply',{type:'textarea'})]} submit={async b=>{await mutate(path+'/comments/'+c.id+'/replies',b);setReply(null);}}/>}
    {t.comments.filter(x=>x.parent===c.id).map(renderComment)}
  </div>;
  return <div>
    {actionError&&<p role="alert" className="error">{actionError}</p>}
    <div className="ticket-title"><span>{t.key}</span><h3>{t.title}</h3><Badge tone={t.status}>{labels[t.status]}</Badge><Badge tone={t.priority}>{t.priority}</Badge></div>
    <div className="tabs" aria-label="Ticket sections">{['Details','Discussion','Evidence','History'].map(label=><button key={label} className={tab===label?'selected':''} onClick={()=>setTab(label)}>{label}</button>)}</div>
    {tab==='Details'&&<>
      <p className="multiline">{t.description || 'No description.'}</p>
      <dl className="properties">{[['Assignee',name(d,t.assigneeId)],['Reviewer',name(d,t.reviewerId)],['Sprint',item(d.sprints,t.sprintId)?.name||'Backlog'],
        ['Epic',item(d.epics??[],t.epicId)?.name||'—'],['Estimate',t.estimate+' h'],['Logged this allocation',t.logged+' h'],
        ['Carried from',item(d.sprints,t.originSprintId)?.name||'—']].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {!locked&&<div className="actions">{next[t.status].map(s=><button key={s} onClick={()=>change(path+'/move',{status:s,version:t.version})}>{['REVIEW','DONE'].includes(s)?'Request '+labels[s]:'Move to '+labels[s]}</button>)}
        <button onClick={()=>setEdit(!edit)}>{edit?'Cancel edit':'Edit ticket'}</button>
        {permitted(d.me.role)&&<button className="danger" onClick={async()=>{if(confirm('Delete '+t.key+'?')){try{await mutate(path,{version:t.version},'DELETE');onDelete();}catch(e){setActionError(e.message);}}}}>Delete ticket</button>}</div>}
      {edit&&!locked&&<Form fields={ticketFields(d,t)} submit={async b=>{await mutate(path,{...b,version:t.version},'PATCH');setEdit(false);}}/>}
      <h3>Subtasks</h3>
      {t.subtasks.length?<ul className="plain">{t.subtasks.map(s=><li key={s.id}><div><b>{s.title}</b><small>{name(d,s.assigneeId)} · {s.estimate} h</small>
        {subEdit===s.id&&<Form fields={[required('title','Title',{value:s.title}),number('estimate','Estimated hours',s.estimate),
          dropdown('assigneeId','Assignee',people(d),s.assigneeId,{numeric:true}),dropdown('status','Status',statuses.map(x=>opt(labels[x],x)),s.status,{empty:false})]}
          submit={async b=>{await mutate('/subtasks/'+s.id,b,'PATCH');setSubEdit(null);}}/>}</div>
        <Badge tone={s.status}>{labels[s.status]}</Badge>{!locked&&t.status!=='DONE'&&<button className="link" onClick={()=>setSubEdit(subEdit===s.id?null:s.id)}>Edit subtask</button>}</li>)}</ul>:<Empty>No subtasks.</Empty>}
      {!locked&&t.status!=='DONE'&&<details><summary>Add subtask</summary><Form action="Add subtask" fields={[required('title','Subtask summary'),number('estimate','Estimated hours'),dropdown('assigneeId','Assignee',people(d),null,{numeric:true})]}
        submit={b=>mutate(path+'/subtasks',b)}/></details>}
    </>}
    {tab==='Discussion'&&<>{t.comments.filter(c=>!c.parent).map(renderComment)}{!t.comments.length&&<Empty>No comments yet.</Empty>}{!locked&&
      <Form key={t.comments.length} action="Post comment" fields={[required('body','Comment',{type:'textarea'})]} submit={b=>mutate(path+'/comments',b)}/>}</>}
    {tab==='Evidence'&&<>
      <h3>Work logs</h3><Table rows={t.logs} columns={[[ 'Member',l=>name(d,l.userId)],['Hours','hours'],['Note','note'],['Recorded',l=>fmt(l.at)],['Allocation',l=>l.carried?'Prior sprint':'Current']]}/>
      {!locked&&<details><summary>Log time</summary><Form action="Log work" fields={[number('hours','Hours',1,24,.01,.01),field('note','Work note')]} submit={b=>mutate(path+'/worklogs',b)}/></details>}
      <h3>Attachments</h3>
      {t.attachments.length?<ul className="plain">{t.attachments.map(f=><li key={f.id}><button className="link" onClick={()=>download('/attachments/'+f.id)}>{f.name}</button><span>{Math.ceil(f.size/1024)} KB</span></li>)}</ul>:<Empty>No attachments.</Empty>}
      {!locked&&<Form action="Upload file" fields={[required('file','Attach file (up to 10 MB)',{type:'file',accept:'.pdf,.png,.jpg,.jpeg,.txt,.csv,.md'})]} submit={(b,form)=>mutate(path+'/attachments',form)}/>}
      <h3>Linked GitHub activity</h3>
      {t.events.length?<ul className="plain">{t.events.map(e=><li key={e.kind+e.repo+e.remoteId}><a href={e.url} target="_blank" rel="noreferrer">{e.title}</a><span>{e.kind==='pr'?'Pull request':'Commit'} · {e.author||'Unmapped'}</span></li>)}</ul>:<Empty>No matching commits or pull requests.</Empty>}
    </>}
    {tab==='History'&&<Table rows={[...t.history].reverse()} columns={[[ 'Action','action'],['Actor','actor'],['Details','detail'],['Time',r=>fmt(r.at)]]}/>}
  </div>;
}
export function Reviews({d,open,modal,mutate}) {
  return <Table rows={[...d.approvals].reverse()} onRow={a=>open(a.ticketId)} columns={[
    ['Ticket',a=>item(d.tickets,a.ticketId)?.key??'Deleted ticket'],['Requested transition',a=>labels[a.from]+' → '+labels[a.to]],
    ['Requester',a=>name(d,a.requesterId)],['Reviewer',a=>name(d,a.reviewerId)],['Status',a=><Badge tone={a.status}>{a.status}</Badge>],['Reason','reason'],['Requested',a=>fmt(a.at)],
    ['Decision',a=>a.reviewerId===d.me.id&&a.status==='PENDING'?<button onClick={()=>modal('Review decision',close=><Form fields={[
      dropdown('decision','Decision',[opt('Approve','approve'),opt('Reject','reject')],null,{required:true}),field('reason','Reason',{type:'textarea'})
    ]} submit={async b=>{await mutate('/approvals/'+a.id+'/decision',{approve:b.decision==='approve',reason:b.reason});close();}}/>)}>Decide</button>:'—']
  ]}/>;
}
