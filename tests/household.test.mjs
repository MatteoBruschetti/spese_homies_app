import { historyCsv, spaceWarning } from '../src/lib/history.ts';
import { cents, parseAmount } from '../src/lib/money.ts';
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
  await db.exec(`grant select on expenses to anon; grant select on settlements to anon;
    set role anon;`);
  const balanceOnly = async () => (await query('select household_balance() as b')).b;
  const exportHistory = async () => (await query('select export_history() as h')).h;
  const usage = async () => (await query('select database_usage_bytes() as bytes')).bytes;
  for (const action of [balanceOnly,exportHistory,usage]) await assert.rejects(action(),/autorizzato/);
  await assert.rejects(page(), /autorizzato/);
  await assert.rejects(query("select settle_household('Matteo',1,0,null)"),/autorizzato/);
  await db.exec(`reset role; set request.headers = '{"x-device-token":"mock"}';
    insert into devices(label,token_hash) values('test',device_token_hash()); set role anon;`);
  await assert.rejects(query("insert into expenses(amount,created_by) values(1,'Elena')"));
  await db.exec("reset role; insert into expenses(amount,created_by,created_at) values(3,'Elena',now()+interval '1 year'); set role anon");
  const profile = async () => (await query('select device_profile() as profile')).profile;
  assert.deepEqual(await profile(),{status:'active',person:null});
  for (const [label,person] of [['mock-android-matteo','Matteo'],['mock-ios-elena','Elena'],['mock-mac-matteo','Matteo']]) {
    await db.exec(`reset role; update devices set label='${label}' where token_hash=device_token_hash(); set role anon;`);
    assert.deepEqual(await profile(),{status:'active',person});
  }
  await db.exec('reset role; update devices set revoked_at=now() where token_hash=device_token_hash(); set role anon;');
  assert.deepEqual(await profile(),{status:'revoked'});
  await assert.rejects(page(),/autorizzato/);
  await assert.rejects(query("select save_expense(gen_random_uuid(),1,'Casa','Elena',null)"),/autorizzato/);
  await assert.rejects(query('select * from devices'));
  await db.exec(`set request.headers = '{"x-device-token":"unknown"}'`);
  assert.deepEqual(await profile(),{status:'invalid'});
  await db.exec(`set request.headers = '{}'`);
  assert.deepEqual(await profile(),{status:'invalid'});
  await db.exec(`reset role; set request.headers = '{"x-device-token":"mock"}';
    update devices set revoked_at=null where token_hash=device_token_hash(); set role anon;`);
  const first = await page();
  const exported = await exportHistory();
  assert.equal(exported.count,1004);
  assert.equal(new Set(exported.rows.map(row => row.id)).size,1004);
  assert.equal(historyCsv(exported).split('\r\n').length,1006);
  assert.ok(Number(await usage()) > 0);
  assert.equal(first.categories.Altro,1016);
  assert.equal(first.expenses.length,50);
  assert.equal((await page(20)).expenses.length,3);
  assert.deepEqual(await balanceOnly(),{
    matteo:first.matteo,elena:first.elena,diff:first.diff,settlements:first.settlements
  });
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
  await db.exec("reset role; insert into expenses(amount,created_by,created_at) values(10,'Elena','2024-01-01'); set role anon");
  await assert.rejects(settle(), /cambiato/);
  assert.equal((await page()).diff,495.5);
  const close = () => query("select settle_household('Elena',1001,10,'"+last+"') as id");
  const {id} = await close();
  await assert.rejects(close(),/cambiato/);
  assert.equal((await page()).diff,0);
  const exp = first.expenses[1].id;
  const rev = async id => (await query(`select revision from expenses where id='${id}'`)).revision;
  const closed = await rev(exp);
  assert.notEqual(closed, first.expenses[1].revision);
  await assert.rejects(query(`select trash_expense('${exp}','${closed}')`),/saldata/);
  await assert.rejects(query(`select update_expense('${exp}','${closed}',3,'Altro',now(),null)`),/saldata/);
  await query(`select update_expense('${exp}','${closed}',1,'Altro',now(),'nota')`);
  assert.equal((await page()).diff,0);
  await assert.rejects(query("select delete_settlement('"+last+"')"),/ultimo/);
  await query("select delete_settlement('"+id+"')");
  assert.equal((await page()).diff,495.5);
  const uuid = '980b1224-90f4-4d4a-9b6f-6a93fa34b311';
  const save = (amount=7) => query(`select save_expense('${uuid}',${amount},'Casa','Matteo','test') id`);
  const trash = async () => (await query('select expense_trash() as list')).list;
  const remove = async () => (await query(`select trash_expense('${uuid}','${original.revision}') ticket`)).ticket;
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
  const restored = (await page()).expenses.find(x=>x.id===uuid);
  assert.notEqual(restored.revision,original.revision);
  assert.deepEqual(restored,{...original,revision:restored.revision});
  await assert.rejects(remove(),/cambiata/);
  assert.deepEqual(await trash(),[]);
  await assert.rejects(restore(ticket),/disponibile/);
  // Entrambi i telefoni hanno letto restored.revision. Solo il primo può scrivere.
  const edit = amount => query(`select update_expense('${uuid}','${restored.revision}',${amount},'Casa',now(),'nuova')`);
  await assert.rejects(edit('1.234'),/decimali/);
  await edit('1.01');
  await assert.rejects(edit('2.01'),e=>e.code==='PT409');
  await assert.rejects(query(`select trash_expense('${uuid}','${restored.revision}')`),e=>e.code==='PT409');
  const current = (await page()).expenses.find(x=>x.id===uuid);
  assert.equal(current.amount,1.01);
  assert.equal((await page()).diff,496.01);
  const second = (await query(`select trash_expense('${uuid}','${current.revision}') ticket`)).ticket;
  await assert.rejects(edit('3.01'),e=>e.code==='PT409');
  await assert.rejects(restore(ticket),/disponibile/);
  await db.exec(`reset role; update expenses_archive set archived_at=now()-interval '31 days'
    where id='${uuid}'; set role anon;`);
  assert.deepEqual(await trash(),[]);
  await assert.rejects(restore(second),/disponibile/);

  await assert.rejects(save('0.009'),/decimali/);
  await query(`select settle_household('Matteo',1001,10,'${last}')`);
  for (const who of ['Matteo','Elena']) {
    for (const amount of ['0.10','0.20','0.71']) {
      await query(`select save_expense(gen_random_uuid(),${amount},'Casa','${who}',null)`);
    }
    const balance = await page();
    assert.equal(balance.diff, who==='Matteo' ? 0.51 : -0.51);
    await query(`select settle_household('${who}',${balance.matteo},${balance.elena},'${balance.settlements[0].id}')`);
    const paid = await page();
    assert.equal(paid.diff,0);
    assert.equal((await balanceOnly()).diff,0);
    assert.equal(paid.settlements[0].amount,0.51);
    assert.equal(paid.settlements[0].creditor,who);
  }
  // La persona selezionata può differire dal titolare del dispositivo.
  await assert.rejects(query('select * from device_activity'));
  await db.exec('reset role');
  const log = await db.query(`select action,device_label from device_activity
    where record_id='${uuid}' order by event_id`);
  assert.deepEqual(log.rows.map(row=>row.action),['insert','delete','restore','update','delete']);
  assert.ok(log.rows.every(row=>row.device_label==='mock-mac-matteo'));
  const actions = await db.query(`select distinct action from device_activity where record_id='${exp}'`);
  assert.deepEqual(actions.rows.map(row=>row.action).sort(),['reopen','settle','update']);
  assert.equal((await query(`select count(*)::int as n from device_activity
    where entity='settlements' and record_id='${id}'`)).n,2);

  await db.exec(`set request.headers='{"x-device-token":"second"}';
    insert into devices(label,token_hash) values('second-elena',device_token_hash());
    set role anon;`);
  const addOne = () => query("select save_expense(gen_random_uuid(),1,'Casa','Matteo',null) id");
  const latest = (await balanceOnly()).settlements[0].id;
  for(let i=0;i<10;i++) {
    await addOne();
    const paid = await query(`select settle_household('Matteo',1,0,'${(await balanceOnly()).settlements[0].id}') id`);
    assert.notEqual(paid.id,latest);
  }
  for(let i=0;i<19;i++) await addOne();
  const thirtieth = (await addOne()).id;
  await assert.rejects(addOne(),err=>err.code==='PT429');
  assert.equal((await query(`select save_expense('${thirtieth}',1,'Casa','Matteo',null) id`)).id,thirtieth);
  const lastPaid = (await balanceOnly()).settlements[0].id;
  await assert.rejects(query(`select settle_household('Matteo',20,0,'${lastPaid}')`),err=>err.code==='PT429');
  assert.equal((await balanceOnly()).matteo,20);
  await db.exec(`set request.headers='{"x-device-token":"mock"}'`);
  await addOne();
  await db.exec(`reset role; set request.headers='{"x-device-token":"second"}';
    update device_activity set happened_at=now()-interval '11 minutes' where device_label='second-elena';
    set role anon;`);
  await addOne();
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

test('Importi in centesimi, senza troncamenti o arrotondamenti impliciti', () => {
  for (const bad of ['', '0', '-1', '1e3','1,009','12a','1.2.3','100000.01']) {
    assert.equal(parseAmount(bad),null);
  }
  assert.equal(parseAmount('100000,00'),100000);
  assert.equal(cents(parseAmount('1,15')),115);
  assert.equal(cents(parseAmount('.01')),1);
  assert.equal(cents(0.10)+cents(0.20),30);
});

test('Attivazione da link o chiave e profili validi', async () => {
  const {parseToken, parseProfile} = await import('../src/lib/device.ts');
  const token = 'ab'.repeat(32);
  assert.equal(parseToken('https://example.invalid/#t='+token), token);
  assert.equal(parseToken(' '+token.toUpperCase()+' '), token);
  assert.equal(parseToken(token+'a'), null);
  assert.equal(parseToken('https://example.invalid/?t='+token), null);
  assert.equal(parseProfile({status:'active',person:'Elena'}).person, 'Elena');
  assert.deepEqual(parseProfile({status:'revoked',person:'Matteo'}),{status:'revoked'});
  assert.throws(()=>parseProfile({status:'active',person:'Altro'}));
  assert.throws(()=>parseProfile(null));
});

test('CSV italiano completo, note multilinea e formule neutralizzate', () => {
  const row = {kind:'Spesa',id:'a',amount:3.1,event_at:'2026-06-30T23:00:00Z',
    person:'Matteo',category:'Caffè',notes:' =1+1;"ciao"\nseconda riga',settlement_id:'b'};
  const csv = historyCsv({count:1,rows:[row]});
  assert.ok(csv.startsWith('\uFEFFTipo;'));
  assert.ok(csv.includes('"2026-07-01";"3,10";"Matteo";"Caffè"'));
  assert.ok(csv.includes(`"' =1+1;""ciao""\nseconda riga"`));
  assert.throws(()=>historyCsv({count:2,rows:[row]}),/incompleto/);
  assert.equal(spaceWarning(399999999),null);
  assert.equal(spaceWarning(400000000),'orange');
  assert.equal(spaceWarning(475000000),'red');
});
