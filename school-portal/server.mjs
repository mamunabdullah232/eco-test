import { defaults, kinds, fail, text, record, orderFaculty, eventCatalog } from './common.mjs';
import { createWinnerSocial } from './winner-social-store.mjs';
import {seedSportsOverview,parseSelfiePhoto,createSelfieStore} from './sports-media-store.mjs';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const scryptAsync = promisify(scrypt);
const root = dirname(fileURLToPath(import.meta.url));
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.jpg':'image/jpeg', '.pdf':'application/pdf' };
const hashToken = token => createHash('sha256').update(token).digest('hex');

export async function createPortal(options = {}) {
  const production = options.production ?? process.env.NODE_ENV === 'production';
  const adminUsername = options.username ?? process.env.ADMIN_USERNAME;
  const passwordHash = options.passwordHash ?? process.env.ADMIN_PASSWORD_HASH;
  if (!adminUsername || !/^[a-zA-Z0-9_.-]{3,64}$/.test(adminUsername) || !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash || '')) throw new Error('Admin is not configured. Run npm run setup before starting the portal.');
  const dataDir = resolve(root, options.dataDir ?? process.env.DATA_DIR ?? '.data');
  const uploadDir = resolve(dataDir, 'uploads');
  await mkdir(uploadDir, { recursive: true });
  const db = new DatabaseSync(resolve(dataDir, 'portal.sqlite'));
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS records_kind_status ON records(kind, status);
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL, credential TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, mime TEXT NOT NULL, name TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, action TEXT NOT NULL, record_id TEXT NOT NULL, at TEXT NOT NULL);`);
  const credential = hashToken(passwordHash);
  if(!db.prepare('PRAGMA table_info(uploads)').all().some(column=>column.name==='size'))db.exec('ALTER TABLE uploads ADD COLUMN size INTEGER NOT NULL DEFAULT 0');
  const facultyPassword=options.facultyPassword??process.env.FACULTY_PASSWORD;
  const facultyConfigured=typeof facultyPassword==='string'&&facultyPassword.length>0&&facultyPassword.length<=512;
  const facultyCredential='faculty:'+(facultyConfigured?hashToken(facultyPassword):'unconfigured');
  db.prepare('DELETE FROM sessions WHERE expires < ? OR credential NOT IN (?,?)').run(Date.now(), credential, facultyCredential);
  const decode = row => row && ({ ...JSON.parse(row.payload), id: row.id, status: row.status, position: row.position, updated: row.updated });
  const records = (kind, all = false) => { const rows = db.prepare(`SELECT * FROM records WHERE kind = ? ${all ? '' : "AND status = 'published'"} ORDER BY position, created DESC`).all(kind).map(decode); return kind === 'faculty' ? orderFaculty(rows) : rows; };
  const settings = () => ({ ...defaults, ...JSON.parse(db.prepare('SELECT payload FROM settings WHERE id = 1').get()?.payload || '{}') });
  const session = req => {
    const token = (req.headers.cookie || '').match(/(?:^|;\s*)jhss_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    return token && db.prepare('SELECT * FROM sessions WHERE token = ? AND expires > ? AND credential = ?').get(hashToken(token), Date.now(), credential);
  };
  const facultySession = req => {
    const token=(req.headers.cookie||'').match(/(?:^|;\s*)jhss_faculty_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    return token&&db.prepare('SELECT * FROM sessions WHERE token=? AND expires>? AND credential=?').get(hashToken(token),Date.now(),facultyCredential);
  };
  function audit(action, id) { db.prepare('INSERT INTO audit(action, record_id, at) VALUES (?, ?, ?)').run(action, id, new Date().toISOString()); }
  function rateLimit(req, res, scope='login',limit=8) {
    const forwarded = process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
    const key = scope+':'+hashToken(forwarded || req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    db.prepare('DELETE FROM attempts WHERE reset < ?').run(now);
    const current = db.prepare('SELECT * FROM attempts WHERE key = ?').get(key);
    if (current?.count >= limit) { res.setHeader('Retry-After', String(Math.ceil((current.reset - now) / 1000))); throw fail(429, 'Too many attempts. Please try again in 15 minutes.'); }
    db.prepare('INSERT INTO attempts(key,count,reset) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1').run(key, now + 900000);
    return key;
  }
  async function body(req, limit = 100000) {
    const chunks = []; let length = 0;
    if (Number(req.headers['content-length']) > limit) throw fail(413, 'The file or request is too large.');
    for await (const chunk of req) { length += chunk.length; if (length > limit) throw fail(413, 'The file or request is too large.'); chunks.push(chunk); }
    return Buffer.concat(chunks);
  }
  async function json(req) {
    if (!String(req.headers['content-type']).startsWith('application/json')) throw fail(415, 'Send JSON data.');
    try { const parsed = JSON.parse(await body(req)); if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw Error(); return parsed; }
    catch (error) { if (error.status) throw error; throw fail(400, 'The submitted data could not be read.'); }
  }
  function send(res, value, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
      const url = new URL(req.url, 'http://portal.local');
      const path = url.pathname;
      const social=createWinnerSocial({first:(sql,...args)=>db.prepare(sql).get(...args),all:(sql,...args)=>db.prepare(sql).all(...args),run:(sql,...args)=>db.prepare(sql).run(...args)});
      const adapter={first:(sql,...args)=>db.prepare(sql).get(...args),all:(sql,...args)=>db.prepare(sql).all(...args),run:(sql,...args)=>db.prepare(sql).run(...args)};
      const wallSocial=createWinnerSocial(adapter,{parentKind:'selfiePosts',commentKind:'selfieComments',loveKind:'selfieLoves',thumbKind:'selfieLikes'});
      const wall=createSelfieStore({...adapter,social:wallSocial,put:(id,bytes)=>writeFile(resolve(uploadDir,id),bytes,{flag:'wx'})});
      const ensureOverview=()=>seedSportsOverview({first:adapter.first,batch:entries=>{db.exec('BEGIN');try{for(const entry of entries)adapter.run(entry.sql,...entry.args);db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}}});
      let visitorToken=(req.headers.cookie||'').match(/(?:^|;\s*)jhss_visitor=([a-f0-9]{32})(?:;|$)/)?.[1];
      const visitor=()=>{if(!visitorToken){visitorToken=randomBytes(16).toString('hex');res.setHeader('Set-Cookie',`jhss_visitor=${visitorToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${production?'; Secure':''}`);}return hashToken(visitorToken);};
      if (!['GET', 'HEAD', 'POST', 'PUT', 'DELETE'].includes(req.method)) throw fail(405, 'Method not allowed.');
      // Same-origin JSON and CSRF tokens protect every authenticated mutation.
      if (!['GET', 'HEAD'].includes(req.method)) {
        const origin = req.headers.origin;
        if (!origin || new URL(origin).host !== req.headers.host || req.headers['sec-fetch-site'] === 'cross-site') throw fail(403, 'Open the admin page on this website and try again.');
      }
      if (path === '/api/site' && req.method === 'GET') {
        const unlocked=!!(session(req)||facultySession(req));
        return send(res, { settings: settings(), notices: records('notices'), faculty: unlocked?records('faculty'):[], slides: records('slides'), facultyLocked:!unlocked, facultyConfigured });
      }
      if(path==='/api/sports'&&req.method==='GET'){await ensureOverview();return send(res,{events:eventCatalog(records('sportsEvents')),winners:await social.counts(records('winners'),visitor()),overview:records('sportsOverview')});}
      if(path==='/api/selfie-wall'){
        const visitorId=visitor();if(req.method==='GET')return send(res,await wall.list(visitorId,url.searchParams.get('cursor')||''));
        if(req.method==='POST'){rateLimit(req,res,'selfie-upload-network',20);rateLimit(req,res,'selfie-upload:'+visitorId,6);const bytes=await body(req,5*1024*1024+65536),input=await parseSelfiePhoto(new Request('http://portal.local/selfie',{method:'POST',headers:{'Content-Type':req.headers['content-type']||''},body:bytes})),saved=await wall.create(input);return send(res,{post:(await wallSocial.counts([saved.post],visitorId))[0]},201);}throw fail(405,'Method not allowed.');
      }
      const wallAction=path.match(/^\/api\/selfie-wall\/([a-f0-9-]{36})\/(like|love|comments)$/);
      if(wallAction){const[,id,action]=wallAction;
        if(action==='comments'&&req.method==='GET')return send(res,await wallSocial.comments(id,url.searchParams.get('cursor')||''));
        if(req.method==='POST'){const visitorId=visitor();rateLimit(req,res,action==='comments'?'selfie-comment-network':'selfie-reaction',action==='comments'?60:120);if(action==='comments')rateLimit(req,res,'selfie-comment:'+visitorId,8);const input=await json(req);if(action!=='comments')return send(res,await wallSocial.like(id,visitorId,input.liked,action));await wallSocial.addComment(id,input);return send(res,{...await wallSocial.comments(id),...(await wallSocial.counts([{id}],visitorId))[0]},201);}throw fail(405,'Method not allowed.');
      }
      const socialRoute=path.match(/^\/api\/sports\/([a-f0-9-]{36})\/(love|comments)$/);
      if(socialRoute){const [,id,action]=socialRoute;
        if(action==='comments'&&req.method==='GET')return send(res,await social.comments(id,url.searchParams.get('cursor')||''));
        if(req.method==='POST'){const visitorId=visitor();rateLimit(req,res,action==='love'?'winner-love':'winner-comment-network',action==='love'?120:60);if(action==='comments')rateLimit(req,res,'winner-comment:'+visitorId,8);const input=await json(req);if(action==='love')return send(res,await social.like(id,visitorId,input.liked));await social.addComment(id,input);return send(res,{...await social.comments(id),...((await social.counts([{id}],visitorId))[0])},201);}
        throw fail(405,'Method not allowed.');
      }
      if(path==='/api/faculty-unlock'&&req.method==='POST'){
        if(!facultyConfigured)throw fail(503,'Faculty access is being configured. Please try again shortly.');
        const key=rateLimit(req,res,'faculty-login'),input=await json(req);
        if(typeof input.password!=='string'||!input.password.length||input.password.length>512||!timingSafeEqual(Buffer.from(hashToken(input.password),'hex'),Buffer.from(hashToken(facultyPassword),'hex')))throw fail(401,'The faculty password is incorrect. Please try again.');
        const token=randomBytes(32).toString('hex');
        db.prepare('DELETE FROM attempts WHERE key=?').run(key);
        db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
        db.prepare('INSERT INTO sessions(token,csrf,expires,credential) VALUES (?,?,?,?)').run(hashToken(token),'',Date.now()+3600000,facultyCredential);
        res.setHeader('Set-Cookie',`jhss_faculty_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600${production?'; Secure':''}`);
        return send(res,{ok:true,faculty:records('faculty')});
      }
      if(path==='/api/faculty-lock'&&req.method==='POST'){
        const current=facultySession(req);if(current)db.prepare('DELETE FROM sessions WHERE token=?').run(current.token);
        res.setHeader('Set-Cookie',`jhss_faculty_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${production?'; Secure':''}`);
        return send(res,{ok:true});
      }
      if (path === '/api/auth' && req.method === 'GET') return send(res, {kind:'password',needsSetup:false});
      if (path === '/api/login' && req.method === 'POST') {
        const attemptKey = rateLimit(req, res);
        const input = await json(req);
        const password = input.password;
        if (typeof password !== 'string' || !password.length || password.length > 512) throw fail(400, 'Enter a valid password.');
        const [salt, expected] = passwordHash.split(':');
        const actual = await scryptAsync(password, salt, 64);
        if (!timingSafeEqual(actual, Buffer.from(expected, 'hex')) || input.username !== adminUsername) throw fail(401, 'The username or password is incorrect.');
        db.prepare('DELETE FROM attempts WHERE key = ?').run(attemptKey);
        db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
        const token = randomBytes(32).toString('hex'); const csrf = randomBytes(24).toString('hex');
        db.prepare('INSERT INTO sessions(token,csrf,expires,credential) VALUES (?,?,?,?)').run(hashToken(token), csrf, Date.now() + 8 * 3600000, credential);
        res.setHeader('Set-Cookie', `jhss_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${production ? '; Secure' : ''}`);
        return send(res, { ok: true, csrf });
      }
      if (path.startsWith('/api/admin')) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        const current = session(req);
        if (!current) throw fail(401, 'Please sign in to continue.');
        if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-csrf-token'] !== current.csrf) throw fail(403, 'Please refresh this page and try again.');
        if (path === '/api/admin/session' && req.method === 'GET') return send(res, { username: adminUsername, csrf: current.csrf });
        if(path==='/api/admin/selfie-wall'&&req.method==='GET')return send(res,await wall.list('',url.searchParams.get('cursor')||'',true));
        const wallDelete=path.match(/^\/api\/admin\/selfie-wall\/([a-f0-9-]{36})$/);
        if(wallDelete&&req.method==='DELETE'){const input=await json(req),result=await wall.remove(wallDelete[1],input.updated);audit('selfie.delete',wallDelete[1]);return send(res,result);}
        const wallComments=path.match(/^\/api\/admin\/selfie-wall\/([a-f0-9-]{36})\/comments$/);
        if(wallComments&&req.method==='GET')return send(res,await wallSocial.comments(wallComments[1],url.searchParams.get('cursor')||'',true));
        const wallComment=path.match(/^\/api\/admin\/selfie-comments\/([a-f0-9-]{36})$/);
        if(wallComment&&['PUT','DELETE'].includes(req.method)){const result=req.method==='DELETE'?await wallSocial.removeComment(wallComment[1]):await wallSocial.moderate(wallComment[1],(await json(req)).status);audit('selfie-comment.'+req.method.toLowerCase(),wallComment[1]);return send(res,result);}
        const commentList=path.match(/^\/api\/admin\/winners\/([a-f0-9-]{36})\/comments$/);
        if(commentList&&req.method==='GET')return send(res,await social.comments(commentList[1],url.searchParams.get('cursor')||'',true));
        const commentModeration=path.match(/^\/api\/admin\/winner-comments\/([a-f0-9-]{36})$/);
        if(commentModeration&&req.method==='PUT'){const input=await json(req),result=await social.moderate(commentModeration[1],input.status);audit('comment.'+input.status,commentModeration[1]);return send(res,result);}
        if(commentModeration&&req.method==='DELETE'){const result=await social.removeComment(commentModeration[1]);audit('comment.delete',commentModeration[1]);return send(res,result);}
        if (path === '/api/admin/logout' && req.method === 'POST') {
          db.prepare('DELETE FROM sessions WHERE token = ?').run(current.token);
          res.setHeader('Set-Cookie', `jhss_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${production ? '; Secure' : ''}`);
          return send(res, { ok: true });
        }
        if (path === '/api/admin/export' && req.method === 'GET') {
          res.setHeader('Content-Disposition', 'attachment; filename="jaluguti-content-backup.json"');
          return send(res, { version: 1, exportedAt: new Date().toISOString(), settings: settings(), ...Object.fromEntries(kinds.map(kind => [kind, records(kind, true)])) });
        }
        if (path === '/api/admin/settings' && req.method === 'PUT') {
          const input = await json(req); const value = {};
          for (const key of Object.keys(defaults)) value[key] = text(input[key] ?? '', ['about', 'principalMessage', 'academics'].includes(key) ? 12000 : 500, key === 'schoolName');
          if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) throw fail(400, 'Please enter a valid school email address.');
          if (value.principalPhoto && !/^\/media\/[a-f0-9]{32}$/.test(value.principalPhoto)) throw fail(400, 'Choose an uploaded principal photograph.');
          if (value.principalPhoto) checkMedia(value.principalPhoto, true);
          db.prepare('INSERT INTO settings(id,payload) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(JSON.stringify(value)); audit('settings.update', 'school');
          return send(res, { ok: true });
        }
        if (path === '/api/admin/uploads' && req.method === 'POST') {
          const buffer = await body(req, 10 * 1024 * 1024 + 65536);
          const request = new Request('http://portal.local/upload', { method: 'POST', headers: { 'content-type': req.headers['content-type'] || '' }, body: buffer });
          let form; try { form = await request.formData(); } catch { throw fail(400, 'Choose a file to upload.'); }
          const file = form.get('file');
          if (!file || typeof file.arrayBuffer !== 'function' || !file.size || file.size > 10 * 1024 * 1024) throw fail(400, 'Choose a PDF, JPEG, PNG or WebP file, up to 10 MB.');
          const data = Buffer.from(await file.arrayBuffer());
          let mime = '';
          if (data.subarray(0, 5).toString() === '%PDF-') mime = 'application/pdf';
          else if (data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) mime = 'image/png';
          else if (data[0] === 255 && data[1] === 216 && data[2] === 255) mime = 'image/jpeg';
          else if (data.subarray(0,4).toString() === 'RIFF' && data.subarray(8,12).toString() === 'WEBP') mime = 'image/webp';
          if (!mime || file.type !== mime) throw fail(400, 'Upload a genuine PDF, JPEG, PNG or WebP file.');
          const id = randomBytes(16).toString('hex'); const name = String(file.name).replace(/[\x00-\x1f\x7f"\\/]/g, '').slice(0, 180) || 'document';
          await writeFile(resolve(uploadDir, id), data, { flag: 'wx' });
          db.prepare('INSERT INTO uploads(id,mime,name,size,created) VALUES (?,?,?,?,?)').run(id, mime, name,data.length, new Date().toISOString());
          return send(res, { url: `/media/${id}`, name, mime }, 201);
        }
        const match = path.match(/^\/api\/admin\/(notices|faculty|slides|winners|sportsEvents|sportsOverview)(?:\/([a-f0-9-]{36}))?$/);
        if (match) {
          const [, kind, id] = match;
          if(kind==='sportsOverview')await ensureOverview();
          if (req.method === 'GET' && !id) return send(res, { items: records(kind, true) });
          const existing = id && db.prepare('SELECT * FROM records WHERE id = ? AND kind = ?').get(id, kind);
          if (id && !existing) throw fail(404, 'This item no longer exists.');
          if ((req.method === 'POST' && !id) || (req.method === 'PUT' && id)) {
            const input = await json(req);
            if (existing && input.updated !== existing.updated) throw fail(409, 'Someone else changed this item. Reload the list before editing again.');
            const value = record(kind, input);
            if(kind==='winners'){
              const event=eventCatalog(records('sportsEvents')).find(event=>event.id===value.payload.eventId);
              if(!event)throw fail(400,'This event is unavailable. Refresh the event list.');
              value.payload.photos.forEach(photo=>checkMedia(photo,true));
              Object.assign(value.payload,{eventTitle:event.title,participants:event.participants,day:event.day});
            }
            for (const key of ['photo', 'attachment']) if (value.payload[key]&&!(kind==='sportsOverview'&&value.payload[key].startsWith('/assets/sports-week/'))) checkMedia(value.payload[key], key === 'photo');
            const recordId = id || crypto.randomUUID(); const now = new Date(Math.max(Date.now(), existing ? Date.parse(existing.updated) + 1 : 0)).toISOString();
            db.prepare('INSERT INTO records(id,kind,payload,status,position,created,updated) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,status=excluded.status,position=excluded.position,updated=excluded.updated').run(recordId, kind, JSON.stringify(value.payload), value.status, value.position, existing?.created || now, now);
            audit(`${kind}.${id ? 'update' : 'create'}`, recordId);
            return send(res, { item: decode(db.prepare('SELECT * FROM records WHERE id = ?').get(recordId)) }, id ? 200 : 201);
          }
          if (req.method === 'DELETE' && id) {
            const input = await json(req);
            if (input.updated !== existing.updated) throw fail(409, 'Someone else changed this item. Reload the list before deleting.');
            db.prepare('DELETE FROM records WHERE id = ?').run(id); audit(`${kind}.delete`, id); return send(res, { ok: true });
          }
        }
        throw fail(404, 'Page not found.');
      }
      if (path.startsWith('/api/')) throw fail(404, 'Page not found.');
      if (!['GET', 'HEAD'].includes(req.method)) throw fail(405, 'Method not allowed.');
      const mediaMatch = path.match(/^\/media\/([a-f0-9]{32})$/);
      if (mediaMatch) {
        const id = mediaMatch[1]; const upload = db.prepare('SELECT * FROM uploads WHERE id = ?').get(id);
        const publicReference = db.prepare("SELECT 1 FROM records WHERE kind!='faculty' AND status='published' AND (json_extract(payload,'$.photo')=? OR json_extract(payload,'$.attachment')=? OR EXISTS(SELECT 1 FROM json_each(records.payload,'$.photos') WHERE value=?)) LIMIT 1").get(path, path, path);
        const facultyPhoto=db.prepare("SELECT 1 FROM records WHERE kind='faculty' AND status='published' AND json_extract(payload,'$.photo')=? LIMIT 1").get(path);
        if (!upload || (!publicReference && settings().principalPhoto !== path && !session(req) && !(facultyPhoto&&facultySession(req)))) throw fail(404, 'File not found.');
        const data = await readFile(resolve(uploadDir, id));
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        res.writeHead(200, { 'Content-Type': upload.mime, 'Content-Length': data.length, 'Cache-Control': 'private, no-store', 'Content-Disposition': `${upload.mime === 'application/pdf' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(upload.name)}` });
        return res.end(req.method === 'HEAD' ? undefined : data);
      }
      const filePath = path === '/' ? 'index.html' : ['/admin', '/admin/'].includes(path) ? 'admin.html' : decodeURIComponent(path).slice(1);
      const publicRoot = resolve(root, 'public'); const absolute = resolve(publicRoot, filePath);
      if (!absolute.startsWith(publicRoot + sep) || !mimeTypes[extname(absolute)]) throw fail(404, 'Page not found.');
      const data = await readFile(absolute);
      if (filePath === 'admin.html') res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.writeHead(200, { 'Content-Type': mimeTypes[extname(absolute)], 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      const status = error.status || (error.code === 'ENOENT' ? 404 : 500);
      if (status === 500) console.error('Portal request failed:', error.message);
      if (!res.headersSent) send(res, { error: status === 500 ? 'The server could not complete this request. Please try again.' : status === 404 ? 'Page or file not found.' : error.message }, status);
      else res.end();
    }
  });
  function checkMedia(path, imageOnly) {
    const item = db.prepare('SELECT mime FROM uploads WHERE id = ?').get(path.slice(7));
    if (!item || (imageOnly && !item.mime.startsWith('image/'))) throw fail(400, imageOnly ? 'Choose an uploaded photograph.' : 'The attached file is missing. Please upload it again.');
  }
  server.requestTimeout = 60000; server.headersTimeout = 30000;
  server.on('close', () => db.close());
  return { server, dataDir };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server } = await createPortal();
  const host = process.env.HOST || '127.0.0.1'; const port = Number(process.env.PORT || 3100);
  server.listen(port, host, () => console.log(`School portal: http://${host}:${port}\nAdmin: http://${host}:${port}/admin`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
}
