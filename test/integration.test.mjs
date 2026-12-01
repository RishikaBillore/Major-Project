import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { makeApp } from '../server.mjs';
import { evaluate } from '../domain.mjs';

test('exact quorum, score and approval boundaries and formal rejection',()=>{
  const base={type:'GENERAL',feasibility:70,resources:50,time:90,eligible:[{weight:30},{weight:20},{weight:50}],votes:[{weight:30,approve:true},{weight:20,approve:false}]};
  const result=evaluate(base);
  assert.equal(result.score,65);
  assert.equal(result.approval,60);
  assert.equal(result.quorum,true);
  assert.equal(result.status,'ACCEPTED');
  assert.equal(evaluate({...base,type:'SCOPE'}).status,'PENDING');
  assert.equal(evaluate({...base,type:'SCOPE',formal:{approve:false}}).status,'REJECTED');
  assert.equal(evaluate({...base,votes:[base.votes[1]]}).status,'REJECTED');
  assert.equal(evaluate({...base,votes:[],eligible:[]}).quorum,false);
});
test('workspace workflows, authorization, evidence and persisted integrity',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'agileflow-api-'));
  const calls=[];
  let ticketKey;
  const transport=async (url,options)=>{
    calls.push({url,options});
    const at=new Date().toISOString();
    return Response.json(url.includes('/commits?')?[{sha:'mock-sha',commit:{message:ticketKey+' implement',author:{date:at}},author:{login:'dev-demo'}}]:
      [{number:7,title:'Implement repository integration',head:{ref:ticketKey+'-demo'},user:{login:'dev-demo'},updated_at:at},
       {number:8,title:'Unlinked work',head:{ref:'other'},updated_at:at}]);
  };
  const service=makeApp({directory,transport,scheduled:false});
  let live;
  try{
    service.server.listen(0,'127.0.0.1');
    await once(service.server,'listening');
    const url='http://127.0.0.1:'+service.server.address().port;
    const password='a-long-demo-password';
    async function api(path,{method='GET',token,body,status=200,raw=false}={}){
      const res=await fetch(url+'/api'+path,{method,headers:{...(token&&{Authorization:'Bearer '+token}),...(body&&!(body instanceof FormData)&&{'Content-Type':'application/json'})},
        body:body instanceof FormData?body:body&&JSON.stringify(body)});
      const result=raw?Buffer.from(await res.arrayBuffer()):await res.json();
      assert.equal(res.status,status,method+' '+path+' '+JSON.stringify(result));
      return result;
    }
    const post=(path,body,token,status=200)=>api(path,{method:'POST',body,token,status});
    await api('/snapshot',{status:401});
    const admin=await post('/auth/setup',{name:'Admin',email:'admin@example.com',password},null,201);
    const a=admin.token;
    assert.equal(admin.user.role,'ADMIN');
    assert.equal(admin.user.password,undefined);
    await post('/auth/setup',{name:'Extra',email:'extra@example.com',password},null,409);
    async function member(role){
      const inv=await post('/invitations',{role},a);
      const path=inv.path.replace('/invite/','/invites/');
      assert.equal((await api(path)).role,role);
      const input={name:role,email:role.toLowerCase()+'@example.com',password};
      const result=await post(path+'/accept',input,null,201);
      await post(path+'/accept',input,null,404);
      return result;
    }
    const dev=await member('DEV'), qa=await member('QA'), lead=await member('LEAD'), coord=await member('COORD');
    const d=dev.token,q=qa.token,l=lead.token,c=coord.token;
    const expired=await post('/invitations',{role:'DEV'},a);
    service.store.update(s=>{s.invites.at(-1).expires='2000-01-01T00:00:00.000Z';});
    await api(expired.path.replace('/invite/','/invites/'),{status:404});
    for(const path of ['overview','sprints','contributions','tickets','audit']){
      await api('/coordinator/'+path,{token:d,status:403});
      await api('/coordinator/'+path,{token:q,status:403});
      await api('/coordinator/'+path,{token:c});
    }
    for(const path of ['/tickets','/teams','/sprints','/invitations','/github/config','/github/sync']){
      await post(path,{},c,403);
    }
    await api('/snapshot',{token:c,status:403});
    await api('/reports/audit.pdf',{token:d,status:403});
    await api('/reports/contribution.csv',{token:q,status:403});
    const connect=async token=>{
      const socket=new WebSocket(url.replace('http','ws')+'/ws',['v12.stomp']);
      await once(socket,'open');
      const ack=once(socket,'message');
      socket.send('CONNECT\nAuthorization:Bearer '+token+'\naccept-version:1.2\n\n\0');
      assert.match(String((await ack)[0]),/^CONNECTED/);
      return socket;
    };
    live=await connect(q);
    const denied=await connect(d);
    const rejected=once(denied,'message');
    denied.send('SUBSCRIBE\nid:bad\ndestination:/user/other/queue/notifications\n\n\0');
    assert.match(String((await rejected)[0]),/^ERROR/);
    const publisher=await connect(d);
    const badSend=once(publisher,'message');
    publisher.send('SEND\ndestination:/topic/project/1/board\n\n{}\0');
    assert.match(String((await badSend)[0]),/^ERROR/);
    live.send('SUBSCRIBE\nid:inbox\ndestination:/user/queue/notifications\n\n\0');
    const team=await post('/teams',{name:'Core team',members:[dev.user.id,qa.user.id]},l);
    await post('/workspace-projects',{key:'CORE',name:'Core delivery',teamId:team.id},l);
    const epic=await post('/epics',{name:'Authentication'},l);
    const sprint=await post('/sprints',{name:'Sprint 0',goal:'Test carry-over',start:'2026-11-30',end:'2026-12-07',capacity:40},l);
    const next=await post('/sprints',{name:'Sprint 1',goal:'Test sprint closure',start:'2026-12-08',end:'2026-12-14',capacity:40},l);
    await post('/sprints/'+sprint.id+'/start',{},l);
    await post('/sprints/'+next.id+'/start',{},l,422);
    await post('/tickets',{title:'Crafted reviewer',reviewerId:qa.user.id},d,403);
    const t=await post('/tickets',{title:'Implement setup',sprintId:sprint.id,assigneeId:dev.user.id,reviewerId:qa.user.id,epicId:epic.id,estimate:12},l);
    ticketKey=t.key;
    const path='/tickets/'+t.id;
    await api(path,{method:'PATCH',token:d,body:{version:0,title:'stale'},status:409});
    await api(path,{method:'PATCH',token:c,body:{version:1,title:'no'},status:403});
    const moved=await post(path+'/move',{status:'IN_PROGRESS',version:t.version},d);
    const sub=await post(path+'/subtasks',{title:'Verify',estimate:2,assigneeId:qa.user.id},d);
    const log=await post(path+'/worklogs',{hours:8,note:'Implementation'},d);
    assert.equal(log.hours,8);
    const comment=await post(path+'/comments',{body:'Initial update'},d);
    await post(path+'/comments/'+comment.id+'/replies',{body:'QA noted'},q);
    await api('/comments/'+comment.id,{method:'DELETE',token:d,status:422});
    await api('/comments/'+comment.id,{method:'PATCH',token:d,body:{body:'Updated detail'}});
    const file=new FormData();
    file.set('file',new Blob(['test attachment']),'proof.txt');
    const uploaded=await api(path+'/attachments',{method:'POST',token:d,body:file,status:201});
    assert.equal(uploaded.storage,undefined);
    await api('/attachments/'+uploaded.id,{status:401});
    assert.equal((await api('/attachments/'+uploaded.id,{token:c,raw:true})).toString(),'test attachment');
    const oversized=new FormData();
    oversized.set('file',new Blob([Buffer.alloc(10*1024*1024+1)]),'large.txt');
    await api(path+'/attachments',{method:'POST',token:d,body:oversized,status:413});
    const notice=once(live,'message');
    const review=await post(path+'/move',{status:'REVIEW',version:moved.version},d);
    assert.match(String((await notice)[0]),/needs approval/);
    await post('/approvals/'+review.id+'/decision',{approve:true},l,403);
    await post('/approvals/'+review.id+'/decision',{approve:true},q);
    await post('/approvals/'+review.id+'/decision',{approve:true},q,409);
    let detail=await api(path,{token:d});
    await post(path+'/move',{status:'DONE',version:detail.version},d,422);
    const config=await post('/github/config',{owner:'demo-team',repo:'delivery',token:'github_pat_mock_restricted'},l);
    assert.deepEqual(Object.keys(config),['owner','repo','lastSync','error']);
    assert.notEqual(service.store.get().github.secret,'github_pat_mock_restricted');
    await api('/me',{method:'PATCH',token:d,body:{name:'Dev',github:'dev-demo'}});
    assert.equal((await post('/github/sync',{},l)).added,3);
    assert.equal((await post('/github/sync',{},l)).added,0);
    assert.ok(calls.every(x=>x.options.method==='GET' && x.options.headers.Authorization==='Bearer github_pat_mock_restricted' && x.url.startsWith('https://api.github.com/repos/demo-team/delivery/')));
    assert.equal((await api(path,{token:d})).events.length,2);
    assert.equal(service.store.get().events.find(x=>x.remoteId==='8').ticketId,null);
    await api('/subtasks/'+sub.id,{method:'PATCH',token:q,body:{status:'DONE'}});
    const done=await post(path+'/move',{status:'DONE',version:detail.version},d);
    await api('/subtasks/'+sub.id,{method:'PATCH',token:q,body:{status:'IN_PROGRESS'}});
    await post('/approvals/'+done.id+'/decision',{approve:true},q,422);
    await api('/subtasks/'+sub.id,{method:'PATCH',token:q,body:{status:'DONE'}});
    await post('/approvals/'+done.id+'/decision',{approve:true},q);
    const carry=await post('/tickets',{title:'Carry me',estimate:12,sprintId:sprint.id,reviewerId:qa.user.id},l);
    await post('/tickets/'+carry.id+'/worklogs',{hours:8},d);
    await post('/tickets/'+carry.id+'/move',{status:'IN_PROGRESS',version:carry.version},d);
    detail=await api('/tickets/'+carry.id,{token:d});
    const oldReview=await post('/tickets/'+carry.id+'/move',{status:'REVIEW',version:detail.version},d);
    await api('/sprints/'+sprint.id+'/retrospective',{method:'PUT',token:l,body:{},status:422});
    await post('/sprints/'+sprint.id+'/close',{delivery:'Summary',destinationId:next.id},l);
    detail=await api('/tickets/'+carry.id,{token:d});
    assert.equal(detail.estimate,4);
    assert.equal(detail.logged,0);
    assert.equal(detail.originSprintId,sprint.id);
    assert.equal(detail.sprintId,next.id);
    assert.equal(detail.status,'IN_PROGRESS');
    assert.equal((await api('/approvals',{token:q})).find(x=>x.id===oldReview.id).status,'CANCELED');
    await api('/sprints/'+sprint.id+'/retrospective',{method:'PUT',token:l,body:{well:'Review',improvements:'Time',actions:'Plan'}});
    await post('/sprints/'+sprint.id+'/seal',{},l);
    await post(path+'/worklogs',{hours:1},d,422);
    assert.equal((await api('/sprints/'+sprint.id+'/verify-seal',{token:c})).valid,true);
    const proposal=await post('/proposals',{title:'Change scope',description:'Required change',type:'SCOPE',feasibility:80,resources:70,time:90},d);
    const proposalPath='/proposals/'+proposal.id;
    assert.equal((await post(proposalPath+'/votes',{approve:true},q)).status,'PENDING');
    await post(proposalPath+'/votes',{approve:true},q,409);
    await post(proposalPath+'/decision',{approve:true,reason:'No authority'},l,403);
    assert.equal((await post(proposalPath+'/votes',{approve:true},l)).status,'PENDING');
    assert.equal((await post(proposalPath+'/decision',{approve:true,reason:'Approved scope'},c)).status,'ACCEPTED');
    assert.equal((await api(proposalPath+'/votes/verify',{token:c})).valid,true);
    assert.equal((await api('/ledger/verify',{token:c})).valid,true);
    const pdf=await api('/reports/audit.pdf?action=TICKET_CREATED',{token:c,raw:true});
    assert.match(pdf.subarray(0,8).toString(),/^%PDF-/);
    const csv=(await api('/reports/audit.csv?action=TICKET_CREATED',{token:c,raw:true})).toString();
    assert.match(csv,/Implement setup/);
    assert.doesNotMatch(csv,/INVITATION_ACCEPTED|WORK_LOGGED|github_pat_/);
    service.store.update(s=>{s.sprints[0].seal.snapshot+='!';s.ledger[0].payload.action='TAMPERED';});
    assert.equal((await api('/sprints/'+sprint.id+'/verify-seal',{token:c})).valid,false);
    assert.equal((await api('/ledger/verify',{token:c})).valid,false);
  }finally{
    live?.terminate();
    await service.close();
    rmSync(directory,{recursive:true,force:true});
  }
});
