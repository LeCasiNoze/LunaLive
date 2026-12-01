import test from 'node:test';
import assert from 'node:assert/strict';
import {dealerMustPlay,handTotal,playDealerToEnd,type BJGame} from '../discord/games_blackjack.js';

const c=(r:string)=>({r,s:'♠'}) as never;
const game=(hands:string[][],dealer:string[])=>({hands:hands.map(h=>({cards:h.map(c)})),dealer:dealer.map(c),deck:['2','3','K'].map(c)}) as unknown as BJGame;

test('after splitting aces, A-K is 21 (not a blackjack): the dealer still draws to 17', () => {
  const g=game([['A','K'],['A','8']],['5','10']);
  assert.equal(dealerMustPlay(g),true);
  playDealerToEnd(g);
  assert.ok(handTotal(g.dealer)>=17);
});

test('a real blackjack without split, or every hand bust, ends without the dealer drawing', () => {
  assert.equal(dealerMustPlay(game([['A','K']],['5','10'])),false);
  assert.equal(dealerMustPlay(game([['K','Q','5'],['K','9','8']],['5','10'])),false);
});
