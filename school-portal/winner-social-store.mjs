import {fail,text} from './common.mjs';
export function createWinnerSocial({first,all,run},options={}){
 const parentKind=options.parentKind||'winners',commentKind=options.commentKind||'winnerComments',loveKind=options.loveKind||'winnerLikes',thumbKind=options.thumbKind||'unusedThumbs';
 const visibleReply="(COALESCE(json_extract(s.payload,'$.parentId'),'')='' OR EXISTS(SELECT 1 FROM records p WHERE p.id=json_extract(s.payload,'$.parentId') AND p.kind='"+commentKind+"' AND p.status='published'))";
 const winner=async id=>{if(!/^[a-f0-9-]{36}$/.test(id)||!await first('SELECT id FROM records WHERE id=? AND kind=? AND status=\'published\'',id,parentKind))throw fail(404,'This post is no longer available.');};
 async function counts(items,visitor){
  const rows=await all(`SELECT json_extract(s.payload,'$.winnerId') AS winnerId,SUM(s.kind=?) AS likes,SUM(s.kind=? AND ${visibleReply}) AS commentCount,SUM(s.kind=?) AS thumbs,MAX(s.kind=? AND s.id=json_extract(s.payload,'$.winnerId')||':'||?) AS liked,MAX(s.kind=? AND s.id=json_extract(s.payload,'$.winnerId')||':'||?||':thumb') AS thumbed FROM records s JOIN records w ON w.id=json_extract(s.payload,'$.winnerId') AND w.kind=? AND w.status='published' WHERE s.kind IN (?,?,?) AND s.status='published' GROUP BY json_extract(s.payload,'$.winnerId')`,loveKind,commentKind,thumbKind,loveKind,visitor||'',thumbKind,visitor||'',parentKind,loveKind,commentKind,thumbKind);
  const map=new Map(rows.map(row=>[row.winnerId,row]));return items.map(item=>{const value=map.get(item.id);return {...item,likes:Number(value?.likes||0),commentCount:Number(value?.commentCount||0),liked:!!value?.liked,...(options.thumbKind?{thumbs:Number(value?.thumbs||0),thumbed:!!value?.thumbed}:{})};});
 }
 async function comments(id,cursor='',admin=false){
  if(!admin)await winner(id);else if(!await first("SELECT id FROM records WHERE id=? AND kind=? AND status!='deleted'",id,parentKind))throw fail(404,'Post not found.');
  if(cursor&&!/^[a-f0-9-]{36}$/.test(cursor))throw fail(400,'The comment page could not be read.');
  const start=cursor&&await first("SELECT id,created FROM records WHERE id=? AND kind=? AND json_extract(payload,'$.winnerId')=?",cursor,commentKind,id);if(cursor&&!start)throw fail(400,'Refresh the comment list and try again.');
  const rows=await all(`SELECT s.id,s.payload,s.created,s.status FROM records s WHERE s.kind=? AND json_extract(s.payload,'$.winnerId')=? ${admin?'':"AND s.status='published' AND "+visibleReply} ${start?'AND (s.created<? OR (s.created=? AND s.id<?))':''} ORDER BY s.created DESC,s.id DESC LIMIT 41`,commentKind,id,...(start?[start.created,start.created,start.id]:[]));
  return {comments:rows.slice(0,40).map(row=>{const p=JSON.parse(row.payload);return {id:row.id,name:p.name,body:p.body,created:row.created,parentId:p.parentId||'',replyTo:p.replyTo||'',...(admin?{status:row.status}:{})};}),nextCursor:rows.length>40?rows[39].id:null};
 }
 async function like(id,visitor,liked,action='love'){
  await winner(id);if(typeof liked!=='boolean'||!['love','like'].includes(action)||(action==='like'&&!options.thumbKind))throw fail(400,'Choose a valid reaction.');
  const kind=action==='like'?thumbKind:loveKind,key=id+':'+visitor+(action==='like'?':thumb':'');
  if(liked){const now=new Date().toISOString();await run("INSERT OR IGNORE INTO records(id,kind,payload,status,position,created,updated) SELECT ?,?,?,'published',0,?,? WHERE EXISTS(SELECT 1 FROM records WHERE id=? AND kind=? AND status='published')",key,kind,JSON.stringify({winnerId:id}),now,now,id,parentKind);}else await run('DELETE FROM records WHERE id=? AND kind=?',key,kind);
  return (await counts([{id}],visitor))[0];
 }
 async function addComment(id,input){
  await winner(id);const name=text(input.name,60,true),body=text(input.body,1000,true),commentId=input.id||crypto.randomUUID();let parentId=input.parentId||'',replyTo='';
  if(/[\x00-\x1f\x7f]/.test(name)||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body)||!/^[a-f0-9-]{36}$/.test(commentId)||(parentId&&!/^[a-f0-9-]{36}$/.test(parentId)))throw fail(400,'Please enter a valid name and comment.');
  if(parentId){const parent=await first("SELECT payload FROM records WHERE id=? AND kind=? AND status='published' AND json_extract(payload,'$.winnerId')=?",parentId,commentKind,id);if(!parent)throw fail(400,'This comment is no longer available for replies.');const p=JSON.parse(parent.payload);replyTo=p.name;parentId=p.parentId||parentId;if(!await first("SELECT id FROM records WHERE id=? AND kind=? AND status='published'",parentId,commentKind))throw fail(400,'This discussion is no longer available.');}
  const now=new Date().toISOString();await run("INSERT OR IGNORE INTO records(id,kind,payload,status,position,created,updated) SELECT ?,?,?,'published',0,?,? WHERE EXISTS(SELECT 1 FROM records WHERE id=? AND kind=? AND status='published')",commentId,commentKind,JSON.stringify({winnerId:id,name,body,parentId,replyTo}),now,now,id,parentKind);
  const saved=await first('SELECT payload,kind,status FROM records WHERE id=?',commentId);if(!saved)throw fail(404,'This post is no longer available.');const value=JSON.parse(saved.payload);if(saved.kind!==commentKind||value.winnerId!==id||value.name!==name||value.body!==body||(value.parentId||'')!==parentId)throw fail(409,'This comment could not be saved. Refresh and try again.');return {ok:true};
 }
 async function moderate(id,status){
  if(!['draft','published'].includes(status))throw fail(400,'Choose a valid comment status.');if(!await first('SELECT id FROM records WHERE id=? AND kind=?',id,commentKind))throw fail(404,'Comment not found.');await run('UPDATE records SET status=?,updated=? WHERE id=? AND kind=?',status,new Date().toISOString(),id,commentKind);return {ok:true};
 }
 async function removeComment(id){if(!await first('SELECT id FROM records WHERE id=? AND kind=?',id,commentKind))throw fail(404,'Comment not found.');await run("DELETE FROM records WHERE kind=? AND (id=? OR json_extract(payload,'$.parentId')=?)",commentKind,id,id);return {ok:true};}
 return {counts,comments,like,addComment,moderate,removeComment};
}
