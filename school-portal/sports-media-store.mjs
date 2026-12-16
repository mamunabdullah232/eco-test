import {fail,text} from './common.mjs';
import {overviewDefaults} from './public/assets/sports-overview-defaults.js';
export async function seedSportsOverview({first,batch}){
 if(await first("SELECT id FROM records WHERE id='sports-overview-initialised'"))return;
 const now=new Date().toISOString(),entries=overviewDefaults.map((photo,i)=>({sql:"INSERT OR IGNORE INTO records(id,kind,payload,status,position,created,updated) VALUES(?,'sportsOverview',?,'published',?,?,?)",args:[photo.id,JSON.stringify(photo),i,now,now]}));
 entries.push({sql:"INSERT OR IGNORE INTO records(id,kind,payload,status,position,created,updated) VALUES('sports-overview-initialised','portalMeta','{}','draft',0,?,?)",args:[now,now]});await batch(entries);
}
export async function parseSelfiePhoto(request){
 let form;try{form=await request.formData();}catch{throw fail(400,'Choose a photo and enter a caption.');}
 const name=text(form.get('name')||'',60),caption=text(form.get('caption'),500,true),id=text(form.get('id'),36,true),file=form.get('file');
 if(!/^[a-f0-9-]{36}$/.test(id)||/[\x00-\x1f\x7f]/.test(name)||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(caption))throw fail(400,'Please enter a valid name and caption.');
 if(!file||typeof file.arrayBuffer!=='function'||!file.size||file.size>5*1024*1024)throw fail(400,'Choose a JPEG, PNG or WebP photo, up to 5 MB.');
 const bytes=new Uint8Array(await file.arrayBuffer()),start=new TextDecoder().decode(bytes.slice(0,12));let mime='';
 if([137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b))mime='image/png';else if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)mime='image/jpeg';else if(start.startsWith('RIFF')&&start.slice(8,12)==='WEBP')mime='image/webp';
 if(!mime||mime!==file.type)throw fail(400,'Upload a genuine JPEG, PNG or WebP photograph.');return {id,name,caption,bytes,mime};
}
export function createSelfieStore({first,all,run,put,social}){
 const decode=row=>{const p=JSON.parse(row.payload);return {id:row.id,name:p.name,caption:p.caption,photo:p.photo,created:row.created,updated:row.updated,status:row.status};};
 async function list(visitor,cursor='',admin=false){
  if(cursor&&!/^[a-f0-9-]{36}$/.test(cursor))throw fail(400,'Refresh the Selfie Wall and try again.');const before=cursor&&await first("SELECT id,created FROM records WHERE id=? AND kind='selfiePosts'",cursor);
  if(cursor&&!before)throw fail(400,'Refresh the Selfie Wall and try again.');
  const rows=await all(`SELECT * FROM records WHERE kind='selfiePosts' AND status ${admin?"IN ('published','draft')":"='published'"} ${before?'AND (created<? OR (created=? AND id<?))':''} ORDER BY created DESC,id DESC LIMIT 25`,...(before?[before.created,before.created,before.id]:[]));
  return {posts:await social.counts(rows.slice(0,24).map(decode),visitor),nextCursor:rows.length>24?rows[23].id:null};
 }
 async function create(input){
  const previous=await first('SELECT * FROM records WHERE id=?',input.id);if(previous){if(previous.kind==='selfiePosts'&&previous.status==='published')return {post:decode(previous)};throw fail(409,'This photo could not be published. Refresh and try again.');}
  const uploadId=crypto.randomUUID().replaceAll('-',''),now=new Date().toISOString(),size=input.bytes.length;
  const reserved=await run('INSERT INTO uploads(id,mime,name,size,created) SELECT ?,?,?,?,? WHERE (SELECT COALESCE(SUM(size),0) FROM uploads)+?<=?',uploadId,input.mime,'selfie-photo',size,now,size,900*1024*1024);
  if((reserved.meta?.changes??reserved.changes)!==1)throw fail(413,'Photo storage is currently full. Please contact the school administrator.');
  try{await put(uploadId,input.bytes);}catch(error){await run('DELETE FROM uploads WHERE id=?',uploadId);throw error;}
  await run("INSERT OR IGNORE INTO records(id,kind,payload,status,position,created,updated) VALUES(?,'selfiePosts',?,'published',0,?,?)",input.id,JSON.stringify({name:input.name,caption:input.caption,photo:'/media/'+uploadId}),now,now);
  return {post:decode(await first("SELECT * FROM records WHERE id=? AND kind='selfiePosts'",input.id))};
 }
 async function remove(id,updated){
  const result=await run("UPDATE records SET status='deleted',payload='{}',updated=? WHERE id=? AND kind='selfiePosts' AND status IN ('published','draft') AND updated=?",new Date().toISOString(),id,updated||'');
  if((result.meta?.changes??result.changes)!==1)throw fail(409,'This photo changed or was already deleted. Refresh the list.');return {ok:true};
 }
 return {list,create,remove};
}
