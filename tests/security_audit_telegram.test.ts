/**
 * Phase 2 security audit: Telegram link code single-use and expiry behavior.
 * Uses an in-memory fake Firestore. No real bot token or Telegram API call.
 */

import assert from 'node:assert/strict';
import { FakeFirestore } from './helpers/fakeFirestore';
import { linkChatByCode } from '../server/src/telegramBotCommands';

function codeDoc(userId: string, expiresAt: Date, status = 'pending') {
  return { userId, status, createdAt: new Date(), expiresAt };
}

async function main() {
  // 1. Valid code links the chat and consumes the code.
  {
    const fake = new FakeFirestore();
    fake.seed('telegramLinkCodes/CODEGOOD', codeDoc('user-a', new Date(Date.now() + 10 * 60 * 1000)));
    const res = await linkChatByCode({
      db: fake as any,
      code: 'CODEGOOD',
      chat: { id: 111, username: 'user_a', first_name: 'A' },
    });
    assert.equal(res.ok, true);
    assert.equal(fake.read('telegramChats/111')?.userId, 'user-a');
    assert.equal(fake.read('telegramLinkCodes/CODEGOOD')?.status, 'linked');
    console.log('PASS telegram: valid link code links chat and marks code as linked');

    const second = await linkChatByCode({
      db: fake as any,
      code: 'CODEGOOD',
      chat: { id: 222, username: 'attacker', first_name: 'B' },
    });
    assert.equal(second.ok, false);
    assert.equal(fake.read('telegramChats/222'), undefined);
    console.log('PASS telegram: used link code cannot be reused');
  }

  // 2. Expired code is rejected.
  {
    const fake = new FakeFirestore();
    fake.seed('telegramLinkCodes/CODEOLD1', codeDoc('user-a', new Date(Date.now() - 1000)));
    const res = await linkChatByCode({
      db: fake as any,
      code: 'CODEOLD1',
      chat: { id: 333 },
    });
    assert.equal(res.ok, false);
    assert.equal(fake.read('telegramChats/333'), undefined);
    console.log('PASS telegram: expired link code is rejected');
  }

  // 3. Malformed code is rejected without touching Firestore.
  {
    const fake = new FakeFirestore();
    const res = await linkChatByCode({ db: fake as any, code: 'bad!', chat: { id: 444 } });
    assert.equal(res.ok, false);
    console.log('PASS telegram: malformed link code is rejected');
  }

  // 4. Parallel use of one code must link exactly one chat (atomic single-use).
  {
    const fake = new FakeFirestore();
    fake.seed('telegramLinkCodes/CODERACE', codeDoc('user-a', new Date(Date.now() + 10 * 60 * 1000)));
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        linkChatByCode({
          db: fake as any,
          code: 'CODERACE',
          chat: { id: 500 + index, username: `chat_${index}` },
        })
      )
    );
    const winners = results.filter((r) => r.ok);
    assert.equal(winners.length, 1, 'exactly one chat may consume a link code');
    const linkedChats = Array.from({ length: 5 }).filter(
      (_, index) => fake.read(`telegramChats/${500 + index}`)?.userId === 'user-a'
    );
    assert.equal(linkedChats.length, 1, 'only one chat document may be linked');
    assert.equal(fake.read('telegramLinkCodes/CODERACE')?.status, 'linked');
    console.log('PASS telegram: parallel use of one link code links exactly one chat');
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
