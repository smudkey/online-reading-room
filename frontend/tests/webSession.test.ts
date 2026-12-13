import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSessionScope} from '../src/webSession.ts';

test('a delayed library response from A cannot replace B after logout and login',async()=>{
 const session=createSessionScope();session.setIdentity('A');
 let finishA!:(books:string[])=>void;
 const responseA=new Promise<string[]>(resolve=>{finishA=resolve;});
 const ownsA=session.capture();let visible=['A book'];
 const pending=responseA.then(books=>{if(ownsA())visible=books;});
 session.invalidate();session.setIdentity('B');visible=['B book'];
 finishA(['A private book']);await pending;
 assert.deepEqual(visible,['B book']);
});

test('an old auth status cannot restore A after a new auth check confirms B',()=>{
 const session=createSessionScope();session.setIdentity('A');
 const oldStatus=session.beginAuthCheck();session.invalidate();
 const currentStatus=session.beginAuthCheck();assert.equal(currentStatus(),true);
 session.setIdentity('B');assert.equal(oldStatus(),false);
});

test('overlapping auth checks accept only the newest response',()=>{
 const session=createSessionScope();const earlier=session.beginAuthCheck(),latest=session.beginAuthCheck();
 assert.equal(earlier(),false);assert.equal(latest(),true);
});

test('membership refresh for the same identity preserves valid data requests',()=>{
 const session=createSessionScope();session.setIdentity('A');const request=session.capture();
 session.setIdentity('A');assert.equal(request(),true);
 session.invalidate();session.setIdentity('A');assert.equal(request(),false);
});
