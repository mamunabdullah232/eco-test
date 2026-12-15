import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { passwordProof, freshSalt } from '../public/assets/auth.js';

let Miniflare;
try { ({Miniflare}=await import(process.env.MINIFLARE_MODULE ? pathToFileURL(process.env.MINIFLARE_MODULE).href : 'miniflare')); }
catch(error) { if(error.code!=='ERR_MODULE_NOT_FOUND')throw error; }
test('Cloudflare runtime: protected setup, login, D1 publishing, KV uploads and logout',{skip:!Miniflare},async t=>{
  const setupToken='local-runtime-test-setup-key-only';
  const viewingPassword='faculty test viewing password',facultyVerifier=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(viewingPassword))).toString('hex');
  const mf=new Miniflare({modules:true,scriptPath:fileURLToPath(new URL('../dist/_worker.js',import.meta.url)),compatibilityDate:'2026-08-06',d1Databases:['DB'],kvNamespaces:['FILES'],bindings:{SETUP_TOKEN:setupToken,FACULTY_PASSWORD:viewingPassword},serviceBindings:{ASSETS:async request=>{const path=new URL(request.url).pathname;if(path==='/admin.html')return new Response(null,{status:308,headers:{Location:'/admin'}});return new Response(path==='/admin'?'Admin page':'Public page',{headers:{'Content-Type':'text/html'}});}}});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');await db.exec(await readFile(new URL('../cloudflare/schema.sql',import.meta.url),'utf8'));
  const origin='https://school.example';let cookie='',csrf='';
  const call=(path,method='GET',data,extra={})=>mf.dispatchFetch(origin+path,{method,headers:{Origin:origin,...(cookie?{Cookie:cookie,'X-CSRF-Token':csrf}:{}),...(data===undefined?{}:{'Content-Type':'application/json'}),...extra},...(data===undefined?{}:{body:JSON.stringify(data)})});
  for(const path of ['/admin','/admin/']){const page=await call(path);assert.equal(page.status,200,'admin route must not redirect to itself');assert.equal(page.headers.get('Location'),null);assert.equal(await page.text(),'Admin page');}
  const authBefore=await(await call('/api/auth')).json();assert.equal(authBefore.needsSetup,true);assert.equal(authBefore.setupEnabled,true);
  assert.equal((await call('/api/admin/notices')).status,401);
  const salt=freshSalt(),proof=await passwordProof('runtime test password',salt);
  assert.equal((await call('/api/setup','POST',{username:'schooladmin',salt,proof,setupToken:'wrong'})).status,403);
  let response=await call('/api/setup','POST',{username:'schooladmin',salt,proof,setupToken});assert.equal(response.status,201,await response.text());
  assert.equal((await call('/api/setup','POST',{username:'attacker',salt,proof,setupToken})).status,409);
  const stored=await db.prepare('SELECT * FROM admin_auth').first();assert.notEqual(stored.verifier,proof);
  const auth=await(await call('/api/auth')).json();assert.equal(auth.salt,salt);assert.equal('verifier' in auth,false);
  assert.equal((await call('/api/login','POST',{username:'schooladmin',proof:stored.verifier})).status,401,'stored verifier cannot be replayed');
  response=await call('/api/login','POST',{username:'schooladmin',proof});assert.equal(response.status,200);assert.match(response.headers.get('Set-Cookie'),/HttpOnly; SameSite=Strict; Max-Age=28800; Secure/);
  cookie=response.headers.get('Set-Cookie').split(';')[0];csrf=(await response.json()).csrf;
  assert.equal((await call('/api/admin/notices','POST',{}, {'X-CSRF-Token':''})).status,403);
  assert.equal((await call('/api/admin/notices','POST',{}, {Origin:'https://other.example'})).status,403);
  const form=new FormData();form.set('file',new File(['%PDF-1.7\nSchool notice\n%%EOF'],'notice.pdf',{type:'application/pdf'}));
  const multipart=new Request(origin+'/api/admin/uploads',{method:'POST',body:form});
  response=await mf.dispatchFetch(origin+'/api/admin/uploads',{method:'POST',headers:{Origin:origin,Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':multipart.headers.get('Content-Type')},body:await multipart.arrayBuffer()});assert.equal(response.status,201,await response.clone().text());const upload=await response.json();
  assert.equal((await mf.dispatchFetch(origin+upload.url)).status,404);
  const notice={title:'Test notice',body:'A runtime test.',date:'2026-12-08',category:'General',attachment:upload.url,attachmentName:'notice.pdf',status:'draft'};
  response=await call('/api/admin/notices','POST',notice);assert.equal(response.status,201,await response.clone().text());const item=(await response.json()).item;
  assert.equal((await(await call('/api/site')).json()).notices.length,0);
  response=await call('/api/admin/notices/'+item.id,'PUT',{...item,status:'published'});assert.equal(response.status,200,await response.clone().text());const published=(await response.json()).item;
  assert.equal((await(await call('/api/site')).json()).notices[0].title,'Test notice');assert.equal((await mf.dispatchFetch(origin+upload.url)).status,200);
  assert.equal((await call('/api/admin/notices/'+item.id,'PUT',{...item,title:'Stale update'})).status,409);
  response=await call('/api/admin/faculty','POST',{name:'Test Faculty',designation:'Teacher',subject:'English',qualifications:'',biography:'',photo:'',status:'published',mobile:'123456789',birthday:'2000-01-01'});assert.equal(response.status,201);
  const faculty=(await(await call('/api/site')).json()).faculty[0];assert.equal('mobile' in faculty,false);assert.equal('birthday' in faculty,false);
  for(const [name,joiningDate,position]of [['Recent','2022-05-23',0],['Earliest','1993-05-17',9999],['Same date A','2022-05-23',9]]){
    response=await call('/api/admin/faculty','POST',{name,designation:'Teacher',subject:'',qualifications:'',biography:'',photo:'',joiningDate,position,status:'published'});assert.equal(response.status,201);
  }
  assert.deepEqual((await(await call('/api/site')).json()).faculty.map(p=>p.name),['Earliest','Recent','Same date A','Test Faculty']);
  assert.deepEqual((await(await call('/api/admin/faculty')).json()).items.map(p=>p.name),['Earliest','Recent','Same date A','Test Faculty']);
  assert.equal((await call('/api/admin/faculty','POST',{name:'Invalid',designation:'Teacher',subject:'',qualifications:'',biography:'',photo:'',joiningDate:'2025-02-29'})).status,400);
  const portraitId='a'.repeat(32),portraitPath='/media/'+portraitId;
  await db.prepare('INSERT INTO uploads(id,mime,name,size,created) VALUES (?,?,?,?,?)').bind(portraitId,'image/png','faculty.png',8,new Date().toISOString()).run();await(await mf.getKVNamespace('FILES')).put(portraitId,new Uint8Array([137,80,78,71,13,10,26,10]));
  await db.prepare("UPDATE records SET payload=json_set(payload,'$.photo',?) WHERE kind='faculty' AND json_extract(payload,'$.name')='Test Faculty'").bind(portraitPath).run();
  let publicData=await(await call('/api/site','GET',undefined,{Cookie:''})).json();assert.equal(publicData.facultyLocked,true);assert.deepEqual(publicData.faculty,[]);assert.equal(JSON.stringify(publicData).includes(facultyVerifier),false);
  assert.equal((await mf.dispatchFetch(origin+portraitPath)).status,404);
  assert.equal((await call('/api/faculty-unlock','POST',{password:facultyVerifier},{Cookie:''})).status,401);
  response=await call('/api/faculty-unlock','POST',{password:viewingPassword},{Cookie:''});assert.equal(response.status,200);assert.match(response.headers.get('Set-Cookie'),/HttpOnly; SameSite=Strict; Max-Age=3600; Secure/);let viewerCookie=response.headers.get('Set-Cookie').split(';')[0];
  publicData=await(await call('/api/site','GET',undefined,{Cookie:viewerCookie})).json();assert.equal(publicData.facultyLocked,false);assert.equal(publicData.faculty.length,4);
  assert.equal((await mf.dispatchFetch(origin+portraitPath,{headers:{Cookie:viewerCookie}})).status,200);assert.equal((await call('/api/admin/faculty','GET',undefined,{Cookie:viewerCookie})).status,401);
  await db.prepare('UPDATE sessions SET expires=0 WHERE credential=?').bind('faculty:'+facultyVerifier).run();assert.equal((await(await call('/api/site','GET',undefined,{Cookie:viewerCookie})).json()).facultyLocked,true);
  response=await call('/api/faculty-unlock','POST',{password:viewingPassword},{Cookie:''});assert.equal(response.status,200);viewerCookie=response.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await call('/api/faculty-lock','POST',{}, {Cookie:viewerCookie})).status,200);assert.equal((await mf.dispatchFetch(origin+portraitPath,{headers:{Cookie:viewerCookie}})).status,404);
  for(let i=0;i<8;i++)assert.equal((await call('/api/faculty-unlock','POST',{password:'incorrect password'},{Cookie:''})).status,401);
  assert.equal((await call('/api/faculty-unlock','POST',{password:viewingPassword},{Cookie:''})).status,429);
  const exportData=await(await call('/api/admin/export')).json();assert.equal(exportData.notices.length,1);assert.equal('verifier' in exportData,false);
  assert.equal((await call('/api/admin/notices/'+item.id,'DELETE',{updated:published.updated})).status,200);
  assert.equal((await mf.dispatchFetch(origin+upload.url)).status,404);
  assert.equal((await call('/admin')).headers.get('X-Robots-Tag'),'noindex, nofollow');
  assert.equal((await call('/api/admin/logout','POST',{})).status,200);assert.equal((await call('/api/admin/session')).status,401);
  const fileNamespace=await mf.getKVNamespace('FILES');assert.ok(await fileNamespace.get(upload.url.slice(7),'arrayBuffer'));
  for(let i=0;i<8;i++)assert.equal((await call('/api/login','POST',{username:'schooladmin',proof:'0'.repeat(64)})).status,401);
  assert.equal((await call('/api/login','POST',{username:'schooladmin',proof})).status,429);
});
