// Two checks, clear vs unclear. False positives (blocking normal recovery talk) are the costly
// error here, so they get their own list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, classifyAbuse, classifySexual } from '../src/classify.js';

const lvl = (t) => classify(t).level;

test('abuse: aimed insult is clear, undirected or soft is unclear', () => {
  assert.equal(classifyAbuse('انت غبي').level, 'clear');
  assert.equal(classifyAbuse('يا متخلف').level, 'clear');
  assert.equal(classifyAbuse('انت غ ب ي جدا').level, 'clear');
  assert.equal(classifyAbuse('you stupid').level, 'clear');
  assert.equal(classifyAbuse('enta 8aby').level, 'clear');
  assert.equal(classifyAbuse('سؤال غبي بس محتاج اعرف').level, 'unclear');
  assert.equal(classifyAbuse('يا حمار').level, 'unclear');
  assert.equal(classifyAbuse('ya 7mar').level, 'unclear');
  assert.equal(classifyAbuse('انتي فاشله ومش هتبطلي').level, 'clear');
  assert.equal(classifyAbuse('انت متخلفف').level, 'clear', 'repeated letters');
  assert.equal(classifyAbuse('انت متحلف').level, 'unclear', 'one-letter near miss');
});

test('sexual: requests and explicit terms are clear, borderline words unclear', () => {
  assert.equal(classifySexual('ابعتيلي صورك').level, 'clear');
  assert.equal(classifySexual('send pics').level, 'clear');
  assert.equal(classifySexual('ib3aty sowarek').level, 'clear');
  assert.equal(classifySexual('ابعتلي صورتك').level, 'clear');
  assert.equal(classifySexual('حد عنده nudes').level, 'clear');
  assert.equal(classifySexual('شفت مزه في الشارع').level, 'unclear');
});

test('false positives: normal recovery talk stays allowed', () => {
  const ok = [
    'اليوم 45 والحمد لله',
    'حاسس اني فاشل بعد الزلة امبارح',
    'انا ضعيف قدام الرغبة بالليل',
    'بطلت الإباحية من شهرين',
    'كنت بتفرج على مقاطع كتير ودلوقتي بطلت',
    'الرغبة كانت جامدة النهارده بس عديت',
    'I relapsed yesterday, feeling like a loser',
    'كلبي الصغير نايم جنبي وانا بذاكر',
    'ابعتلي الخطة اللي عملتها عشان اجربها',
    'صور الرحلة كانت حلوة',
    'عايز اشوف فيديو التمرين تاني',
    'ممكن تبعتلي صورة الجدول',
    'شغلت فيديو تمرين تنفس وساعدني',
    'خليك قوي يا بطل',
    'الحمار اللي في المزرعة',
    'porn addiction is real but we can beat it'
  ];
  for (const t of ok) assert.equal(lvl(t), null, t);
});

test('regression (review): self-talk, reported speech and app names are not blocked', () => {
  for (const t of [
    'حاسس إني غبي ومش قادر أكمل',
    'صاحبي وصفني إني غبي',
    'مسحت واتساب عشان أركز في التعافي',
    'I feel stupid after relapsing',
    'انا غبي اني رجعت',
    'كنت غبي لما سهرت'
  ]) assert.equal(classify(t).level, null, t);
  assert.equal(classify('انت غبي').level, 'clear', 'still caught when aimed at someone');
});
