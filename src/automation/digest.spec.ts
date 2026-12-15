import { transportOptions } from '../mail/mail.service.js';
import { digestMails } from './digest.js';

const members = [
  { email: 'in@x.test', fullName: 'In <script>', emailDigest: true },
  { email: 'out@x.test', fullName: 'Out', emailDigest: false },
];
const critical = [{ type: 'out_of_stock', medicineName: 'Amoxil' }];
const waiting = [{ medicineName: 'Doliprane', suggestedQuantity: 40 }];

describe('digestMails', () => {
  it('mails only opted-in members, with the critical alerts and suggestions, escaped', () => {
    const mails = digestMails('Ph', members, critical, waiting);
    expect(mails.map((m) => m.to)).toEqual(['in@x.test']);
    expect(mails[0].subject).toBe('Ph: 1 critical alert(s), 1 suggestion(s) waiting');
    expect(mails[0].html).toContain('<b>Amoxil</b>: out of stock');
    expect(mails[0].html).toContain('<b>Doliprane</b>: order 40');
    expect(mails[0].html).toContain('In &#60;script&#62;');
  });

  it('sends nothing when there is nothing critical and no suggestion waiting', () => {
    expect(digestMails('Ph', members, [], [])).toEqual([]);
    expect(digestMails('Ph', members, critical, [])).toHaveLength(1);
    expect(digestMails('Ph', members, [], waiting)).toHaveLength(1);
  });
});

describe('transportOptions', () => {
  it('uses SMTP_URL when set, otherwise jsonTransport (nothing sent)', () => {
    expect(transportOptions('smtp://127.0.0.1:1025')).toBe('smtp://127.0.0.1:1025');
    expect(transportOptions('')).toEqual({ jsonTransport: true });
  });
});
