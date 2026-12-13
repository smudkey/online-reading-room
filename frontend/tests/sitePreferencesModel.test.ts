import assert from 'node:assert/strict';
import test from 'node:test';
import {readSitePreferences,resolveMessage,sitePalette} from '../src/sitePreferencesModel.ts';

test('site appearance accepts saved choices and validates corrupt data',()=>{
 assert.deepEqual(readSitePreferences('{"locale":"zh-CN","theme":"paper"}',['en-US']),{locale:'zh-CN',theme:'paper'});
 assert.deepEqual(readSitePreferences('{"locale":"fr","theme":"reader-dark"}',['fr','en-GB']),{locale:'en',theme:'system'});
 assert.deepEqual(readSitePreferences('garbage',['zh-Hant','en']),{locale:'zh-CN',theme:'system'});
 assert.equal(sitePalette('system',true),'night');
 assert.equal(sitePalette('system',false),'pine');
 assert.equal(sitePalette('paper',true),'paper');
});

test('message formatting preserves values, falls back to source and ignores prototype keys',()=>{
 const values={name:'《不翻译》',count:3};
 assert.equal(resolveMessage('馆藏 {count} 本',{'馆藏 {count} 本':'{count} books'},values),'3 books');
 assert.equal(resolveMessage('欢迎 {name}',{},values),'欢迎 《不翻译》');
 assert.equal(resolveMessage('constructor',{}),'constructor');
 assert.equal(resolveMessage('{missing}',{}),'{missing}');
});
