import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DEFAULT_FREE_DURATION,presetFreeUntil,promotionDays,shanghaiDeadline,shanghaiInput} from '../src/bookPromotion.ts';

test('default promotion lasts 15 days across a month boundary and retains Beijing wall time',()=>{
 const start=Date.parse('2026-03-31T12:15:00Z');
 assert.equal(presetFreeUntil(DEFAULT_FREE_DURATION,start),'2026-04-15T20:15');
 assert.equal(shanghaiDeadline('2026-04-15T20:15'),'2026-04-15T12:15:00Z');
 assert.equal(shanghaiInput('2026-04-15T12:15:00Z'),'2026-04-15T20:15');
});

test('day presets use the selected period and the remaining days reach zero at expiry',()=>{
 const start=Date.parse('2026-12-13T01:00:00Z');
 const end='2027-01-02T01:00:00Z';
 assert.equal(shanghaiDeadline(presetFreeUntil('20days',start)),end);
 assert.equal(promotionDays(end,start),20);
 assert.equal(promotionDays(end,Date.parse(end)),0);
});
