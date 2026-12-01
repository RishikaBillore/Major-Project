import React, { useState } from 'react';
export const statuses = ['TODO','IN_PROGRESS','REVIEW','DONE'];
export const labels = { TODO:'To do', IN_PROGRESS:'In progress', REVIEW:'In review', DONE:'Done' };
export const colors = ['#9a9fbb','#7763ec','#df9c39','#2cb483'];
export const fmt = x => x ? new Date(x).toLocaleString() : 'Never';
export const name = (d,id) => d.users.find(u=>u.id===id)?.name || 'Unassigned';
export const item = (list,id) => list.find(x=>x.id===id);
export const dateAge = at => Math.max(0, Math.floor((Date.now()-Date.parse(at))/86400000)) + ' days';
export const opt = (label,value) => ({label,value});
export const selectOptions = (list, key='name') => list.map(u=>opt(u[key],u.id));
export const people = d => selectOptions(d.users.filter(u=>u.active && u.role!=='COORD'));

export async function request(path, token, method='GET', body, download=false) {
  const headers = token ? {Authorization:'Bearer '+token} : {};
  if (body && !(body instanceof FormData)) headers['Content-Type']='application/json';
  const res = await fetch('/api'+path,{method,headers,body:body instanceof FormData ? body : body && JSON.stringify(body)});
  if (!res.ok) {
    let message;
    try { message=(await res.json()).error; } catch { message='Unable to reach AgileFlow'; }
    throw Object.assign(new Error(message),{status:res.status});
  }
  if (!download) return res.json();
  const uri=URL.createObjectURL(await res.blob());
  const a=document.createElement('a');
  a.href=uri;
  const disposition=res.headers.get('Content-Disposition') || '';
  const encoded=disposition.match(/filename\*=utf-8''([^;]+)/i)?.[1];
  const filename=disposition.match(/filename=(?:"([^"]+)"|([^;]+))/i);
  a.download=encoded?decodeURIComponent(encoded):filename?.[1]||filename?.[2]?.trim()||'agileflow-download';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(uri),1000);
}

export function Form({ fields, submit, action='Save', compact=false }) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function send(e) {
    e.preventDefault();
    const form=e.currentTarget;
    const entries=new FormData(form);
    const body=Object.fromEntries(fields.map(f=>{
      const v=entries.get(f.key);
      return [f.key,f.multiple?entries.getAll(f.key).map(Number):f.type==='number'?Number(v):f.numeric?v?Number(v):null:v];
    }));
    setBusy(true);
    setError('');
    try { await submit(body,entries); }
    catch(err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <form className={compact?'form compact':'form'} onSubmit={send}>
    {fields.map(f=><label key={f.key}>{f.label}
      {f.options ? <select name={f.key} defaultValue={f.value ?? (f.multiple?[]:'')} multiple={f.multiple} required={f.required}>
        {!f.multiple && f.empty!==false && <option value="">{f.placeholder || 'Select…'}</option>}
        {f.options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
      </select>:f.type==='textarea'?<textarea name={f.key} defaultValue={f.value} required={f.required} placeholder={f.placeholder} rows={f.rows || 3}/>
      :<input name={f.key} type={f.type || 'text'} defaultValue={f.value} required={f.required} min={f.min} max={f.max} step={f.step} minLength={f.minLength} placeholder={f.placeholder} autoComplete={f.autoComplete} accept={f.accept}/>}
    </label>)}
    {error && <p role="alert" className="error">{error}</p>}
    <button className="primary" disabled={busy}>{busy?'Working…':action}</button>
  </form>;
}
export const field = (key,label,props={}) => ({key,label,...props});
export const required = (key,label,props={}) => field(key,label,{required:true,...props});
export const number = (key,label,value=0,max=10000,step=.01,min=0) => required(key,label,{type:'number',value,min,max,step});
export const dropdown = (key,label,options,value,more={}) => field(key,label,{options,value,...more});
export function Badge({children,tone=''}) { return <span className={'badge '+tone}>{children}</span>; }
export function Empty({children}) { return <p className="empty">{children}</p>; }
export function Modal({ title, close, children }) {
  React.useEffect(()=>{
    const dialog=document.querySelector('dialog');
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog onCancel={e=>{e.preventDefault();close();}}><div className="dialog-head"><h2>{title}</h2><button aria-label="Close" className="icon" onClick={close}>×</button></div>{children}</dialog>;
}
export function Table({ columns, rows, onRow }) {
  return <div className="table-wrap"><table><thead><tr>{columns.map(([title])=><th key={title}>{title}</th>)}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={row.id ?? i}>{columns.map(([title,val],j)=><td key={title}>{onRow&&j===0?<button className="link" onClick={()=>onRow(row)}>{typeof val==='function'?val(row):row[val]}</button>:typeof val==='function'?val(row):row[val]??'—'}</td>)}</tr>)}</tbody>
  </table>{!rows.length && <Empty>No records to show.</Empty>}</div>;
}
export function Icon({type}) {
  const paths={ overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z', board:'M3 4h18v16H3z M9 4v16 M15 4v16',
    sprints:'M3 6h18v15H3z M3 10h18 M8 3v5 M16 3v5', backlog:'M4 5h16 M4 12h16 M4 19h16', tickets:'M4 6h16v12H4z M9 6v12', reviews:'M4 12l5 5L20 6',
    governance:'M12 3l8 4v5c0 5-5 8-8 9-3-1-8-4-8-9V7z M9 12l2 2 4-4', audit:'M6 3h9l4 4v14H6z M9 12h7 M9 16h7',
    team:'M4 20v-2c0-3 3-4 6-4s6 1 6 4v2 M21 20v-2c0-2-1-3-3-4 M13 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M17 5a3 3 0 0 1 0 6',
    github:'M8 6L2 12l6 6 M16 6l6 6-6 6 M14 4l-4 16', activity:'M2 12h5l3-7 4 14 3-7h5',
    account:'M4 21v-2c0-4 4-5 8-5s8 1 8 5v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z'};
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[type]||paths.overview}/></svg>;
}
export function Dashboard({ d, open, go }) {
  const m=d.overview;
  const sprint=item(d.sprints,m.active);
  let offset=0;
  const counts=statuses.map((s,i)=>{
    const from=offset;
    const n=m.counts[s] || 0;
    offset+=m.total?n/m.total*100:0;
    return {s,n,color:colors[i],from,to:offset};
  });
  return <>
    <div className="dashboard-banner">
      <div><span className="banner-label">{sprint?'ACTIVE SPRINT':'SHARED WORKSPACE'}</span><h2>{sprint?.name || d.projects[0]?.name || 'Workspace delivery'}</h2>
        <p>{sprint?.goal || d.projects[0]?.description || 'Plan your work, track delivery, and review GitHub evidence in one place.'}</p>
        {sprint && <div className="banner-meta">{sprint.start} → {sprint.end} · {sprint.capacity} h capacity</div>}</div>
      <div className="banner-ring"><strong>{m.completion===null?'—':m.completion+'%'}</strong><span>Complete</span></div>
    </div>
    <div className="kpis">
      {[['Completed',m.done+' / '+m.total,'Tickets delivered','green'],['Planned effort',m.planned+' h','Estimated work','purple'],
        ['Logged effort',m.logged+' h','Recorded hours','blue'],['Remaining effort',m.remaining+' h',m.carry+' carried over','amber']].map(([label,value,caption,tone])=>
        <article className="kpi" key={label}><span className={'kpi-icon '+tone}><Icon type={label==='Completed'?'reviews':'activity'}/></span><span>{label}</span><strong>{value}</strong><small>{caption}</small></article>)}
    </div>
    <div className="split dashboard-charts">
      <article className="panel"><div className="panel-head"><h2>Ticket status</h2><span>{m.total} tickets</span></div>
        <div className="chart-body"><div className="donut" style={{background:m.total?'conic-gradient('+counts.filter(x=>x.n).map(x=>x.color+' '+x.from+'% '+x.to+'%').join(',')+')':'#ececf5'}} role="img" aria-label={counts.map(x=>labels[x.s]+' '+x.n).join(', ')}><div><strong>{m.total}</strong><small>Total tickets</small></div></div>
          <div className="legend">{counts.map(x=><div key={x.s}><i style={{background:x.color}}/>{labels[x.s]}<b>{x.n}</b></div>)}</div></div>
      </article>
      <article className="panel"><div className="panel-head"><h2>Effort breakdown</h2><span>Hours</span></div>
        <div className="bars">{[['Planned',m.planned,'#8d7af3'],['Logged',m.logged,'#55a6e9'],['Remaining',m.remaining,'#e6ad60']].map(([label,n,c])=>
          <div key={label}><div><span>{label}</span><b>{n} h</b></div><progress style={{'--fill':c}} aria-label={label+' effort'} value={n} max={Math.max(1,m.planned,m.logged,m.remaining)}/></div>)}</div>
      </article>
    </div>
    <div className="split">
      <article className="panel"><div className="panel-head"><h2>Sprint timeline</h2><button className="link" onClick={()=>go('sprints')}>View sprints →</button></div>
        {d.sprints.length?<ol className="timeline">{d.sprints.map(s=><li key={s.id}><b>{s.name}</b><span>{s.start} → {s.end}</span><Badge tone={s.status}>{s.status}</Badge></li>)}</ol>:<Empty>No sprints planned yet.</Empty>}
      </article>
      <article className="panel"><div className="panel-head"><h2>Pending reviews</h2><Badge>{m.pending}</Badge></div>
        {m.reviews.length?<ul className="plain">{m.reviews.map(a=><li key={a.id}><button className="link" onClick={()=>open(a.ticketId)}>{item(d.tickets,a.ticketId)?.key || 'Ticket'} · {labels[a.to]}</button><span>{name(d,a.reviewerId)}</span></li>)}</ul>:<Empty>No pending reviews in this view.</Empty>}
      </article>
      <article className="panel"><div className="panel-head"><h2>Delivery risks</h2><Badge>{m.risks.length}</Badge></div>
        {m.risks.length?<ul className="plain">{m.risks.map(a=><li key={a.key}>{a.ticketId?<button className="link" onClick={()=>open(a.ticketId)}>{a.reason}</button>:a.reason}<span>{dateAge(a.at)}</span></li>)}</ul>:<Empty>No active risk alerts.</Empty>}
      </article>
      <article className="panel"><div className="panel-head"><h2>Repository evidence</h2><Badge>{m.github?.error?'Sync issue':m.github?'Connected':'Not configured'}</Badge></div>
        <p>{m.github?m.github.owner+'/'+m.github.repo:'A lead can connect the shared GitHub repository.'}</p><small>Last GitHub sync · {fmt(m.github?.lastSync)}</small>{m.github?.error&&<p role="alert" className="error">{m.github.error}</p>}
      </article>
    </div>
  </>;
}
