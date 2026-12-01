import React,{useState,useEffect,useCallback,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {Client} from '@stomp/stompjs';
import {request, Form, Empty, Modal, Icon, Badge, Dashboard, fmt, required, field} from './ui.jsx';
import {Tickets,TicketDetail,Reviews,ticketFields,permitted} from './tickets.jsx';
import {Sprints,Team,Github,Governance,Contributions,Audit,Activity} from './views.jsx';
import './style.css';

const teamNav=[['overview','Dashboard','overview'],['sprints','Sprints','sprints'],['board','Board','board'],['backlog','Backlog','backlog'],['assigned','My tickets','tickets'],
  ['reviews','Reviews','reviews'],['governance','Proposals','governance'],['activity','Notifications','activity'],['audit','Activity log','audit'],['team','Directory','team']];
const coordNav=[['overview','Overview','overview'],['sprints','Sprint monitor','sprints'],['contributions','Contributions','team'],['tickets','Ticket explorer','tickets'],
  ['governance','Governance','governance'],['formal','Formal decisions','reviews'],['audit','Audit & reports','audit'],['activity','Notifications','activity']];
const localKey='agileflow.session';
const currentPath=()=>location.pathname;

function Brand() {return <div className="brand"><span className="brand-mark"><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18 10 5h4l7 13h-4l-2-4H9l-2 4zm7.5-7h3L12 8z" fill="currentColor"/></svg></span><b>AgileFlow</b></div>;}

function Welcome({invitePath,onSession}) {
  const [status,setStatus]=useState(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    request(invitePath?'/invites/'+invitePath:'/auth/setup-status').then(setStatus).catch(e=>setError(e.message));
  },[invitePath]);
  const setup=status?.required;
  const signup=Boolean(setup||invitePath);
  const title=invitePath?'Accept your invitation':setup?'Set up your workspace':'Sign in to AgileFlow';
  return <main className="welcome"><div className="welcome-art"><Brand/><div className="welcome-content"><h1>Keep sprint work and decisions in one place.</h1><p>Plan delivery, review repository evidence, and see how the sprint is progressing.</p><div className="abstract" aria-hidden="true"><div/><div/><div/><div/></div></div></div>
    <section className="welcome-form"><div><h2>{title}</h2>
      {invitePath&&status&&<p>Join the shared workspace as <Badge>{status.role}</Badge>. Expires {fmt(status.expires)}.</p>}
      {setup&&<p>Create the first administrator account.</p>}
      {error?<p role="alert" className="error">{error}</p>:!status?<Empty>Loading…</Empty>:<Form action={invitePath?'Join workspace':setup?'Create administrator':'Sign in'} fields={[
        ...(signup?[required('name','Full name',{autoComplete:'name'})]:[]),required('email','Email address',{type:'email',autoComplete:'email'}),
        required('password','Password',{type:'password',minLength:signup?12:undefined,autoComplete:signup?'new-password':'current-password'})
      ]} submit={async b=>onSession(await request(invitePath?'/invites/'+invitePath+'/accept':setup?'/auth/setup':'/auth/login',null,'POST',b))}/>}
      {invitePath&&<a className="back" href="/">Return to sign in</a>}</div></section>
  </main>;
}
function App() {
  const [token,setToken]=useState(()=>sessionStorage.getItem(localKey));
  const [path,setPath]=useState(currentPath);
  const [d,setD]=useState(null);
  const [live,setLive]=useState(false);
  const [revision,setRevision]=useState(0);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [dialog,setDialog]=useState(null);
  const [ticket,setTicket]=useState(null);
  const refreshCounter=useRef(0);
  const invitePath=path.match(/^\/invite\/([A-Za-z0-9_-]+)$/)?.[1];
  const locationTo=useCallback((url,replace=false)=>{
    if(location.pathname!==url) history[replace?'replaceState':'pushState']({},'',url);
    setPath(url);
  },[]);
  useEffect(()=>{const pop=()=>{setPath(currentPath());setDialog(null);setTicket(null);};addEventListener('popstate',pop);return ()=>removeEventListener('popstate',pop);},[]);
  function logout() {
    refreshCounter.current++;
    sessionStorage.removeItem(localKey);
    setToken(null);setD(null);setDialog(null);setTicket(null);setLive(false);setError('');setMessage('');locationTo('/',true);
  }
  function accept(session) {
    sessionStorage.setItem(localKey,session.token);
    setD(null);setError('');setToken(session.token);locationTo(session.user.role==='COORD'?'/coordinator':'/',true);
  }
  const read=useCallback(p=>request(p,token),[token]);
  const refresh=useCallback(async()=>{
    const seq=++refreshCounter.current;
    try {
      const me=await read('/me');
      const coord=me.role==='COORD';
      let payload;
      if (coord) {
        const [summary,sprints,tickets,contributions,proposals,epics]=await Promise.all(['/coordinator/overview','/coordinator/sprints','/coordinator/tickets',
          '/coordinator/contributions','/proposals','/epics'].map(read));
        payload={...summary,sprints,tickets,contributions,proposals,epics};
      } else {
        const [snapshot,proposals]=await Promise.all(['/snapshot','/proposals'].map(read));
        payload={...snapshot,proposals};
      }
      if (seq!==refreshCounter.current) return;
      setD(payload);setRevision(x=>x+1);setError('');
    } catch(e) {
      if (seq!==refreshCounter.current) return;
      if(e.status===401) logout();
      else setError(e.message);
    }
  },[read,locationTo]);
  useEffect(()=>{
    if(!token||invitePath) return;
    let active=true;
    let timer;
    const queue=()=>{clearTimeout(timer);timer=setTimeout(refresh,100);};
    refresh();
    const client=new Client({brokerURL:(location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws',
      connectHeaders:{Authorization:'Bearer '+token},reconnectDelay:1500,connectionTimeout:6000,heartbeatIncoming:0,heartbeatOutgoing:0,
      onConnect:()=>{
        if(!active)return;
        setLive(true);
        client.subscribe('/topic/project/1/board',queue);
        client.subscribe('/user/queue/notifications',queue);
        queue();
      },
      onStompError:()=>{if(active){setLive(false);queue();}},
      onWebSocketClose:()=>{if(active){setLive(false);queue();}}
    });
    client.activate();
    const online=()=>queue();
    addEventListener('online',online);
    return ()=>{active=false;refreshCounter.current++;clearTimeout(timer);client.deactivate();removeEventListener('online',online);};
  },[token,invitePath,refresh]);
  async function mutate(p,body,method='POST') {
    setMessage('');
    const result=await request(p,token,method,body);
    await refresh();
    return result;
  }
  async function run(p,body,method='POST',success) {
    setError('');setMessage('');
    try {
      const result=method==='GET'?await read(p):await mutate(p,body,method);
      setMessage(success?success(result):'Changes saved.');
    }catch(e){setError(e.message);}
  }
  async function download(p) {
    try {await request(p,token,'GET',undefined,true);}catch(e){setError(e.message);}
  }
  function modal(title,render) {setTicket(null);setDialog({title,render});}
  function open(id) {setDialog(null);setTicket(id);}
  const coord=d?.me.role==='COORD';
  const base=coord?'/coordinator':'';
  const prefix=path==='/coordinator'||path.startsWith('/coordinator/');
  const page=(coord?path.replace(/^\/coordinator/, ''):path).split('/').filter(Boolean)[0]||'overview';
  const nav=[...(coord?coordNav:teamNav),...(d&&permitted(d.me.role)?[['github','GitHub connection','github']]:[]),['account','Account','account']];
  useEffect(()=>{
    if(d&&coord&&!prefix&&!invitePath)locationTo('/coordinator',true);
  },[d,coord,prefix,invitePath,locationTo]);
  function go(key) {
    locationTo(base+(key==='overview'?'':'/'+key)||'/');
    setTicket(null);setDialog(null);setError('');setMessage('');
  }
  if(invitePath||!token)return <Welcome key={invitePath||'auth'} invitePath={invitePath} onSession={accept}/>;
  if(!d)return <main className="loading"><Brand/>{error?<><p role="alert" className="error">{error}</p><button onClick={refresh}>Retry</button><button onClick={logout}>Sign out</button></>:<Empty>Loading workspace…</Empty>}</main>;
  const activeNav=nav.find(([key])=>key===page);
  const heading=activeNav?.[1]??'Page unavailable';
  const project=d.projects[0];
  const denied=!coord&&prefix;
  const canCreate=!coord&&!denied&&['overview','board','backlog','assigned'].includes(page);
  const unread=d.notifications.filter(n=>!n.read).length;
  const views={overview:()=> <Dashboard d={d} open={open} go={go}/>,sprints:()=> <Sprints {...{d,modal,read,mutate,run,open}}/>,
    reviews:()=> <Reviews {...{d,open,modal,mutate}}/>,governance:()=> <Governance {...{d,modal,mutate,run}}/>,
    formal:()=> <Governance {...{d,modal,mutate,run}} formal/>,team:()=> <Team {...{d,modal,mutate,run}}/>,
    github:()=> <Github {...{d,mutate,run,read,revision}}/>,contributions:()=> <Contributions {...{d,download}}/>,
    audit:()=> <Audit {...{d,read,download,revision,open}} coordinator={coord}/>,activity:()=> <Activity {...{d,run,open}}/>,
    account:()=> <article className="panel account"><div className="panel-head"><h2>Your profile</h2><Badge>{d.me.role}</Badge></div><p>{d.me.email}</p>
      <Form fields={[required('name','Name',{value:d.me.name}),field('github','GitHub username',{value:d.me.github})]}
      action="Save profile" submit={b=>run('/me',b,'PATCH')}/><button onClick={logout}>Sign out</button></article>};
  for(const key of ['board','backlog','tickets','assigned'])views[key]=()=> <Tickets key={key} d={d} mode={key} open={open} run={run}/>;
  return <div className={'shell '+(coord?'coord':'team')}>
    <aside className="sidebar"><Brand/><div className="side-workspace"><span>{project?.key?.slice(0,2)||'AF'}</span><div><b>{project?.name||'AgileFlow Workspace'}</b><small>{coord?'Coordinator portal':'Team workspace'}</small></div></div>
      <nav aria-label={coord?'Coordinator navigation':'Team navigation'}>{nav.map(([key,label,icon])=><a key={key} href={base+(key==='overview'?'':'/'+key)||'/'} aria-current={page===key&&!denied?'page':undefined}
        onClick={e=>{if(!(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)){e.preventDefault();go(key);}}}><Icon type={icon}/><span>{label}</span>{key==='activity'&&unread>0&&<Badge>{unread}</Badge>}</a>)}</nav>
      <div className="side-user"><span className="avatar">{d.me.name.slice(0,2).toUpperCase()}</span><div><b>{d.me.name}</b><small>{d.me.role}</small></div><button className="link" aria-label="Sign out" onClick={logout}>↗</button></div>
    </aside>
    <div className="work">
      <header className="topbar"><span>{coord?'Coordinator portal':'Team workspace'} <span className="crumb">/</span> <b>{denied?'Restricted':heading}</b></span><div><Badge tone={live?'DONE':'PENDING'}><i/>{live?'Live':'Reconnecting'}</Badge><small>Updated {fmt(d.overview.at)}</small></div></header>
      <main className="content">
        <div className="page-head"><div><h1>{denied?'Coordinator access required':heading}</h1>
          {page==='overview'&&!denied&&<p>{coord?'Monitor delivery, risks, and review activity across the shared workspace.':'Track sprint progress and coordinate your team’s work.'}</p>}</div>
          {canCreate&&<button className="primary" onClick={()=>modal('Create ticket',close=><Form action="Create ticket" fields={ticketFields(d)}
            submit={async b=>{const t=await mutate('/tickets',b);close();open(t.id);}}/>)}>+ Create ticket</button>}</div>
        {error&&<p className="error" role="alert">{error}</p>}
        {message&&<p className="message" role="status">{message}</p>}
        {denied?<div className="panel"><p>The coordinator portal is available to COORD accounts.</p><button onClick={()=>go('overview')}>Return to dashboard</button></div>
          :activeNav&&views[page]?views[page]():<Empty>This page is unavailable for your account.</Empty>}
      </main>
    </div>
    {dialog&&<Modal title={dialog.title} close={()=>setDialog(null)}>{dialog.render(()=>setDialog(null))}</Modal>}
    {ticket&&<Modal key={ticket} title={coord?'Ticket record':'Ticket details'} close={()=>setTicket(null)}><TicketDetail id={ticket} {...{d,read,mutate,download,revision}} readonly={coord} onDelete={()=>setTicket(null)}/></Modal>}
  </div>;
}
createRoot(document.getElementById('root')).render(<App/>);
