import { customerThemes, matchesTheme } from '@/services/research/customer';
import { parseTopics } from '@/services/research/engine';
import type { Thread } from '@/services/whatsapp/inbox';
import type { Product } from '@/types/models';

const now = Date.now();
const row = (contactId: string, patch: Partial<Thread> = {}) => ({
  contactId, brandId: 'one', at: now, productId: 'a', researchConsent: true,
  messages: [{ fromMe: false, text: 'Harga untuk ADMINSECRET?' }], ...patch,
} as Thread);
const themes = (...rows: Thread[]) => customerThemes([row('1'), row('2'), ...rows], 'one', ['a','b'], now);
it('counts distinct consenting customers per product and project without taking text', () => {
  expect(themes(row('1'),row('3',{productId:'b'}),row('4',{brandId:'two'}),row('5',{researchConsent:false}),
    row('6',{at:0}),row('7',{consentStatus:'stopped'}),row('8',{productId:undefined}),
    row('9',{messages:[{fromMe:true,text:'harga'}]}),row('10',{messages:[{fromMe:false,text:'stop harga'}]}))).toEqual([]);
  const result = themes(row('3'));
  expect(result).toHaveLength(1);
  expect(result[0].productId).toBe('a');
  expect(JSON.stringify(result)).not.toContain('ADMINSECRET');
});
it('separates subscription decisions from running costs', () => {
  const rows = ['1','2','3'].map(id => row(id,{messages:[{fromMe:false,text:'Berapa biaya langganan?'}]}));
  const result = customerThemes(rows,'one',['a'],now);
  expect(result).toHaveLength(1);
  expect(matchesTheme(result[0].title,'Bagaimana menghitung biaya listrik?')).toBe(false);
  expect(matchesTheme(result[0].title,'Paket bulanan mana yang cocok saat baru buka?')).toBe(true);
});
it('assigns the cited product and rejects mismatched product citations', () => {
  const result = parseTopics(JSON.stringify({topics:[{title:'Biaya pertama',sources:[1]},{title:'Biaya lain',sources:[1],product:'P2'}]}),
    {brandId:'one',products:[{id:'a'},{id:'b'}] as Product[],sources:[{brandId:'one',id:'t',kind:'customer',title:'Tema',excerpt:'',fetchedAt:now, productId:'a'}],knownText:'',now});
  expect(result.topics.map(t=>t.productId)).toEqual(['a']);
  expect(result.invalid).toBe(1);
});
