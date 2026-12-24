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
});
