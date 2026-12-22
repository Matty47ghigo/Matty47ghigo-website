// Test puri import risposte candidatura: codice, fallback Kimberly
// (email inviata prima del codice), dedupe atomica anti-doppioni.
const assert = require('assert');
const { extractThreadCode, isPlausibleCandidateReply, buildAtomicJobImport } = require('./jobEmailSync');

assert.strictEqual(extractThreadCode('Re: candidatura [CAND-AB12CD]'), 'CAND-AB12CD');
assert.strictEqual(extractThreadCode('business+candidatura-xy99zz@gmail.com'), null); // minuscolo nel plus: codice solo oggetto/header
assert.strictEqual(extractThreadCode('nessun codice'), null);

const kimberly = {
    _id: 'app1', name: 'Kimberly Brundu', email: 'kbrundu90@gmail.com',
    positionTitle: 'Social Media Manager', createdAt: new Date('2026-12-21T21:18:00Z'),
};
// Risposta alla mail dashboard del 22/12 (senza codice): importata.
assert.ok(isPlausibleCandidateReply({
    application: kimberly, fromEmail: 'kbrundu90@gmail.com',
    subject: 'Re: La tua candidatura come Social Media Manager — Matty47ghigo Studios',
    date: new Date('2026-12-22T14:00:00Z'),
}));
// Sua email originale del 20/12, prima della candidatura: mai importata.
assert.ok(!isPlausibleCandidateReply({
    application: kimberly, fromEmail: 'kbrundu90@gmail.com',
    subject: 'Candidatura Social Media Manager',
    date: new Date('2026-12-20T20:53:00Z'),
}));
// Altro mittente o oggetto estraneo: no.
assert.ok(!isPlausibleCandidateReply({
    application: kimberly, fromEmail: 'altra@example.com',
    subject: 'Re: candidatura', date: new Date('2026-12-22T14:00:00Z'),
}));
assert.ok(!isPlausibleCandidateReply({
    application: kimberly, fromEmail: 'kbrundu90@gmail.com',
    subject: 'Preventivo sito', date: new Date('2026-12-22T14:00:00Z'),
}));

// Dedupe: stessa email due volte -> stesse chiavi, filtro le esclude.
const args = {
    application: kimberly, fromEmail: 'kbrundu90@gmail.com',
    subject: 'Re: candidatura', messageId: '<abc@mail.gmail.com>',
    date: new Date('2026-12-22T14:00:00Z'), attachmentNames: [],
    content: 'Ecco i miei lavori: link1\n\nIl giorno mar 22 dic 2026 ha scritto:\n> vecchio testo',
};
const first = buildAtomicJobImport(args);
const second = buildAtomicJobImport(args);
assert.deepStrictEqual(first.keys, second.keys);
assert.strictEqual(first.content, 'Ecco i miei lavori: link1');
assert.ok(first.filter.inboundDedupeKeys.$nin.includes(first.keys[0]));
assert.strictEqual(first.update.$inc.unreadCandidateMessages, 1);
assert.strictEqual(first.update.$push.candidateReplies.message, 'Ecco i miei lavori: link1');

const withAtt = buildAtomicJobImport({ ...args, attachments: [{ attachmentId: 'a1', fileName: 'lavori.pdf', mimeType: 'application/pdf', size: 123 }] });
assert.strictEqual(withAtt.update.$push.candidateReplies.attachments[0].fileName, 'lavori.pdf');
console.log('jobEmailSync.test.js OK');
