import {test} from 'node:test';
import assert from 'node:assert/strict';
import {record,eventCatalog} from '../common.mjs';
import {sportsWeekMarkup,winnersMarkup,scheduleURL} from '../public/assets/sports-week.js';
test('Sports Week overview has no timer and results are grouped by event and award',()=>{
 const shell=sportsWeekMarkup();assert.doesNotMatch(shell,/countdown|role="timer"|Starts in/);assert.match(shell,/Full Schedule/);assert.match(shell,/December 17, 18, and 19, 2026/);assert.match(shell,new RegExp(scheduleURL.replaceAll('.','\\.')));
 const events=eventCatalog([]);assert.equal(events.length,47);assert.equal(new Set(events.map(e=>e.id)).size,47);
 const first=events[0],second=events[1],photo='/media/'+'a'.repeat(32);
 const html=winnersMarkup([{eventId:first.id,rank:3,name:'Third',photos:[photo],day:1},{eventId:second.id,rank:1,name:'Other',photos:[photo],day:1},{eventId:first.id,rank:1,name:'First <script>',photos:[photo],day:1}],events);
 assert.ok(html.indexOf('First &lt;script&gt;')<html.indexOf('Third'));assert.ok(html.indexOf('Third')<html.indexOf('Other'));assert.doesNotMatch(html,/<script>/);assert.match(winnersMarkup([],events),/will appear here/);assert.match(winnersMarkup([{eventId:first.id,rank:1,photos:[photo],day:1}],events,'2'),/No results in this view/);
 for(const input of [{eventId:first.id,rank:4,photos:[photo]},{eventId:first.id,rank:1,photos:[]},{eventId:first.id,rank:1,photos:['https://example.com/a.jpg']}])assert.throws(()=>record('winners',input));
});
