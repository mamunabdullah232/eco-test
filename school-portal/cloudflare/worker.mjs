import { defaults, kinds, fail, text, record, orderFaculty, eventCatalog } from '../common.mjs';
import { createWinnerSocial } from '../winner-social-store.mjs';
import {seedSportsOverview,parseSelfiePhoto,createSelfieStore} from '../sports-media-store.mjs';

const encoder = new TextEncoder();
const hex = bytes => [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
const randomHex = length => hex(crypto.getRandomValues(new Uint8Array(length)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
const equal = (a,b) => { if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false; let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0; };
const decode = row => row && ({...JSON.parse(row.payload),id:row.id,status:row.status,position:row.position,updated:row.updated});
const security = {
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
};
const jsonResponse=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{...security,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...extra}});
async function limitedBody(request,limit=100000) {
  if(Number(request.headers.get('Content-Length'))>limit)throw fail(413,'The file or request is too large.');
  const reader=request.body?.getReader();if(!reader)return new Uint8Array();const chunks=[];let length=0;
  while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>limit){await reader.cancel();throw fail(413,'The file or request is too large.');}chunks.push(value);}
  const data=new Uint8Array(length);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}return data;
}
async function readJSON(request){
  if(!request.headers.get('Content-Type')?.startsWith('application/json'))throw fail(415,'Send JSON data.');
  try{const value=JSON.parse(new TextDecoder().decode(await limitedBody(request)));if(!value||Array.isArray(value)||typeof value!=='object')throw Error();return value;}
  catch(error){if(error.status)throw error;throw fail(400,'The submitted data could not be read.');}
}
export default {
  async fetch(request,env) {
    const url=new URL(request.url),path=url.pathname,method=request.method;
    try {
      if(!['GET','HEAD','POST','PUT','DELETE'].includes(method))throw fail(405,'Method not allowed.');
      if(!['GET','HEAD'].includes(method)){
        if(request.headers.get('Origin')!==url.origin||request.headers.get('Sec-Fetch-Site')==='cross-site')throw fail(403,'Open the admin page on this website and try again.');
      }
      if(!path.startsWith('/api/')&&!path.startsWith('/media/')){
        if(!['GET','HEAD'].includes(method))throw fail(405,'Method not allowed.');
        // Pages serves admin.html at its canonical extensionless /admin URL.
        // Fetching /admin.html from ASSETS returns a redirect back to /admin.
        const assetURL=new URL(request.url);if(path==='/admin/')assetURL.pathname='/admin';
        const asset=await env.ASSETS.fetch(new Request(assetURL,request));
        const response=new Response(asset.body,asset);for(const [name,value]of Object.entries(security))response.headers.set(name,value);
        if(['/admin','/admin/','/admin.html'].includes(path))response.headers.set('X-Robots-Tag','noindex, nofollow');return response;
      }
      if(!env.DB)throw fail(503,'The school database has not been connected yet.');
      const db=env.DB;
      const first=(sql,...args)=>db.prepare(sql).bind(...args).first();
      const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
      const all=async(sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
      const social=createWinnerSocial({first,all,run});
      const wallSocial=createWinnerSocial({first,all,run},{parentKind:'selfiePosts',commentKind:'selfieComments',loveKind:'selfieLoves',thumbKind:'selfieLikes'});
      const wall=createSelfieStore({first,all,run,social:wallSocial,put:async(id,bytes)=>{if(!env.FILES)throw fail(503,'Photo storage is not connected.');await env.FILES.put(id,bytes.buffer);}});
      const ensureOverview=()=>seedSportsOverview({first,batch:entries=>db.batch(entries.map(entry=>db.prepare(entry.sql).bind(...entry.args)))});
      let visitorToken=request.headers.get('Cookie')?.match(/(?:^|;\s*)jhss_visitor=([a-f0-9]{32})(?:;|$)/)?.[1];
      const visitorHeaders=()=>{if(visitorToken)return {};visitorToken=randomHex(16);return {'Set-Cookie':`jhss_visitor=${visitorToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000; Secure`};};
      const list=async(kind,includeDrafts=false)=>{const rows=(await all(`SELECT * FROM records WHERE kind=? ${includeDrafts?'':"AND status='published'"} ORDER BY position,created DESC`,kind)).map(decode);return kind==='faculty'?orderFaculty(rows):rows;};
      const settings=async()=>({...defaults,...JSON.parse((await first('SELECT payload FROM settings WHERE id=1'))?.payload||'{}')});
      const auth=()=>first('SELECT username,salt,verifier,version FROM admin_auth WHERE id=1');
      const currentAuth=await auth();
      const facultyPassword=env.FACULTY_PASSWORD;
      const facultyConfigured=typeof facultyPassword==='string'&&facultyPassword.length>0&&facultyPassword.length<=512;
      const facultyCredential='faculty:'+(facultyConfigured?await digest(facultyPassword):'unconfigured');
      const session=async()=>{
        const token=request.headers.get('Cookie')?.match(/(?:^|;\s*)jhss_session=([a-f0-9]{64})(?:;|$)/)?.[1];
        if(!token||!currentAuth)return null;
        return first('SELECT * FROM sessions WHERE token=? AND expires>? AND credential=?',await digest(token),Date.now(),currentAuth.version);
      };
      const facultySession=async()=>{
        const token=request.headers.get('Cookie')?.match(/(?:^|;\s*)jhss_faculty_session=([a-f0-9]{64})(?:;|$)/)?.[1];
        return token&&first('SELECT * FROM sessions WHERE token=? AND expires>? AND credential=?',await digest(token),Date.now(),facultyCredential);
      };
      const checkMedia=async(value,imageOnly)=>{
        const upload=await first('SELECT mime FROM uploads WHERE id=?',value.slice(7));
        if(!upload||(imageOnly&&!upload.mime.startsWith('image/')))throw fail(400,imageOnly?'Choose an uploaded photograph.':'The attached file is missing. Please upload it again.');
      };
      const auditStatement=(action,id)=>db.prepare('INSERT INTO audit(action,record_id,at) VALUES (?,?,?)').bind(action,id,new Date().toISOString());
      async function throttle(scope,limit=8){
        const key=scope+':'+await digest(request.headers.get('CF-Connecting-IP')||'local');const now=Date.now();
        const result=await first(`INSERT INTO attempts(key,count,reset) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN reset<? THEN 1 ELSE count+1 END,reset=CASE WHEN reset<? THEN excluded.reset ELSE reset END RETURNING count,reset`,key,now+900000,now,now);
        if(result.count>limit)throw fail(429,'Too many attempts. Please try again in 15 minutes.');return key;
      }
      if(path==='/api/auth'&&method==='GET')return jsonResponse({kind:'pbkdf2-client-v1',salt:currentAuth?.salt||'',needsSetup:!currentAuth,setupEnabled:!currentAuth&&typeof env.SETUP_TOKEN==='string'&&env.SETUP_TOKEN.length>=24});
      if(path==='/api/setup'&&method==='POST'){
        if(currentAuth)throw fail(409,'The admin login has already been configured.');
        if(typeof env.SETUP_TOKEN!=='string'||env.SETUP_TOKEN.length<24)throw fail(503,'Add a SETUP_TOKEN secret in Cloudflare before setting up the admin login.');
        await throttle('setup',5);const input=await readJSON(request);
        if(typeof input.setupToken!=='string'||input.setupToken.length>512||!equal(await digest(input.setupToken),await digest(env.SETUP_TOKEN)))throw fail(403,'The setup key is incorrect.');
        const username=text(input.username,64,true);if(!/^[a-zA-Z0-9_.-]{3,64}$/.test(username))throw fail(400,'Use 3–64 letters, numbers, dots, underscores or hyphens for the username.');
        if(!/^[a-f0-9]{32}$/.test(input.salt||'')||!/^[a-f0-9]{64}$/.test(input.proof||''))throw fail(400,'Invalid password setup. Please refresh and try again.');
        const result=await run('INSERT OR IGNORE INTO admin_auth(id,username,salt,verifier,version) VALUES (1,?,?,?,?)',username,input.salt,await digest(input.proof),randomHex(16));
        if(result.meta.changes!==1)throw fail(409,'The admin login has already been configured.');
        return jsonResponse({ok:true},201);
      }
      if(path==='/api/site'&&method==='GET'){
        const unlocked=!!(await session()||await facultySession());
        const [school,notices,faculty,slides]=await Promise.all([settings(),list('notices'),unlocked?list('faculty'):[],list('slides')]);return jsonResponse({settings:school,notices,faculty,slides,facultyLocked:!unlocked,facultyConfigured});
      }
      if(path==='/api/sports'&&method==='GET'){const headers=visitorHeaders();await ensureOverview();return jsonResponse({events:eventCatalog(await list('sportsEvents')),winners:await social.counts(await list('winners'),await digest(visitorToken)),overview:await list('sportsOverview')},200,headers);}
      if(path==='/api/selfie-wall'){
        const headers=visitorHeaders(),visitorId=await digest(visitorToken);
        if(method==='GET')return jsonResponse(await wall.list(visitorId,url.searchParams.get('cursor')||''),200,headers);
        if(method==='POST'){await throttle('selfie-upload-network',20);await throttle('selfie-upload:'+visitorId,6);const bytes=await limitedBody(request,5*1024*1024+65536);const input=await parseSelfiePhoto(new Request(request.url,{method:'POST',headers:{'Content-Type':request.headers.get('Content-Type')||''},body:bytes}));const saved=await wall.create(input);return jsonResponse({post:(await wallSocial.counts([saved.post],visitorId))[0]},201,headers);}
        throw fail(405,'Method not allowed.');
      }
      const wallAction=path.match(/^\/api\/selfie-wall\/([a-f0-9-]{36})\/(like|love|comments)$/);
      if(wallAction){const[,id,action]=wallAction;
        if(action==='comments'&&method==='GET')return jsonResponse(await wallSocial.comments(id,url.searchParams.get('cursor')||''));
        if(method==='POST'){const headers=visitorHeaders(),visitorId=await digest(visitorToken);await throttle(action==='comments'?'selfie-comment-network':'selfie-reaction',action==='comments'?60:120);if(action==='comments')await throttle('selfie-comment:'+visitorId,8);const input=await readJSON(request);if(action!=='comments')return jsonResponse(await wallSocial.like(id,visitorId,input.liked,action),200,headers);await wallSocial.addComment(id,input);return jsonResponse({...await wallSocial.comments(id),...(await wallSocial.counts([{id}],visitorId))[0]},201,headers);}
        throw fail(405,'Method not allowed.');
      }
      const socialRoute=path.match(/^\/api\/sports\/([a-f0-9-]{36})\/(love|comments)$/);
      if(socialRoute){
        const [,id,action]=socialRoute;
        if(action==='comments'&&method==='GET')return jsonResponse(await social.comments(id,url.searchParams.get('cursor')||''));
        if(method==='POST'){
          const headers=visitorHeaders();await throttle(action==='love'?'winner-love':'winner-comment-network',action==='love'?120:60);if(action==='comments')await throttle('winner-comment:'+await digest(visitorToken),8);const input=await readJSON(request);
          if(action==='love')return jsonResponse(await social.like(id,await digest(visitorToken),input.liked),200,headers);
          await social.addComment(id,input);return jsonResponse({...await social.comments(id),...((await social.counts([{id}],await digest(visitorToken)))[0])},201,headers);
        }
        throw fail(405,'Method not allowed.');
      }
      if(path==='/api/faculty-unlock'&&method==='POST'){
        if(!facultyConfigured)throw fail(503,'Faculty access is being configured. Please try again shortly.');
        const key=await throttle('faculty-login');const input=await readJSON(request);
        if(typeof input.password!=='string'||!input.password.length||input.password.length>512||!equal(await digest(input.password),await digest(facultyPassword)))throw fail(401,'The faculty password is incorrect. Please try again.');
        const token=randomHex(32);
        await db.batch([
          db.prepare('DELETE FROM attempts WHERE key=? OR reset<?').bind(key,Date.now()),
          db.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()),
          db.prepare('INSERT INTO sessions(token,csrf,expires,credential) VALUES (?,?,?,?)').bind(await digest(token),'',Date.now()+3600000,facultyCredential)
        ]);
        return jsonResponse({ok:true,faculty:await list('faculty')},200,{'Set-Cookie':`jhss_faculty_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600; Secure`});
      }
      if(path==='/api/faculty-lock'&&method==='POST'){
        const current=await facultySession();if(current)await run('DELETE FROM sessions WHERE token=?',current.token);
        return jsonResponse({ok:true},200,{'Set-Cookie':'jhss_faculty_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure'});
      }
      if(path==='/api/login'&&method==='POST'){
        const attemptKey=await throttle('login');const input=await readJSON(request);
        if(!currentAuth)throw fail(503,'The administrator must finish the first-time setup.');
        if(!/^[a-f0-9]{64}$/.test(input.proof||''))throw fail(401,'The username or password is incorrect.');
        const valid=equal(await digest(input.proof),currentAuth.verifier);
        if(!valid||input.username!==currentAuth.username)throw fail(401,'The username or password is incorrect.');
        const token=randomHex(32),csrf=randomHex(24);
        await db.batch([
          db.prepare('DELETE FROM attempts WHERE key=? OR reset<?').bind(attemptKey,Date.now()),
          db.prepare('DELETE FROM sessions WHERE expires<? OR credential NOT IN (?,?)').bind(Date.now(),currentAuth.version,facultyCredential),
          db.prepare('INSERT INTO sessions(token,csrf,expires,credential) VALUES (?,?,?,?)').bind(await digest(token),csrf,Date.now()+8*3600000,currentAuth.version)
        ]);
        return jsonResponse({ok:true,csrf},200,{'Set-Cookie':`jhss_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800; Secure`});
      }
      if(path.startsWith('/api/admin')){
        const current=await session();if(!current)throw fail(401,'Please sign in to continue.');
        if(!['GET','HEAD'].includes(method)&&!equal(request.headers.get('X-CSRF-Token'),current.csrf))throw fail(403,'Please refresh this page and try again.');
        if(path==='/api/admin/session'&&method==='GET')return jsonResponse({username:currentAuth.username,csrf:current.csrf});
        if(path==='/api/admin/selfie-wall'&&method==='GET')return jsonResponse(await wall.list('',url.searchParams.get('cursor')||'',true));
        const wallDelete=path.match(/^\/api\/admin\/selfie-wall\/([a-f0-9-]{36})$/);
        if(wallDelete&&method==='DELETE'){const input=await readJSON(request),result=await wall.remove(wallDelete[1],input.updated);await auditStatement('selfie.delete',wallDelete[1]).run();return jsonResponse(result);}
        const wallComments=path.match(/^\/api\/admin\/selfie-wall\/([a-f0-9-]{36})\/comments$/);
        if(wallComments&&method==='GET')return jsonResponse(await wallSocial.comments(wallComments[1],url.searchParams.get('cursor')||'',true));
        const wallComment=path.match(/^\/api\/admin\/selfie-comments\/([a-f0-9-]{36})$/);
        if(wallComment&&['PUT','DELETE'].includes(method)){const result=method==='DELETE'?await wallSocial.removeComment(wallComment[1]):await wallSocial.moderate(wallComment[1],(await readJSON(request)).status);await auditStatement('selfie-comment.'+method.toLowerCase(),wallComment[1]).run();return jsonResponse(result);}
        const commentList=path.match(/^\/api\/admin\/winners\/([a-f0-9-]{36})\/comments$/);
        if(commentList&&method==='GET')return jsonResponse(await social.comments(commentList[1],url.searchParams.get('cursor')||'',true));
        const commentModeration=path.match(/^\/api\/admin\/winner-comments\/([a-f0-9-]{36})$/);
        if(commentModeration&&method==='PUT'){const input=await readJSON(request);const result=await social.moderate(commentModeration[1],input.status);await auditStatement('comment.'+input.status,commentModeration[1]).run();return jsonResponse(result);}
        if(commentModeration&&method==='DELETE'){const result=await social.removeComment(commentModeration[1]);await auditStatement('comment.delete',commentModeration[1]).run();return jsonResponse(result);}
        if(path==='/api/admin/logout'&&method==='POST'){await run('DELETE FROM sessions WHERE token=?',current.token);return jsonResponse({ok:true},200,{'Set-Cookie':'jhss_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure'});}
        if(path==='/api/admin/export'&&method==='GET')return jsonResponse({version:1,exportedAt:new Date().toISOString(),settings:await settings(),...Object.fromEntries(await Promise.all(kinds.map(async kind=>[kind,await list(kind,true)])))},200,{'Content-Disposition':'attachment; filename="jaluguti-content-backup.json"'});
        if(path==='/api/admin/settings'&&method==='PUT'){
          const input=await readJSON(request),value={};for(const key of Object.keys(defaults))value[key]=text(input[key]??'',['about','principalMessage','academics'].includes(key)?12000:500,key==='schoolName');
          if(value.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email))throw fail(400,'Please enter a valid school email address.');
          if(value.principalPhoto){if(!/^\/media\/[a-f0-9]{32}$/.test(value.principalPhoto))throw fail(400,'Choose an uploaded principal photograph.');await checkMedia(value.principalPhoto,true);}
          await db.batch([db.prepare('INSERT INTO settings(id,payload) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').bind(JSON.stringify(value)),auditStatement('settings.update','school')]);return jsonResponse({ok:true});
        }
        if(path==='/api/admin/uploads'&&method==='POST'){
          if(!env.FILES)throw fail(503,'File storage has not been connected yet.');
          const content=await limitedBody(request,10*1024*1024+65536);
          let form;try{form=await new Request(request.url,{method:'POST',headers:{'Content-Type':request.headers.get('Content-Type')||''},body:content}).formData();}catch{throw fail(400,'Choose a file to upload.');}
          const file=form.get('file');if(!file||typeof file.arrayBuffer!=='function'||!file.size||file.size>10*1024*1024)throw fail(400,'Choose a PDF, JPEG, PNG or WebP file, up to 10 MB.');
          const bytes=new Uint8Array(await file.arrayBuffer()),start=new TextDecoder().decode(bytes.slice(0,12));let mime='';
          if(start.startsWith('%PDF-'))mime='application/pdf';
          else if([137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b))mime='image/png';
          else if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)mime='image/jpeg';
          else if(start.startsWith('RIFF')&&start.slice(8,12)==='WEBP')mime='image/webp';
          if(!mime||mime!==file.type)throw fail(400,'Upload a genuine PDF, JPEG, PNG or WebP file.');
          const id=randomHex(16),name=String(file.name).replace(/[\x00-\x1f\x7f"\\/]/g,'').slice(0,180)||'document';
          // Reserve capacity atomically before writing. Failed KV writes release it.
          const result=await run('INSERT INTO uploads(id,mime,name,size,created) SELECT ?,?,?,?,? WHERE (SELECT COALESCE(SUM(size),0) FROM uploads)+?<=?',id,mime,name,file.size,new Date().toISOString(),file.size,900*1024*1024);
          if(result.meta.changes!==1)throw fail(413,'The free file-storage allowance is nearly full. Download a backup and contact the website administrator.');
          try{await env.FILES.put(id,bytes.buffer);}catch(error){await run('DELETE FROM uploads WHERE id=?',id);throw error;}
          return jsonResponse({url:`/media/${id}`,name,mime},201);
        }
        const match=path.match(/^\/api\/admin\/(notices|faculty|slides|winners|sportsEvents|sportsOverview)(?:\/([a-f0-9-]{36}))?$/);
        if(match){const[,kind,id]=match;if(kind==='sportsOverview')await ensureOverview();
          if(method==='GET'&&!id)return jsonResponse({items:await list(kind,true)});
          const existing=id&&await first('SELECT * FROM records WHERE id=? AND kind=?',id,kind);if(id&&!existing)throw fail(404,'This item no longer exists.');
          if((method==='POST'&&!id)||(method==='PUT'&&id)){
            const input=await readJSON(request);if(existing&&input.updated!==existing.updated)throw fail(409,'Someone else changed this item. Reload the list before editing again.');
            const value=record(kind,input);for(const key of ['photo','attachment'])if(value.payload[key]&&!(kind==='sportsOverview'&&value.payload[key].startsWith('/assets/sports-week/')))await checkMedia(value.payload[key],key==='photo');
            if(kind==='winners'){
              const event=eventCatalog(await list('sportsEvents')).find(event=>event.id===value.payload.eventId);
              if(!event)throw fail(400,'This event is unavailable. Refresh the event list.');
              for(const photo of value.payload.photos)await checkMedia(photo,true);
              Object.assign(value.payload,{eventTitle:event.title,participants:event.participants,day:event.day});
            }
            const recordId=id||crypto.randomUUID(),now=new Date(Math.max(Date.now(),existing?Date.parse(existing.updated)+1:0)).toISOString();
            const statement=existing?db.prepare('UPDATE records SET payload=?,status=?,position=?,updated=? WHERE id=? AND kind=? AND updated=?').bind(JSON.stringify(value.payload),value.status,value.position,now,id,kind,input.updated):db.prepare('INSERT INTO records(id,kind,payload,status,position,created,updated) VALUES (?,?,?,?,?,?,?)').bind(recordId,kind,JSON.stringify(value.payload),value.status,value.position,now,now);
            const result=await statement.run();if(result.meta.changes!==1)throw fail(409,'Someone else changed this item. Reload the list before editing again.');
            await auditStatement(`${kind}.${existing?'update':'create'}`,recordId).run();return jsonResponse({item:decode(await first('SELECT * FROM records WHERE id=?',recordId))},existing?200:201);
          }
          if(method==='DELETE'&&id){const input=await readJSON(request);const result=await run('DELETE FROM records WHERE id=? AND kind=? AND updated=?',id,kind,input.updated||'');if(result.meta.changes!==1)throw fail(409,'Someone else changed this item. Reload the list before deleting.');await auditStatement(`${kind}.delete`,id).run();return jsonResponse({ok:true});}
        }
        throw fail(404,'Page not found.');
      }
      const mediaMatch=path.match(/^\/media\/([a-f0-9]{32})$/);
      if(mediaMatch&&['GET','HEAD'].includes(method)){
        if(!env.FILES)throw fail(503,'File storage has not been connected yet.');
        const upload=await first('SELECT * FROM uploads WHERE id=?',mediaMatch[1]);if(!upload)throw fail(404,'File not found.');
        const published=await first("SELECT 1 FROM records WHERE kind!='faculty' AND status='published' AND (json_extract(payload,'$.photo')=? OR json_extract(payload,'$.attachment')=? OR EXISTS(SELECT 1 FROM json_each(records.payload,'$.photos') WHERE value=?)) LIMIT 1",path,path,path);
        const facultyPhoto=await first("SELECT 1 FROM records WHERE kind='faculty' AND status='published' AND json_extract(payload,'$.photo')=? LIMIT 1",path);
        if(!published&&(await settings()).principalPhoto!==path&&!await session()&&!(facultyPhoto&&await facultySession()))throw fail(404,'File not found.');
        const bytes=await env.FILES.get(mediaMatch[1],'arrayBuffer');
        if(!bytes)throw fail(503,'This upload is still becoming available. Please try again shortly.');
        return new Response(method==='HEAD'?null:bytes,{headers:{...security,'Content-Security-Policy':"default-src 'none'; sandbox",'Content-Type':upload.mime,'Cache-Control':'private, no-store','Content-Disposition':`${upload.mime==='application/pdf'?'attachment':'inline'}; filename*=UTF-8''${encodeURIComponent(upload.name)}`}});
      }
      throw fail(404,'Page not found.');
    }catch(error){
      let status=error.status||500,message=error.message;
      if(!error.status&&/no such table/i.test(message)){status=503;message='The school database is connected but needs its initial tables. Run cloudflare/schema.sql in the D1 console.';}
      if(status===500){console.error('School portal request failed:',error.message);message='The server could not complete this request. Please try again.';}
      return jsonResponse({error:message},status);
    }
  }
};
