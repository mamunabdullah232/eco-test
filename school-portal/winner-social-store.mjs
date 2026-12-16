import { fail, text } from './common.mjs';
export function createWinnerSocial({first,all,run}){
 const winner=async id=>{if(!/^[a-f0-9-]{36}$/.test(id)||!await first("SELECT id FROM records WHERE id=? AND kind='winners' AND status='published'",id))throw fail(404,'This winner result is no longer available.');};
 async function counts(items,visitor){
  const rows=await all("SELECT json_extract(s.payload,'$.winnerId') AS winnerId,SUM(s.kind='winnerLikes') AS likes,SUM(s.kind='winnerComments') AS commentCount,MAX(s.kind='winnerLikes' AND s.id=json_extract(s.payload,'$.winnerId')||':'||?) AS liked FROM records s JOIN records w ON w.id=json_extract(s.payload,'$.winnerId') AND w.kind='winners' AND w.status='published' WHERE s.kind IN ('winnerLikes','winnerComments') AND s.status='published' GROUP BY json_extract(s.payload,'$.winnerId')",visitor||'');
  const map=new Map(rows.map(row=>[row.winnerId,row]));return items.map(item=>{const value=map.get(item.id);return {...item,likes:Number(value?.likes||0),commentCount:Number(value?.commentCount||0),liked:!!value?.liked};});
 }
 async function comments(id,cursor='',admin=false){
  if(!admin)await winner(id);else if(!await first("SELECT id FROM records WHERE id=? AND kind='winners'",id))throw fail(404,'Winner result not found.');
  if(cursor&&!/^[a-f0-9-]{36}$/.test(cursor))throw fail(400,'The comment page could not be read.');
  const start=cursor&&await first("SELECT id,created FROM records WHERE id=? AND kind='winnerComments' AND json_extract(payload,'$.winnerId')=?",cursor,id);
  if(cursor&&!start)throw fail(400,'Refresh the comment list and try again.');
  const rows=await all(`SELECT id,payload,created,status FROM records WHERE kind='winnerComments' AND json_extract(payload,'$.winnerId')=? ${admin?'':"AND status='published'"} ${start?'AND (created<? OR (created=? AND id<?))':''} ORDER BY created DESC,id DESC LIMIT 41`,id,...(start?[start.created,start.created,start.id]:[]));
  return {comments:rows.slice(0,40).map(row=>{const p=JSON.parse(row.payload);return {id:row.id,name:p.name,body:p.body,created:row.created,...(admin?{status:row.status}:{})};}),nextCursor:rows.length>40?rows[39].id:null};
 }
 async function like(id,visitor,liked){
  await winner(id);if(typeof liked!=='boolean')throw fail(400,'Choose a valid love reaction.');
  if(liked){const now=new Date().toISOString();await run("INSERT OR IGNORE INTO records(id,kind,payload,status,position,created,updated) SELECT ?,'winnerLikes',?,'published',0,?,? WHERE EXISTS(SELECT 1 FROM records WHERE id=? AND kind='winners' AND status='published')",id+':'+visitor,JSON.stringify({winnerId:id}),now,now,id);}
  else await run("DELETE FROM records WHERE id=? AND kind='winnerLikes'",id+':'+visitor);
  return (await counts([{id}],visitor))[0];
 }
 async function addComment(id,input){
  await winner(id);const name=text(input.name,60,true),body=text(input.body,1000,true),commentId=input.id||crypto.randomUUID();
  if(/[\x00-\x1f\x7f]/.test(name)||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body)||!/^[a-f0-9-]{36}$/.test(commentId))throw fail(400,'Please enter a valid name and comment.');
  const now=new Date().toISOString();await run("INSERT OR IGNORE INTO records(id,kind,payload,status,position,created,updated) SELECT ?,'winnerComments',?,'published',0,?,? WHERE EXISTS(SELECT 1 FROM records WHERE id=? AND kind='winners' AND status='published')",commentId,JSON.stringify({winnerId:id,name,body}),now,now,id);
  const saved=await first("SELECT payload,kind,status FROM records WHERE id=?",commentId);if(!saved)throw fail(404,'This winner result is no longer available.');const value=JSON.parse(saved.payload);
  if(saved.kind!=='winnerComments'||value.winnerId!==id||value.name!==name||value.body!==body)throw fail(409,'This comment could not be saved. Please refresh and try again.');
  return {ok:true};
 }
 async function moderate(id,status){
  if(!['draft','published'].includes(status))throw fail(400,'Choose a valid comment status.');
  const comment=await first("SELECT payload FROM records WHERE id=? AND kind='winnerComments'",id);if(!comment)throw fail(404,'Comment not found.');
  await run("UPDATE records SET status=?,updated=? WHERE id=? AND kind='winnerComments'",status,new Date().toISOString(),id);
  return {ok:true};
 }
 return {counts,comments,like,addComment,moderate};
}
