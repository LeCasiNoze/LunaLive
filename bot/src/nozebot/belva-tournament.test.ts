import test from 'node:test';
import assert from 'node:assert/strict';
import {finishRecapText,priceOption,reopenText,seasonMonths,seasonOf,seasonStandings} from './belva-tournament.js';
import {levelFor,levelThresholds,seasonScore,SEASON_EXAMPLE} from './belva-progress-designs.js';

test('every bonus costs about the same buy price: the bet follows the buy multiplier',()=>{
  assert.deepEqual(priceOption('duel','Duel',200,12000),{id:'duel',label:'Duel',multiplier:200,betCents:60,costCents:12000});
  assert.deepEqual(priceOption('dead','Dead',400,12000),{id:'dead',label:'Dead',multiplier:400,betCents:30,costCents:12000});
  assert.equal(priceOption('x','x',333,12000).betCents,40);
  assert.equal(priceOption('x','x',333,12000).costCents,13320);
  assert.deepEqual(priceOption('b','Bounty',null,12000),{id:'b',label:'Bounty',multiplier:null,betCents:null,costCents:12000});
});

test('season: showing up every week beats a single win',()=>{
  const max=SEASON_EXAMPLE.rows.find(r=>r.name==='Mise_Max')!,sam=SEASON_EXAMPLE.rows.find(r=>r.name==='Spin_Sam')!;
  assert.equal(seasonScore(max,4),40+0+10+10+15+10);
  assert.equal(seasonScore(sam,4),25);
  assert.equal(seasonScore({name:'x',places:[9,9,9,9]},4),50);
});

test('grades have 5 increasing sub-levels each',()=>{
  const all=levelThresholds();assert.equal(all.length,35);
  for(let k=1;k<all.length;k++)assert.ok(all[k]!.xp>all[k-1]!.xp);
  assert.equal(levelFor(0),null);
  assert.match(levelFor(300)!.label,/Bronze I$/);
  assert.match(levelFor(9_000)!.label,/Or I$/);
  assert.match(levelFor(260_000)!.label,/Obsidienne V$/);
});

test('finish recap mentions members, writes @name otherwise, with points and season rank', () => {
  const standings = seasonStandings([
    { id: 'a', name: 'A', places: [1] }, { id: 'b', name: 'B', places: [2] }, { id: 'c', name: 'C', places: [3] }, { id: 'd', name: 'D', places: [3] },
  ]);
  assert.deepEqual(standings.map(s => [s.id, s.points, s.rank]), [['a', 25, 1], ['b', 20, 2], ['c', 17, 3], ['d', 17, 3]]);
  const text = finishRecapText('Tournoi du samedi 28 novembre', [{ id: 'c', slot: 'Z', place: 3 }, { id: 'a', slot: 'Fruit Party', place: 1 }, { id: 'b', slot: 'Y', place: 2 }],
    standings, id => id === 'a' ? '<@a>' : `@${id.toUpperCase()}`);
  assert.match(text, /^# 🏆 <@a> remporte le tournoi du samedi 28 novembre !/);
  assert.match(text, /🥇 <@a> · 1re place · \*\*\+25 pts\*\* · 1er de la saison \(25 pts\)/);
  assert.match(text, /🥉 @C · 3ᵉ place · \*\*\+17 pts\*\* · 3ᵉ de la saison \(17 pts\)/);
  assert.ok(text.indexOf('🥇') < text.indexOf('🥈') && text.indexOf('🥈') < text.indexOf('🥉'));
  assert.match(reopenText('Tournoi du samedi 5 décembre'), /^@everyone .*inscriptions du tournoi du samedi 5 décembre sont ouvertes/);
});

test('the November 2026 season runs until the end of December, then seasons are monthly again', () => {
  assert.equal(seasonOf(new Date('2026-11-28T18:00:00Z')), '2026-11');
  assert.equal(seasonOf(new Date('2026-12-01T09:00:00Z')), '2026-11');
  assert.equal(seasonOf(new Date('2026-12-31T22:30:00Z')), '2026-11');
  assert.equal(seasonOf(new Date('2026-12-31T23:30:00Z')), '2027-01');
  assert.deepEqual(seasonMonths('2026-11'), ['2026-11', '2026-12']);
  assert.deepEqual(seasonMonths('2027-01'), ['2027-01']);
});
