import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SPORTS_WEEK_START,sportsWeekCountdown} from '../public/assets/sports-week.js';

test('Sports Week countdown targets 8 AM India time and stops at zero',()=>{
  assert.equal(Date.parse(SPORTS_WEEK_START),Date.parse('2026-12-17T02:30:00Z'));
  assert.deepEqual(sportsWeekCountdown(Date.parse('2026-12-16T02:30:00Z')),{days:1,hours:0,minutes:0,seconds:0,started:false});
  assert.deepEqual(sportsWeekCountdown(Date.parse('2026-12-16T06:44:18Z')),{days:0,hours:19,minutes:45,seconds:42,started:false});
  assert.equal(sportsWeekCountdown(Date.parse(SPORTS_WEEK_START)-100).seconds,1,'do not show zero before the actual start');
  for(const now of [Date.parse(SPORTS_WEEK_START),Date.parse('2026-12-20T02:30:00Z')])assert.deepEqual(sportsWeekCountdown(now),{days:0,hours:0,minutes:0,seconds:0,started:true});
});
