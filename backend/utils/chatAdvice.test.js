import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyChatQuestion, selectChatProducts } from './chatAdvice.js';
const question = (content) => [{ role: 'user', content }];
test('Darija painting method and tools requests use the advice route', () => {
 for (const content of [
  'شنو هي أسهل طريقة باش نصبغ الحيط ديالي وشنو هما الأدوات اللي كاتبين؟',
  'بغيت نصبغ الحيط ديالي', 'شنو خاصني باش نبدا؟', 'شنو هي اسهل طريقة؟',
  'شنو هي أَسْهَل طَريقَة؟', 'chno hiya ashal tari9a bach nsbagh lhit?',
  'Comment peindre mon mur et quels outils utiliser ?',
  'How do I paint my wall and which tools do I need?',
 ]) assert.equal(classifyChatQuestion(question(content)), 'problem-or-advice', content);
});
test('short follow-ups retain recent practical context', () => {
 assert.equal(classifyChatQuestion([...question('بغيت نصبغ الحيط'), { role: 'assistant', content: 'واخا' }, ...question('والسقف؟')]), 'problem-or-advice');
});
test('simple prices and greetings keep the cheaper route', () => {
 for (const content of ['سلام', 'Bonjour', 'ثمن صباغة بيضاء؟', 'Prix du silicone ?', 'Vous ouvrez à quelle heure ?']) {
  assert.equal(classifyChatQuestion(question(content)), 'simple', content);
 }
 assert.equal(classifyChatQuestion(question('a'.repeat(141))), 'long');
});

test('only selected catalogue matches appear as product cards', () => {
 const paint = { id: 1, name: 'Peinture' }, brush = { id: 2, name: 'Pinceau' }, disc = { id: 3, name: 'Disque pour machine' };
 const results = [[paint, disc], [brush, paint]];
 assert.deepEqual(selectChatProducts(results, [2, 1, 2, 999]), [brush, paint]);
 assert.deepEqual(selectChatProducts(results, []), []);
 assert.deepEqual(selectChatProducts(results, null), []);
 assert.deepEqual(selectChatProducts(results, [1, 2], 1), [paint]);
});
