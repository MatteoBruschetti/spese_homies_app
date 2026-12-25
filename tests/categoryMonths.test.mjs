import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryMonths } from '../src/lib/categoryMonths.ts';

const expense = (event_at, amount, category = 'Casa') => ({kind: 'Spesa', event_at, amount, category});
const stats = (rows, now) => categoryMonths({rows, count: rows.length}, new Date(now));

test('Anno parziale, affitto, zero reale, conguagli e mesi non coperti', () => {
  const data = stats([
    {kind:'Conguaglio', event_at:'2025-01-01', amount:900},
    expense('2026-02-01',600), expense('2026-02-15',12.15),
    expense('2026-03-01',40,'Spesa'), expense('2026-05-01',5)
  ], '2026-04-15');
  assert.deepEqual(data.average('Casa'),[null,612.15,0,0,...Array(8).fill(null)]);
  assert.deepEqual(data.average('Spesa').slice(0,4),[null,0,40,0]);
});

test('Media dei totali per mese, anche con categoria assente in un anno', () => {
  const data = stats([
    expense('2025-03-01',20), expense('2025-03-02',30),
    expense('2025-04-01',21.01), expense('2026-03-01',10),
    expense('2026-04-01',1,'Altro')
  ],'2026-04-15');
  assert.equal(data.average('Casa')[2],30);
  assert.equal(data.average('Casa')[3],10.51);
  assert.equal(data.average('Altro')[3],0.5);
  assert.equal(data.years[1],1);
});

test('Intero storico oltre la prima pagina e confini italiani di mese e anno', () => {
  const data = stats([
    ...Array(51).fill(expense('2025-12-31T23:00:00Z',1)),
    expense('2026-06-30T22:00:00Z',19)
  ],'2026-07-01');
  assert.equal(data.average('Casa')[0],51);
  assert.equal(data.average('Casa')[6],19);
  assert.throws(() => categoryMonths({count:2,rows:[]}),/incompleto/);
});
