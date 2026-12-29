// Prüft das Server-Skript der gemeinsamen Live-Sammlung in einem echten Postgres (WebAssembly, kein Docker nötig).
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
test('supabase/setup.sql in echtem Postgres (PGlite): Rechte, Differenzen, Vorgangs-IDs, Limits', async () => {
const db = new PGlite({ extensions: { pgcrypto } });
const ok = (c, m) => assert.ok(c, m);
await db.exec(`
create schema extensions; create schema auth;
create role anon nologin; create role authenticated nologin;
grant usage on schema public, extensions, auth to anon, authenticated;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
create publication supabase_realtime;
`);
const sql = readFileSync(new URL('../supabase/setup.sql', import.meta.url), 'utf8');
await db.exec(sql);
await db.exec(sql); // zweimal ausführbar
ok(true, 'setup.sql läuft (zweimal)');
const U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222', U3 = '33333333-3333-4333-8333-333333333333';
const as = async (uid, q, p = []) => { await db.exec(`reset role; set request.uid = '${uid || ''}'; set role ${uid ? 'authenticated' : 'anon'};`); try { return await db.query(q, p); } finally { await db.exec('reset role'); } };
const fails = async (uid, q, p, re, m) => { try { await as(uid, q, p); ok(false, m + ' (kein Fehler)'); } catch (e) { ok(re.test(e.message), m + ' → ' + e.message); } };
const CODE = 'ABCDEFGHJKMNPQRS';
const r = (await as(U1, 'select public.mtg_create_room($1,$2,$3) as r', [CODE, 'Tim & Feli', 'Tim'])).rows[0].r;
ok(r.name === 'Tim & Feli' && r.members === 1, 'create_room');
const room = r.id;
await fails(null, 'select public.mtg_create_room($1,$2,$3)', [CODE+'X', 'x', ''], /permission denied/, 'anon darf nicht erstellen');
await fails(U1, 'select public.mtg_create_room($1,$2,$3)', ['SHORT', 'x', ''], /invalid code/, 'kurzer Code');
const j = (await as(U2, 'select public.mtg_join_room($1,$2) as r', ['abcd-efgh-jkmn-pqrs', 'Feli'])).rows[0].r;
ok(j.id === room && j.members === 2, 'join mit formatiertem Code');
await fails(U3, 'select public.mtg_join_room($1,$2)', ['ZZZZZZZZZZZZZZZZ', 'x'], /room not found/, 'falscher Code');
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OP1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', OP2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
let out = (await as(U1, 'select public.mtg_push($1,$2,$3) as r', [room, OP1, JSON.stringify([{ id: ID, nonfoil: 2, foil: 0, etched: 0, meta: { identity: 'x', name: 'Blitz' } }, { id: 'basic:Snow-Covered Plains', nonfoil: 5 }])])).rows[0].r;
ok(out.length === 2 && out[0].nonfoil === 2 && out[0].rev === 1, 'push neu');
out = (await as(U1, 'select public.mtg_push($1,$2,$3) as r', [room, OP1, JSON.stringify([{ id: ID, nonfoil: 2 }])])).rows[0].r;
ok(out[0].nonfoil === 2 && out[0].rev === 1, 'gleiche Vorgangs-ID zählt nicht doppelt');
out = (await as(U2, 'select public.mtg_push($1,$2,$3) as r', [room, OP2, JSON.stringify([{ id: ID, nonfoil: -5, foil: 1 }])])).rows[0].r;
ok(out[0].nonfoil === 0 && out[0].foil === 1 && out[0].rev === 2 && out[0].meta.name === 'Blitz', 'Differenz, nicht unter 0, meta bleibt');
await fails(U3, 'select public.mtg_push($1,$2,$3)', [room, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '[]'], /not a member/, 'Fremder darf nicht schreiben');
await fails(U1, 'select public.mtg_push($1,$2,$3)', [room, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', JSON.stringify([{ id: '../x', nonfoil: 1 }])], /check constraint/, 'ungültige ID');
await fails(U1, 'select public.mtg_push($1,$2,$3)', [room, 'ffffffff-ffff-4fff-8fff-ffffffffffff', JSON.stringify([{ id: ID, nonfoil: 100000 }])], /invalid delta/, 'zu große Änderung');
await fails(U1, 'select public.mtg_push($1,$2,$3)', [room, 'ffffffff-ffff-4fff-8fff-fffffffffff1', JSON.stringify([{ id: ID, meta: { x: 'y'.repeat(5000) } }])], /check constraint/, 'zu große Meta');
// Lesen per RLS
ok((await as(U2, 'select * from public.shared_cards')).rows.length === 2, 'Mitglied liest');
ok((await as(U3, 'select * from public.shared_cards')).rows.length === 0, 'Fremder liest nichts');
ok((await as(U3, 'select * from public.rooms')).rows.length === 0, 'Fremder sieht keine Räume');
await fails(null, 'select * from public.shared_cards', [], /permission denied/, 'anon liest nichts');
await fails(U1, 'update public.shared_cards set nonfoil = 99', [], /permission denied/, 'direktes Schreiben verboten');
await fails(U1, 'insert into public.room_members(room, user_id) values ($1, $2)', [room, U3], /permission denied/, 'sich nicht selbst eintragen');
await fails(U3, 'select * from public.room_ops', [], /permission denied/, 'room_ops unsichtbar');
ok((await as(U1, 'select * from public.room_members')).rows.length === 2, 'Mitglieder sichtbar für Mitglied');
// Verlassen
await as(U2, 'select public.mtg_leave_room($1)', [room]);
ok((await as(U2, 'select * from public.shared_cards')).rows.length === 0, 'nach Verlassen kein Zugriff');
await as(U1, 'select public.mtg_leave_room($1)', [room]);
ok((await db.query('select count(*)::int c from public.shared_cards')).rows[0].c === 2, 'Sammlung bleibt erhalten, auch wenn niemand mehr verbunden ist');
ok((await as(U2, 'select public.mtg_join_room($1,$2) as r', [CODE, 'Feli'])).rows[0].r.id === room, 'Dauerlink funktioniert weiter');
ok((await as(U2, 'select * from public.shared_cards')).rows.length === 2, 'alle Karten wieder da');
// Limits
for (let i = 0; i < 5; i++) await as(U3, 'select public.mtg_create_room($1,$2,$3)', ['ROOMCODE' + 'ABCDEFGH'.slice(0, 8) + i, 'r' + i, '']);
await fails(U3, 'select public.mtg_create_room($1,$2,$3)', ['ROOMCODEXXXXXXXXX9', 'r', ''], /too many rooms/, 'max 5 Räume');
const pub = await db.query("select tablename from pg_publication_tables where pubname='supabase_realtime'");
ok(pub.rows.some((x) => x.tablename === 'shared_cards'), 'Realtime-Publikation');
await db.close(); // sonst wartet Node noch ~10 s auf offene WASM-Handles
});
