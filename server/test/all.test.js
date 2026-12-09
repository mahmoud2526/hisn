import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, squeeze, localCheck, compileWordList, isCrisis, hasLink, hasPhone } from '../src/localFilter.js';
import { moderate, _resetWordCache } from '../src/moderate.js';
import { handle } from '../src/index.js';

const words = compileWordList(['غبي', 'حمار', 'stupid', 'idiot']);

test('normalize unifies Arabic variants and strips diacritics', () => {
  assert.equal(normalize('أَهْلاً'), 'اهلا');
  assert.equal(normalize('مدرسة'), 'مدرسه');
  assert.equal(normalize('٠١٢٣'), '0123');
});

test('squeeze defeats spacing, tatweel, repeats and leetspeak', () => {
  assert.equal(squeeze('غ.ب.ي'), 'غبي');
  assert.equal(squeeze('غـــبـــيييي'), 'غبي');
  assert.equal(squeeze('s t u u u p i d'), 'stupid');
  assert.equal(squeeze('$tup1d'), 'stupid');
});

test('local check blocks bad words in disguise', () => {
  assert.equal(localCheck('انت غ ب ي جدا', words).reason, 'bad_word');
  assert.equal(localCheck('You are STUUUPID', words).reason, 'bad_word');
  assert.equal(localCheck('id1ot', words).reason, 'bad_word');
});

test('local check allows normal recovery talk', () => {
  for (const t of ['اليوم 45 والحمد لله', 'الأيام الأولى صعبة جدًا، أي نصيحة؟', 'I relapsed yesterday but I am back', 'خليك قوي يا بطل']) {
    assert.equal(localCheck(t, words).action, 'allow', t);
  }
});

test('short words only match whole tokens', () => {
  const w = compileWordList(['كلب']);
  assert.equal(localCheck('يا كلب', w).action, 'block');
  assert.equal(localCheck('كلبي الصغير نايم', w).action, 'allow');
});

test('links and phone numbers are blocked', () => {
  assert.ok(hasLink('ادخل www.example.com'));
  assert.ok(hasLink('t.me/someone'));
  assert.ok(hasLink('example dot com'));
  assert.ok(hasLink('كلمني @user_name'));
  assert.ok(hasPhone('رقمي ٠١٠ ١٢٣ ٤٥ ٦٧٨'));
  assert.ok(hasPhone('+20 100-123-4567'));
  assert.ok(!hasPhone('اليوم 120 من 365'));
  assert.equal(localCheck('كلمني 01012345678', words).reason, 'phone');
});

test('crisis detection', () => {
  assert.ok(isCrisis('حاسس اني عايز اموت'));
  assert.ok(isCrisis('I want to die'));
  assert.ok(!isCrisis('الرغبة هتموتني بس هقاوم'));
});


test('moderate: local rules and crisis without any AI service', async () => {
  const env = { FETCH: async () => { throw new Error('no network calls allowed'); } };
  assert.equal((await moderate(env, 'انت غبي')).action, 'block');
  assert.equal((await moderate(env, 'عايز اموت')).action, 'support');
  assert.equal((await moderate(env, 'صباح الخير')).action, 'allow');
});
test('moderate: contact apps are blocked', async () => {
  assert.equal((await moderate({}, 'ابعتلي على الواتس')).action, 'block');
});
function memKV() {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); } };
}

function req(path, body, headers = {}) {
  return new Request('https://x.test' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hisn-key': 'k', 'x-device-id': 'device_12345', ...headers },
    body: JSON.stringify(body)
  });
}

test('names: local rules', async () => {
  const { localNameCheck, randomName } = await import('../src/names.js');
  const r = (n, o) => localNameCheck(n, o).reason;
  assert.equal(r('محمود'), 'too_short');
  assert.equal(r('صقر_العزم_27'), null);
  assert.equal(r('Mahmoud_99'), null);
  assert.equal(r('كلمني_واتس_0101'), 'contact');
  assert.equal(r('ahmed01012345678'), 'contact');
  assert.equal(r('حصن_الرسمي'), 'reserved');
  assert.equal(r('ضوء_الفجر_اللي_مش_بيخلص_ابدا'), 'too_long');
  assert.equal(r('روح!!الصبر'), 'chars');
  assert.equal(r('حمار_الصبر_1'), 'bad_word');
  assert.equal(r('نجم_الفجر', { taken: ['نجم الفجر'] }), 'taken');
  for (let i = 0; i < 50; i++) assert.equal(localNameCheck(randomName(i % 2 ? 'f' : 'm')).ok, true);
});

test('blocklist: deltas merge, up to date, too old -> snapshot', async () => {
  const { blocklistSince, cleanDomain } = await import('../src/blocklist.js');
  const kv = memKV();
  await kv.put('bl:version', '3');
  await kv.put('bl:delta:1', JSON.stringify({ add: ['a.com'] }));
  await kv.put('bl:delta:2', JSON.stringify({ add: ['https://www.B.com/x', 'bad domain'], remove: ['a.com'] }));
  await kv.put('bl:delta:3', JSON.stringify({ add: ['c.net'] }));
  const env = { BLOCKLIST: kv, BLOCKLIST_SNAPSHOT_URL: 'https://cdn.x/bl.txt' };
  assert.deepEqual(await blocklistSince(env, 1), { version: 3, add: ['b.com', 'c.net'], remove: ['a.com'] });
  assert.equal((await blocklistSince(env, 3)).upToDate, true);
  assert.equal((await blocklistSince(env, 0)).full, true);
  assert.equal(cleanDomain('not a domain'), null);
  const res = await handle(req('/v1/blocklist', { since: 2 }), { ...env });
  assert.deepEqual(await res.json(), { version: 3, add: ['c.net'], remove: [] });
});

test('privacy: no cloud helper; errors log no bodies', async () => {
  const h = await handle(req('/v1/helper', { messages: [{ role: 'user', content: 'سر' }] }), {});
  assert.equal(h.status, 410);
  const logged = [];
  const orig = console.error; console.error = (...a) => logged.push(a.join(' '));
  await handle(req('/v1/blocklist', { since: 1 }), { BLOCKLIST: { get: async () => { throw Object.assign(new Error('kv_down'), { body: 'سر شخصي جدا', status: 500 }); } } });
  console.error = orig;
  assert.ok(logged.length === 1 && !logged[0].includes('سر شخصي'));
});

test('regression (review): more crisis phrasings go to support, contact requests still blocked', async () => {
  for (const t of ['مش عايز أعيش', 'مبقتش عايز أكمل حياتي', 'نفسي أموت', 'I don\'t want to live anymore', 'مش عايزة اعيش خلاص']) {
    assert.ok(isCrisis(t), t);
  }
  assert.ok(!isCrisis('مش عايز أكمل في الشغل ده'));
  assert.equal((await moderate({}, 'مسحت واتساب عشان أركز')).action, 'allow');
  assert.equal((await moderate({}, 'كلمني واتس')).action, 'block');
  assert.equal((await moderate({}, 'ضيفني على سناب')).action, 'block');
});
