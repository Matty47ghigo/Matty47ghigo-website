const test = require('node:test');
const assert = require('node:assert/strict');
const {
    normalizeMessageId,
    stripQuotedHistory,
    buildDedupeKeys,
    cleanQuoteMessages,
    buildAtomicImport,
} = require('./quoteEmailUtils');

test('rimuove citazione italiana spezzata su piu righe', () => {
    const text = [
        "Allora questo quest'altro ancora",
        '',
        'Il giorno dom 20 dic 2026 alle 16:22 Matty47ghigo Studios <',
        'business.matty47ghigo@gmail.com',
        '> ha scritto:',
        '> Questa è una prova',
    ].join('\n');
    assert.equal(stripQuotedHistory(text), "Allora questo quest'altro ancora");
});

test('rimuove citazione inglese, righe > e firma', () => {
    const text = 'Grazie, va bene.\n> vecchio\nOn Sun, 20 Dec 2026 at 16:22, Studios <a@b.it> wrote:\n> prova';
    assert.equal(stripQuotedHistory(text), 'Grazie, va bene.');
    assert.equal(stripQuotedHistory('Ok\n--\nMario\nInviato da iPhone'), 'Ok');
});

test('normalizza Message-ID', () => {
    assert.equal(normalizeMessageId('  <ABC@Gmail.COM> '), '<abc@gmail.com>');
    assert.equal(normalizeMessageId('abc@gmail.com'), '<abc@gmail.com>');
});

test('sync doppia: stesse chiavi dedupe e filtro atomico', () => {
    const quote = { _id: 'quote1', name: 'Mattia Ghigo' };
    const input = {
        quote,
        fromEmail: 'mattia@example.com',
        content: "Allora questo quest'altro ancora\n\nIl giorno dom 20 dic 2026 alle 16:22 Studios <\nbusiness.matty47ghigo@gmail.com\n> ha scritto:\n> prova",
        messageId: '<ABC@Gmail.COM>',
        date: new Date('2026-12-20T15:23:00.000Z'),
    };
    const first = buildAtomicImport(input);
    const second = buildAtomicImport(input);
    assert.deepEqual(first.keys, second.keys);
    assert.equal(first.content, "Allora questo quest'altro ancora");
    assert.deepEqual(first.filter.inboundDedupeKeys.$nin, first.keys);
    assert.deepEqual(first.filter['messages.dedupeKey'].$nin, first.keys);
    assert.equal(first.update.$inc.unreadClientMessages, 1);
});

test('fallback hash senza Message-ID', () => {
    const a = buildDedupeKeys({ quoteId: 'q1', fromEmail: 'a@b.it', date: '2026-12-20T15:23:00Z', content: 'Ciao  mondo' });
    const b = buildDedupeKeys({ quoteId: 'q1', fromEmail: 'A@B.IT', date: '2026-12-20T15:23:00.900Z', content: 'ciao mondo' });
    assert.deepEqual(a, b);
    assert.match(a[0], /^hash:/);
});

test('pulisce doppioni esistenti e citazione, conserva unici e staff', () => {
    const quoted = "Allora questo quest'altro ancora\n\nIl giorno dom 20 dic 2026 alle 16:22 Matty47ghigo Studios <\nbusiness.matty47ghigo@gmail.com\n> ha scritto:";
    const messages = [
        { sender: 'client', authorName: 'Mattia Ghigo', content: 'Descrizione iniziale', emailMessageId: '', date: new Date('2026-12-20T15:20:00Z') },
        { sender: 'staff', authorName: 'Mattia Ghigo', content: 'Questa è una prova', emailMessageId: '<out@x.it>', date: new Date('2026-12-20T15:22:00Z') },
        { sender: 'client', authorName: 'Mattia Ghigo', content: quoted, emailMessageId: '<ABC@Gmail.COM>', date: new Date('2026-12-20T15:23:00Z') },
        { sender: 'client', authorName: 'Mattia Ghigo', content: quoted, emailMessageId: 'abc@gmail.com', date: new Date('2026-12-20T15:23:00Z') },
        { sender: 'client', authorName: 'Mattia Ghigo', content: 'Altra risposta', emailMessageId: '<def@gmail.com>', date: new Date('2026-12-20T15:24:00Z') },
    ];
    const result = cleanQuoteMessages(messages, 'quote1');
    assert.equal(result.removed, 1);
    assert.equal(result.messages.length, 4);
    assert.equal(result.messages[2].content, "Allora questo quest'altro ancora");
    assert.equal(result.messages[3].content, 'Altra risposta');
});
