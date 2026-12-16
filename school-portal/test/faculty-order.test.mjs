import {test} from 'node:test';
import assert from 'node:assert/strict';
import {record,orderFaculty} from '../common.mjs';
import {prepareFacultyImport} from '../public/assets/faculty-import.js';
test('school joining dates are validated and determine chronological order independently of display position',()=>{
 const base={name:'Teacher',designation:'Teacher',subject:'',qualifications:'',biography:'',photo:''};
 assert.equal(record('faculty',{...base,joiningDate:'2024-02-29'}).payload.joiningDate,'2024-02-29');
 for(const joiningDate of ['2025-02-29','2024-02-31','23/05/2022','not a date'])assert.throws(()=>record('faculty',{...base,joiningDate}),e=>e.status===400);
 assert.equal(record('faculty',base).payload.joiningDate,'');
 const profiles=[{id:'4',name:'Unknown',position:0},{id:'3',name:'Zed',joiningDate:'2022-05-23',position:0},{id:'2',name:'Amy',joiningDate:'2022-05-23',position:1},{id:'1',name:'Senior',joiningDate:'1993-05-17',position:9999}];
 assert.deepEqual(orderFaculty(profiles).map(p=>p.id),['1','2','3','4']);assert.equal(profiles[0].id,'4','sorting must not mutate input');
});
test('faculty imports match existing names, preserve photos, reject duplicates and discard unrelated private fields',()=>{
 const previous={id:'abc',name:'Abdullah Al Mamun',updated:'version',photo:'/media/'+'a'.repeat(32),biography:'Existing biography'};
 const input=[{name:'Abdullah  Al Mamun',designation:'Teacher',joiningDate:'2022-05-23',mobile:'private',birthday:'private'}];
 const [row]=prepareFacultyImport(input,[previous]);assert.equal(row.previous.id,'abc');assert.equal(row.payload.photo,previous.photo);assert.equal(row.payload.biography,previous.biography);assert.equal('mobile' in row.payload,false);assert.equal('birthday' in row.payload,false);
 assert.throws(()=>prepareFacultyImport([...input,...input],[previous]),/Duplicate name/);assert.throws(()=>prepareFacultyImport([{...input[0],joiningDate:'2025-02-29'}],[]),/joining date/);
 assert.throws(()=>prepareFacultyImport(input,[previous,{...previous,id:'other'}]),/More than one/);
 const photo=new File(['photo'],'abdullah-al-mamun.jpg',{type:'image/jpeg'});assert.equal(prepareFacultyImport(input,[],[photo])[0].file,photo);
});
