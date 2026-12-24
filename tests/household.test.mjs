import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { editedTimestamp, italianDay } from '../src/lib/dates.ts';

test('La modifica delle note conserva ora e precisione, anche a cavallo della mezzanotte', () => {
  const original = '2026-07-14T22:30:01.123456Z';
  assert.equal(italianDay(original), '2026-07-15');
  assert.equal(editedTimestamp(original,'2026-07-15'),original);
  assert.equal(editedTimestamp(original,'2026-03-29'),'2026-03-29T10:00:00.000Z');
  assert.equal(editedTimestamp(original,'2026-10-25'),'2026-10-25T11:00:00.000Z');
});

test('Migrazioni, accesso, storico e saldo su Postgres isolato', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const query = async sql => (await db.query(sql)).rows[0];
  const page = async (n=0) => (await query('select household_page('+n+') as p')).p;
  await db.exec('create role anon; create role authenticated;');
  for (const name of readdirSync('supabase/migrations').sort()) {
    if (name.endsWith('guard_settlement_balance.sql')) {
      await db.exec(`
        insert into expenses(amount,created_by,created_at) values(12,'Elena','2025-01-01');
        insert into settlements(amount,settled_by,settled_at) values(6,'Matteo','2025-01-02');
        insert into expenses(amount,created_by,created_at)
          select 1,'Matteo','2026-04-04T16:00Z' from generate_series(1,1001);`);
    }
    // gen_random_uuid is built into Postgres.
    await db.exec(readFileSync('supabase/migrations/'+name,'utf8')
      .replace('CREATE EXTENSION IF NOT EXISTS "pgcrypto";',''));
  }
  await db.exec(`grant select,insert on expenses to anon; grant select on settlements to anon;
    set role anon;`);
  await assert.rejects(page(), /autorizzato/);
  await assert.rejects(query("select settle_household('Matteo',1,0,null)"),/autorizzato/);
  await db.exec(`reset role; set request.headers = '{"x-device-token":"mock"}';
    insert into devices(label,token_hash) values('test',device_token_hash()); set role anon;`);
  await db.exec("insert into expenses(amount,created_by,created_at) values(3,'Elena',now()+interval '1 year')");
  const first = await page();
  const last = first.settlements[0].id;
  assert.equal(first.settlements[0].creditor,'Elena');
  assert.equal(first.total,1016);
  assert.equal(first.diff,500.5);
  assert.equal(first.monthly['2026-04'],1001);
  const ids = new Set();
  for(let i=0;i<21;i++) for(const row of (await page(i)).expenses) ids.add(row.id);
  assert.equal(ids.size,1003);
  await assert.rejects(query("insert into settlements(amount,settled_by) values(1,'Elena')"));
  const settle = () => query("select settle_household('Elena',1001,0,'"+last+"') as id");
  await db.exec("insert into expenses(amount,created_by,created_at) values(10,'Elena','2024-01-01')");
  await assert.rejects(settle(), /cambiato/);
  assert.equal((await page()).diff,495.5);
  const close = () => query("select settle_household('Elena',1001,10,'"+last+"') as id");
  const {id} = await close();
  await assert.rejects(close(),/cambiato/);
  assert.equal((await page()).diff,0);
  const exp = first.expenses[1].id;
  await assert.rejects(query("select delete_expense('"+exp+"')"),/saldata/);
  await assert.rejects(query("select update_expense('"+exp+"',3,'Altro',now(),null)"),/saldata/);
  await query("select update_expense('"+exp+"',1,'Altro',now(),'nota')");
  assert.equal((await page()).diff,0);
  await assert.rejects(query("select delete_settlement('"+last+"')"),/ultimo/);
  await query("select delete_settlement('"+id+"')");
  assert.equal((await page()).diff,495.5);
  const uuid = '980b1224-90f4-4d4a-9b6f-6a93fa34b311';
  const save = (amount=7) => query(`select save_expense('${uuid}',${amount},'Casa','Matteo','test') id`);
  const trash = async () => (await query('select expense_trash() as list')).list;
  const remove = async () => (await query(`select trash_expense('${uuid}') ticket`)).ticket;
  const restore = ticket => query(`select restore_expense('${ticket}') id`);
  const count = (await page()).count;
  assert.equal((await save()).id,uuid);
  assert.equal((await save()).id,uuid);
  await assert.rejects(save(8),/diversi/);
  assert.equal((await page()).count,count+1);
  const original = (await page()).expenses.find(x=>x.id===uuid);
  const ticket = await remove();
  assert.equal((await page()).count,count);
  assert.deepEqual((await trash()).map(x=>x.archive_id),[ticket]);
  await assert.rejects(save(),/eliminata/);
  await assert.rejects(remove(),/disponibile/);
  await db.exec("set request.headers = '{}'");
  for(const action of [trash,save,remove,()=>restore(ticket)]) await assert.rejects(action(),/autorizzato/);
  await db.exec(`set request.headers = '{"x-device-token":"mock"}'`);
  assert.equal((await restore(ticket)).id,uuid);
  assert.deepEqual((await page()).expenses.find(x=>x.id===uuid),original);
  assert.deepEqual(await trash(),[]);
  await assert.rejects(restore(ticket),/disponibile/);
  const second = await remove();
  await assert.rejects(restore(ticket),/disponibile/);
  await db.exec(`reset role; update expenses_archive set archived_at=now()-interval '31 days'
    where id='${uuid}'; set role anon;`);
  assert.deepEqual(await trash(),[]);
  await assert.rejects(restore(second),/disponibile/);

});

test('Una bozza per persona, con ID stabile anche dopo riapertura', async () => {
  const {newDraft, storeDraft, clearDraft, loadDraft} = await import('../src/lib/draft.ts');
  const storage = new Map();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>storage.get(key),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)
  }});
  try {
    const draft = {...newDraft(),amount:'5,50',notes:'Pane',selectedCategory:'Spesa',pending:true};
    assert.ok(storeDraft('Matteo',draft));
    assert.deepEqual(loadDraft('Matteo'),draft);
    assert.equal(loadDraft('Elena').amount,'');
    clearDraft('Matteo','altra-bozza');
    assert.equal(loadDraft('Matteo').id,draft.id);
    clearDraft('Matteo',draft.id);
    assert.notEqual(loadDraft('Matteo').id,draft.id);
  } finally { delete globalThis.localStorage; }
});
