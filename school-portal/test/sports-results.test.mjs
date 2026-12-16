import {test} from 'node:test';
import assert from 'node:assert/strict';
import {record,eventCatalog} from '../common.mjs';
import {sportsWeekMarkup,winnersMarkup,scheduleURL,overviewMarkup} from '../public/assets/sports-week.js';
import {winnerSocialMarkup} from '../public/assets/winner-social.js';
import {readFile} from 'node:fs/promises';
test('Sports Week overview has no timer and results are grouped by event and award',()=>{
 const shell=sportsWeekMarkup();assert.doesNotMatch(shell,/countdown|role="timer"|Starts in/);assert.match(shell,/Full Schedule/);assert.match(shell,/December 17, 18, and 19, 2026/);assert.match(shell,new RegExp(scheduleURL.replaceAll('.','\\.')));
 const events=eventCatalog([]);assert.equal(events.length,47);assert.equal(new Set(events.map(e=>e.id)).size,47);
 const first=events[0],second=events[1],photo='/media/'+'a'.repeat(32);
 const html=winnersMarkup([{eventId:first.id,rank:3,name:'Third',photos:[photo],day:1},{eventId:second.id,rank:1,name:'Other',photos:[photo],day:1},{eventId:first.id,rank:1,name:'First <script>',photos:[photo],day:1}],events);
 assert.ok(html.indexOf('First &lt;script&gt;')<html.indexOf('Third'));assert.ok(html.indexOf('Third')<html.indexOf('Other'));assert.doesNotMatch(html,/<script>/);assert.match(winnersMarkup([],events),/will appear here/);assert.match(winnersMarkup([{eventId:first.id,rank:1,photos:[photo],day:1}],events,'2'),/No results in this view/);
 for(const input of [{eventId:first.id,rank:4,photos:[photo]},{eventId:first.id,rank:1,photos:[]},{eventId:first.id,rank:1,photos:['https://example.com/a.jpg']}])assert.throws(()=>record('winners',input));
});
test('winner reactions have accessible counts and removed promotional content stays absent',async()=>{
 const markup=winnerSocialMarkup({id:crypto.randomUUID(),likes:12,commentCount:3,liked:true});assert.match(markup,/aria-pressed="true"/);assert.match(markup,/View 3 comments/);assert.match(markup,/>12</);assert.match(markup,/❤️/);
 const sports=await readFile(new URL('../public/assets/sports-week.js',import.meta.url),'utf8'),site=await readFile(new URL('../public/assets/site.js',import.meta.url),'utf8'),html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 assert.doesNotMatch(sports,/Three days\. One school spirit|Play\. Cheer\. Celebrate/);assert.doesNotMatch(site,/Learning at Jaluguti|academic-section/);assert.match(html,/This website is developed by Dr\. Abdullah Al Mamun and dedicated to the all students of PM Shri Jaluguti Higher Secondary School/);
 assert.doesNotMatch(site,/Welcome to our school|school-introduction/);assert.match(sportsWeekMarkup(),/Selfie Wall/);assert.match(sportsWeekMarkup(),/NEW/);
 const slide=overviewMarkup([{photo:'/media/'+'a'.repeat(32),alt:'Test <script>',title:'Overview',caption:'Caption'}]);assert.doesNotMatch(slide,/Previous sports weeks|previous year/);assert.match(slide,/Test &lt;script&gt;/);
 const wall=winnerSocialMarkup({id:crypto.randomUUID(),thumbs:2,likes:3,commentCount:4},{kind:'selfie',thumbs:true});assert.match(wall,/data-winner-thumb/);assert.match(wall,/data-social-kind="selfie"/);assert.match(wall,/>2</);assert.match(wall,/>3</);
});
