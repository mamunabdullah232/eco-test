import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, scryptSync } from 'node:crypto';
import { createPortal } from '../server.mjs';
import { createHash } from 'node:crypto';

const password='  test password with spaces  ';
const salt=randomBytes(16).toString('hex');
const passwordHash=`${salt}:${scryptSync(password,salt,64).toString('hex')}`;
async function start(options={}){
  const dir=options.dataDir||await mkdtemp(join(tmpdir(),'jhss-test-'));
  const {server}=await createPortal({username:'testadmin',passwordHash,dataDir:dir,...options});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  let cookie='',csrf='';
  const call=(path,method='GET',data,extra={})=>fetch(base+path,{method,headers:{Origin:base,...(cookie?{Cookie:cookie,'X-CSRF-Token':csrf}:{}),...(data===undefined?{}:{'Content-Type':'application/json'}),...extra},...(data===undefined?{}:{body:JSON.stringify(data)})});
  async function login(){const response=await call('/api/login','POST',{username:'testadmin',password});assert.equal(response.status,200);cookie=response.headers.get('set-cookie').split(';')[0];csrf=(await response.json()).csrf;return response;}
  return {base,call,login,dir,server,get cookie(){return cookie;},get csrf(){return csrf;},close:()=>new Promise(resolve=>server.close(resolve))};
}
test('publishing, files, faculty privacy, concurrent edits, backup and persistence',async t=>{
  let app=await start();t.after(async()=>{await app.close();await rm(app.dir,{recursive:true,force:true});});
  assert.equal((await app.call('/api/admin/notices')).status,401);
  const login=await app.login();assert.match(login.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
  assert.equal((await app.call('/api/admin/notices','POST',{}, {'X-CSRF-Token':''})).status,403);
  assert.equal((await app.call('/api/admin/notices','POST',{}, {Origin:'https://unrelated.example'})).status,403);
  const form=new FormData();form.set('file',new File(['%PDF-1.7\nSchool notice\n%%EOF'], 'notice.pdf',{type:'application/pdf'}));
  let response=await fetch(app.base+'/api/admin/uploads',{method:'POST',headers:{Origin:app.base,Cookie:app.cookie,'X-CSRF-Token':app.csrf},body:form});assert.equal(response.status,201);const upload=await response.json();
  assert.equal((await fetch(app.base+upload.url)).status,404,'unpublished attachments remain private');
  const draft={title:'Examination timetable',body:'Please read the attached timetable.',date:'2026-12-08',category:'Examination',attachment:upload.url,attachmentName:upload.name,status:'draft'};
  response=await app.call('/api/admin/notices','POST',draft);assert.equal(response.status,201);const created=(await response.json()).item;
  let site=await(await app.call('/api/site')).json();assert.equal(site.notices.length,0);
  response=await app.call('/api/admin/notices/'+created.id,'PUT',{...created,status:'published'});assert.equal(response.status,200);let published=(await response.json()).item;
  site=await(await app.call('/api/site')).json();assert.equal(site.notices[0].title,draft.title);assert.equal((await fetch(app.base+upload.url)).status,200);
  assert.equal((await app.call('/api/admin/notices/'+created.id,'PUT',{...created,title:'Stale overwrite'})).status,409);
  assert.equal((await app.call('/api/admin/notices','POST',{...draft,date:'2026-02-31'})).status,400);
  const invalid=new FormData();invalid.set('file',new File(['<script>bad()</script>'],'picture.png',{type:'image/png'}));assert.equal((await fetch(app.base+'/api/admin/uploads',{method:'POST',headers:{Origin:app.base,Cookie:app.cookie,'X-CSRF-Token':app.csrf},body:invalid})).status,400);
  assert.equal((await app.call('/api/admin/slides','POST',{title:'School',alt:'School',caption:'',photo:upload.url,status:'published'})).status,400,'PDF cannot become a photograph');
  const photograph=new FormData();photograph.set('file',new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=','base64')],'test-image.png',{type:'image/png'}));
  response=await fetch(app.base+'/api/admin/uploads',{method:'POST',headers:{Origin:app.base,Cookie:app.cookie,'X-CSRF-Token':app.csrf},body:photograph});assert.equal(response.status,201);const photo=await response.json();
  response=await app.call('/api/admin/slides','POST',{title:'TEST PHOTO ONLY',caption:'Preview',alt:'A one-pixel test image',photo:photo.url,status:'published',position:2});assert.equal(response.status,201);
  site=await(await app.call('/api/site')).json();assert.equal(site.slides[0].photo,photo.url);assert.equal((await fetch(app.base+photo.url)).headers.get('content-type'),'image/png');
  response=await app.call('/api/admin/faculty','POST',{name:'Teacher Example',designation:'Subject Teacher',subject:'English',qualifications:'M.A.',biography:'Professional profile',photo:'',mobile:'9999999999',birthday:'1970-01-01',status:'published'});assert.equal(response.status,201);
  site=await(await app.call('/api/site')).json();assert.equal(site.faculty.length,1);assert.equal('mobile' in site.faculty[0],false);assert.equal('birthday' in site.faculty[0],false);
  const backup=await(await app.call('/api/admin/export')).json();assert.equal(backup.notices.length,1);assert.equal('sessions' in backup,false);assert.equal('password' in backup,false);
  const dir=app.dir;await app.close();app=await start({dataDir:dir});site=await(await app.call('/api/site')).json();assert.equal(site.notices[0].id,created.id);await app.login();
  assert.equal((await app.call('/api/admin/notices/'+published.id,'DELETE',{updated:published.updated})).status,200);assert.equal((await fetch(app.base+upload.url)).status,404,'deleted notices no longer expose their attachment');
  assert.equal((await app.call('/api/admin/logout','POST',{})).status,200);assert.equal((await app.call('/api/admin/session')).status,401);
});
test('server-side brute-force throttling and production cookie protections',async t=>{
  const app=await start({production:true});t.after(async()=>{await app.close();await rm(app.dir,{recursive:true,force:true});});
  const response=await app.login();assert.match(response.headers.get('set-cookie'),/; Secure/);assert.equal(response.headers.get('strict-transport-security'),'max-age=31536000');
  for(let i=0;i<8;i++)assert.equal((await app.call('/api/login','POST',{username:'testadmin',password:'incorrect'})).status,401);
  const blocked=await app.call('/api/login','POST',{username:'testadmin',password});assert.equal(blocked.status,429);assert.ok(Number(blocked.headers.get('retry-after'))>0);
});

test('faculty viewing password protects public profiles and photographs without granting admin access',async t=>{
  const viewingPassword='faculty test viewing password',verifier=createHash('sha256').update(viewingPassword).digest('hex');
  const app=await start({facultyPassword:viewingPassword});t.after(async()=>{await app.close();await rm(app.dir,{recursive:true,force:true});});await app.login();
  const image=new FormData();image.set('file',new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=','base64')],'faculty.png',{type:'image/png'}));
  let response=await fetch(app.base+'/api/admin/uploads',{method:'POST',headers:{Origin:app.base,Cookie:app.cookie,'X-CSRF-Token':app.csrf},body:image});const photo=await response.json();assert.equal(response.status,201);
  response=await app.call('/api/admin/faculty','POST',{name:'Protected Teacher',designation:'Teacher',subject:'English',qualifications:'',biography:'',photo:photo.url,joiningDate:'2022-05-23',status:'published'});assert.equal(response.status,201);
  let publicData=await(await fetch(app.base+'/api/site')).json();assert.equal(publicData.facultyLocked,true);assert.deepEqual(publicData.faculty,[]);assert.equal(publicData.facultyConfigured,true);assert.equal('facultySalt' in publicData,false);assert.equal(JSON.stringify(publicData).includes(verifier),false);
  assert.equal((await fetch(app.base+photo.url)).status,404);
  assert.equal((await app.call('/api/faculty-unlock','POST',{password:verifier},{Cookie:''})).status,401,'stored verifier cannot unlock the directory');
  assert.equal((await app.call('/api/faculty-unlock','POST',{password:viewingPassword},{Cookie:'',Origin:'https://unrelated.example'})).status,403);
  response=await app.call('/api/faculty-unlock','POST',{password:viewingPassword},{Cookie:''});assert.equal(response.status,200);assert.match(response.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Max-Age=3600/);let viewerCookie=response.headers.get('set-cookie').split(';')[0];
  assert.equal((await response.json()).faculty[0].name,'Protected Teacher');publicData=await(await app.call('/api/site','GET',undefined,{Cookie:viewerCookie})).json();assert.equal(publicData.facultyLocked,false);assert.equal(publicData.faculty.length,1);
  assert.equal((await fetch(app.base+photo.url,{headers:{Cookie:viewerCookie}})).status,200);
  assert.equal((await app.call('/api/admin/faculty','GET',undefined,{Cookie:viewerCookie})).status,401,'viewing access must not grant editing access');
  assert.equal((await(await app.call('/api/site','GET',undefined,{Cookie:'jhss_faculty_session='+'0'.repeat(64)})).json()).facultyLocked,true);
  assert.equal((await app.call('/api/faculty-lock','POST',{}, {Cookie:viewerCookie})).status,200);assert.equal((await(await app.call('/api/site','GET',undefined,{Cookie:viewerCookie})).json()).facultyLocked,true);assert.equal((await fetch(app.base+photo.url,{headers:{Cookie:viewerCookie}})).status,404);
  for(let i=0;i<8;i++)assert.equal((await app.call('/api/faculty-unlock','POST',{password:'incorrect password'},{Cookie:''})).status,401);
  assert.equal((await app.call('/api/faculty-unlock','POST',{password:viewingPassword},{Cookie:''})).status,429);
  assert.equal((await app.call('/api/admin/faculty')).status,200,'faculty throttling must not affect the admin session');
});
test('no default password; static paths and admin indexing are restricted',async t=>{
  await assert.rejects(()=>createPortal({username:'testadmin',passwordHash:''}),/not configured/);
  const app=await start({facultyPassword:''});t.after(async()=>{await app.close();await rm(app.dir,{recursive:true,force:true});});
  const publicSite=await(await app.call('/api/site')).json();assert.equal(publicSite.facultyLocked,true);assert.equal(publicSite.facultyConfigured,false);
  assert.equal((await app.call('/api/faculty-unlock','POST',{password:'anything'})).status,503,'missing faculty configuration must fail closed');
  assert.equal((await app.call('/')).status,200);const response=await app.call('/admin');assert.equal(response.status,200);assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.equal((await app.call('/server.mjs')).status,404);assert.equal((await app.call('/.env')).status,404);assert.equal((await app.call('/assets/%2e%2e/%2e%2e/server.mjs')).status,404);
  assert.ok(response.headers.get('content-security-policy').includes("script-src 'self'"));
});
