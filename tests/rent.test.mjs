import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

test('Affitto in Casa, pagamenti anticipati, saldo e annullamento', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const one = async sql => (await db.query('select '+sql+' as x')).rows[0].x;
  await db.exec('create role anon; create role authenticated;');
  for (const name of readdirSync('supabase/migrations').sort()) {
    let sql = readFileSync('supabase/migrations/'+name,'utf8').replace('CREATE EXTENSION IF NOT EXISTS "pgcrypto";','');
    if (name.endsWith('rent_advances.sql')) {
      await db.exec(`
        set request.headers = '{"x-device-token":"mock"}';
        insert into devices(label,token_hash) values('test',device_token_hash());
        insert into settlements(amount,settled_by,settled_at) values(1500,'Matteo','2026-12-16');
        insert into expenses(amount,created_by,category,created_at,notes,settlement_id)
          select 1800,person,'Casa','2026-02-15 12:00Z','Affitto da febbraio fino a luglio',id
          from settlements cross join unnest(array['Matteo','Elena']) person;
        insert into expenses(amount,created_by,category,created_at,notes,settlement_id)
          select 3000,'Matteo','Casa','2026-07-03 16:34:14.434173Z','Da agosto a dicembre (5 mesi)',id from settlements;
        set mock.today='2026-12-25 12:00Z';`);
      sql=sql.replace(/now\(\)|clock_timestamp\(\)/g,"current_setting('mock.today')::timestamptz");
    }
    await db.exec(sql);
  }
  await db.exec('set role anon');
  const page=await one('household_page()');
  assert.equal(page.count,11);
  assert.equal(page.total,6600);
  assert.equal(page.categories.Casa,6600);
  assert.equal(page.diff,0);
  assert.ok(page.expenses.every(e=>e.automatic && e.amount===600 && e.settlement_id));
  assert.equal((await one('export_history()')).count,12);
  await assert.rejects(db.exec("insert into rent_advances(month_start) values('2026-12-01')"));
  await db.exec("insert into rent_advances(month_start) values('2027-01-01') returning month_start");
  assert.deepEqual((await one('rent_balance()')).prepaid,['2027-01-01']);
  await db.exec("set mock.today='2027-01-12 12:00Z';delete from rent_advances");
  assert.equal((await one('rent_balance()')).diff,0);
  await db.exec("set mock.today='2027-02-13 12:00Z'");
  assert.equal((await one('rent_balance()')).diff,300);
  assert.equal((await one('household_page()')).total,7800);
  const last=page.settlements[0].id;
  const paid=await one(`settle_household('Elena',600,0,'${last}')`);
  assert.equal((await one('rent_balance()')).diff,0);
  await one(`delete_settlement('${paid}')`);
  assert.equal((await one('rent_balance()')).diff,300);
  await db.exec("set request.headers='{}'");
  await assert.rejects(one('rent_balance()'),/autorizzato/);
  await assert.rejects(db.exec("insert into rent_advances(month_start) values('2027-03-01')"));
});

import { firstOpen, monthKey, monthPhrase, rentStatus } from '../src/lib/rent.ts';

test('Il riquadro segue le quote anticipate e i conguagli in ora italiana', () => {
  const paid = Array.from({length: 8}, (_, i) => monthKey(firstOpen + i));
  for (const month of [firstOpen - 1, firstOpen, firstOpen + 7]) {
    const status = rentStatus(month, paid);
    assert.ok(status.settled);
    assert.equal(monthPhrase(status.through), 'ad agosto 2027');
    assert.equal(monthPhrase(status.next), 'a settembre 2027');
  }
  const september = firstOpen + 8;
  assert.equal(rentStatus(september, paid).settled, false);
  assert.equal(rentStatus(september, paid, '2027-08-31T21:59Z').settled, false);
  assert.equal(rentStatus(september, paid, '2027-08-31T22:00Z').settled, true);
  assert.equal(rentStatus(september, []).through, null);
});
