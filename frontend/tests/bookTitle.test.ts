import assert from 'node:assert/strict';
import {test} from 'node:test';
import {shelfBookTitle} from '../src/bookTitle.ts';

test('shelf titles show eight whole characters without changing short titles',()=>{
 assert.equal(shelfBookTitle('长期赢家'),'长期赢家');
 assert.equal(shelfBookTitle('一本书读懂金融学'),'一本书读懂金融学');
 assert.equal(shelfBookTitle('长期价值：实现财富持续增值'),'长期价值：实现财…');
 assert.equal(shelfBookTitle('投资理财一点通👩‍💻进阶'),'投资理财一点通👩‍💻…');
});
