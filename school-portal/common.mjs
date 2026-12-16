import { sportsEvents } from './public/assets/sports-events.js';
import { overviewDefaults } from './public/assets/sports-overview-defaults.js';
export const eventCatalog = custom => [...sportsEvents,...custom.map(event=>({...event,id:event.id}))];
export const defaults = {
  schoolName: 'PM SHRI Jaluguti Higher Secondary School',
  tagline: 'Learning today. Leading tomorrow.', location: 'Jaluguti, Assam',
  about: '', principalName: '', principalMessage: '', principalPhoto: '',
  address: '', email: '', officeHours: '', academics: '',
  classes: 'VI–XII', medium: 'Assamese', udise: '18090301202', management: 'Department of Education'
};
export const kinds = ['notices', 'faculty', 'slides', 'winners', 'sportsEvents', 'winnerComments', 'sportsOverview', 'selfiePosts', 'selfieComments'];
export const fail = (status, message) => Object.assign(new Error(message), { status });
export const orderFaculty = items => [...items].sort((a,b) => (a.joiningDate || '9999-12-31').localeCompare(b.joiningDate || '9999-12-31') || a.name.localeCompare(b.name, 'en', {sensitivity:'base'}) || a.id.localeCompare(b.id));
export const text = (value, max, required = false) => {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw fail(400, 'Please check the required fields and their length.');
  return value.trim();
};
export function record(kind, body) {
  const status = ['draft', 'published'].includes(body.status) ? body.status : 'draft';
  const position = Number.isSafeInteger(body.position) && body.position >= 0 && body.position < 10000 ? body.position : 0;
  const media = value => { if (!value) return ''; if (!/^\/media\/[a-f0-9]{32}$/.test(value)) throw fail(400, 'Choose a file uploaded to this portal.'); return value; };
  let payload;
  if (kind === 'notices') {
    const category = ['General', 'Admission', 'Examination', 'Academic', 'Event'].includes(body.category) ? body.category : 'General';
    const date = text(body.date, 10, true);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw fail(400, 'Choose a valid notice date.');
    payload = { title: text(body.title, 180, true), body: text(body.body, 16000), date, category, pinned: !!body.pinned, attachment: media(body.attachment), attachmentName: text(body.attachmentName || '', 200) };
  } else if (kind === 'faculty') {
    const joiningDate = text(body.joiningDate || '', 10);
    if (joiningDate && (!/^\d{4}-\d{2}-\d{2}$/.test(joiningDate) || Number.isNaN(Date.parse(joiningDate)) || new Date(`${joiningDate}T00:00:00Z`).toISOString().slice(0,10) !== joiningDate)) throw fail(400, 'Choose a valid date of joining this school.');
    payload = { name: text(body.name, 120, true), designation: text(body.designation, 120, true), subject: text(body.subject, 100), qualifications: text(body.qualifications, 300), biography: text(body.biography, 5000), photo: media(body.photo), joiningDate };
  } else if (kind === 'winners') {
    const eventId=text(body.eventId,80,true);
    if(!/^(sw2026-\d{2}|[a-f0-9-]{36})$/.test(eventId)||![1,2,3].includes(body.rank))throw fail(400,'Select an event and first, second or third position.');
    if(!Array.isArray(body.photos)||!body.photos.length||body.photos.length>6)throw fail(400,'Choose between one and six winner photographs.');
    payload={eventId,rank:body.rank,name:text(body.name||'',180),photos:[...new Set(body.photos.map(media))]};
    if(payload.photos.some(photo=>!photo))throw fail(400,'Upload a winner photograph.');
  } else if (kind === 'sportsEvents') {
    if(![1,2,3].includes(body.day))throw fail(400,'Choose an event day.');
    payload={title:text(body.title,120,true),participants:text(body.participants||'',100),day:body.day,time:text(body.time||'',30)};
  } else if(kind==='sportsOverview'){
    const photo=overviewDefaults.some(item=>item.photo===body.photo)?body.photo:media(body.photo);
    if(!photo)throw fail(400,'Choose an overview photograph.');
    payload={title:text(body.title,120,true),caption:text(body.caption||'',300),alt:text(body.alt,300,true),photo};
  } else {
    payload = { title: text(body.title, 120, true), caption: text(body.caption, 300), alt: text(body.alt, 300, true), photo: media(body.photo) };
    if (!payload.photo) throw fail(400, 'Upload a photograph for this slide.');
  }
  return { payload, status, position };
}
