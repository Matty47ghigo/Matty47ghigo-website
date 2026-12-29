// Team Media: bozze social + chat interna tra proprietario e membro
// con permesso teammedia.use. Il membro vede SOLO le proprie bozze e
// la propria chat; nessuna pubblicazione automatica.
const express = require('express');
const mongoose = require('mongoose');
const { User, StaffRole, MediaDraft, MediaMessage, JobApplication, MigrationMarker } = require('./db');
const { verifyToken, getAccess } = require('./authMiddleware');
const { sendTeamMediaNotificationEmail } = require('./email');

const router = express.Router();
const isValidId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));

// Una tantum: crea il ruolo Social Media Manager (permesso limitato)
// e segna Accettata la candidatura di Kimberly Brundu scelta da
// Mattia il 29/12/2026 (annuncio gia' chiuso a mano: chiudere
// l'annuncio non accettava la candidata, ecco perche' restava
// "In attesa / valutazione"). Il marker impedisce di ri-applicare.
let seeded = false;
async function ensureTeamMediaSetup() {
    if (seeded) return;
    seeded = true;
    try {
        await StaffRole.updateOne(
            { name: 'Social Media Manager' },
            { $setOnInsert: { name: 'Social Media Manager', description: 'Team Media: bozze social e chat interna, solo le proprie.', permissions: ['teammedia.use'] } },
            { upsert: true }
        );
        const marker = await MigrationMarker.findOne({ key: 'kimberly-accepted-2026-12-29' });
        if (!marker) {
            await JobApplication.updateMany(
                { name: /kimberly\s+brundu/i, positionTitle: /social media manager/i, status: { $ne: 'accepted' } },
                { $set: { status: 'accepted', updatedAt: new Date() } }
            );
            await MigrationMarker.create({ key: 'kimberly-accepted-2026-12-29' });
        }
    } catch (e) { console.error('TeamMedia setup error:', e.message); seeded = false; }
}

async function requireTeamMedia(req, res, next) {
    try {
        await ensureTeamMediaSetup();
        const access = await getAccess(req.userId);
        if (!access) return res.status(404).json({ message: 'Utente non trovato' });
        if (!access.isOwner && !access.has('teammedia.use')) {
            return res.status(403).json({ message: 'Accesso negato alla sezione Team Media.' });
        }
        req.access = access;
        req.user = access.user;
        next();
    } catch (e) { console.error(e); res.status(500).json({ message: 'Errore Team Media' }); }
}

const draftView = (d) => ({
    _id: d._id, authorId: d.authorId, authorName: d.authorName, title: d.title,
    caption: d.caption, attachmentName: d.attachmentName, attachmentUrl: d.attachmentUrl,
    proposedDate: d.proposedDate, status: d.status, reviewComment: d.reviewComment,
    reviewedAt: d.reviewedAt, createdAt: d.createdAt, updatedAt: d.updatedAt,
});

router.get('/team-media/drafts', verifyToken, requireTeamMedia, async (req, res) => {
    const filter = req.access.isOwner ? {} : { authorId: req.userId };
    const drafts = await MediaDraft.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    res.json({ drafts: drafts.map(draftView), isOwner: req.access.isOwner });
});

router.post('/team-media/drafts', verifyToken, requireTeamMedia, async (req, res) => {
    const title = String(req.body?.title || '').trim();
    if (title.length < 2) return res.status(400).json({ message: 'Inserisci un titolo per la bozza.' });
    const attachmentUrl = String(req.body?.attachmentUrl || '').trim();
    if (attachmentUrl && !/^https:\/\//i.test(attachmentUrl)) return res.status(400).json({ message: 'Il link allegato deve iniziare con https://' });
    const draft = await MediaDraft.create({
        authorId: req.userId,
        authorName: [req.user.name, req.user.surname].filter(Boolean).join(' ') || req.user.email,
        title: title.slice(0, 160),
        caption: String(req.body?.caption || '').trim().slice(0, 5000),
        attachmentName: String(req.body?.attachmentName || '').trim().slice(0, 200),
        attachmentUrl: attachmentUrl.slice(0, 500),
        proposedDate: req.body?.proposedDate ? new Date(req.body.proposedDate) : null,
        status: 'submitted',
    });
    if (!req.access.isOwner) {
        sendTeamMediaNotificationEmail('business.matty47ghigo@gmail.com', `Nuova bozza Team Media: ${draft.title}`, `${draft.authorName} ha inviato una bozza social in attesa di approvazione.`).catch(() => {});
    }
    res.status(201).json({ draft: draftView(draft) });
});

router.patch('/team-media/drafts/:id', verifyToken, requireTeamMedia, async (req, res) => {
    if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Bozza non trovata' });
    const draft = await MediaDraft.findById(req.params.id);
    if (!draft) return res.status(404).json({ message: 'Bozza non trovata' });
    const isAuthor = String(draft.authorId) === String(req.userId);
    if (!req.access.isOwner && !isAuthor) return res.status(403).json({ message: 'Accesso negato.' });
    if (req.body?.status !== undefined) {
        if (!req.access.isOwner) return res.status(403).json({ message: 'Solo Mattia puo\' approvare o rifiutare le bozze.' });
        if (!['approved', 'changes_requested', 'rejected', 'submitted'].includes(req.body.status)) {
            return res.status(400).json({ message: 'Stato bozza non valido.' });
        }
        draft.status = req.body.status;
        draft.reviewComment = String(req.body?.reviewComment || '').trim().slice(0, 2000);
        draft.reviewedAt = new Date();
    } else if (isAuthor) {
        if (req.body?.title !== undefined) draft.title = String(req.body.title).trim().slice(0, 160);
        if (req.body?.caption !== undefined) draft.caption = String(req.body.caption).trim().slice(0, 5000);
        if (req.body?.attachmentUrl !== undefined) draft.attachmentUrl = String(req.body.attachmentUrl).trim().slice(0, 500);
        if (req.body?.attachmentName !== undefined) draft.attachmentName = String(req.body.attachmentName).trim().slice(0, 200);
        if (req.body?.proposedDate !== undefined) draft.proposedDate = req.body.proposedDate ? new Date(req.body.proposedDate) : null;
        if (draft.status === 'changes_requested') draft.status = 'submitted';
    }
    draft.updatedAt = new Date();
    await draft.save();
    if (req.access.isOwner && req.body?.status !== undefined && String(draft.authorId) !== String(req.userId)) {
        const member = await User.findById(draft.authorId).select('email').lean();
        if (member?.email) sendTeamMediaNotificationEmail(member.email, `Bozza aggiornata: ${draft.title}`, 'Mattia ha aggiornato lo stato della tua bozza Team Media. Controlla la sezione dedicata e rispondi dalla chat interna.').catch(() => {});
    }
    res.json({ draft: draftView(draft) });
});

router.delete('/team-media/drafts/:id', verifyToken, requireTeamMedia, async (req, res) => {
    if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Bozza non trovata' });
    const draft = await MediaDraft.findById(req.params.id);
    if (!draft) return res.status(404).json({ message: 'Bozza non trovata' });
    if (!req.access.isOwner && String(draft.authorId) !== String(req.userId)) return res.status(403).json({ message: 'Accesso negato.' });
    await draft.deleteOne();
    res.json({ message: 'Bozza eliminata.' });
});

// Chat: membro <-> proprietario. memberId identifica la conversazione.
router.get('/team-media/messages', verifyToken, requireTeamMedia, async (req, res) => {
    let memberId = req.userId;
    if (req.access.isOwner) {
        memberId = req.query.memberId;
        if (!isValidId(memberId)) {
            const members = await MediaMessage.distinct('memberId');
            const draftAuthors = await MediaDraft.distinct('authorId');
            const ids = [...new Set([...members, ...draftAuthors].map(String))];
            const users = await User.find({ _id: { $in: ids } }).select('name surname email').lean();
            return res.json({ members: users, messages: [] });
        }
    }
    const messages = await MediaMessage.find({ memberId }).sort({ createdAt: 1 }).limit(300).lean();
    res.json({ messages, isOwner: req.access.isOwner });
});

router.post('/team-media/messages', verifyToken, requireTeamMedia, async (req, res) => {
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ message: 'Scrivi un messaggio.' });
    let memberId = req.userId;
    if (req.access.isOwner) {
        memberId = req.body?.memberId;
        if (!isValidId(memberId)) return res.status(400).json({ message: 'Seleziona il membro Team Media.' });
    }
    const msg = await MediaMessage.create({
        memberId,
        draftId: isValidId(req.body?.draftId) ? req.body.draftId : null,
        fromOwner: req.access.isOwner,
        authorName: req.access.isOwner ? 'Mattia' : ([req.user.name, req.user.surname].filter(Boolean).join(' ') || req.user.email),
        text: text.slice(0, 3000),
    });
    if (!req.access.isOwner) {
        sendTeamMediaNotificationEmail('business.matty47ghigo@gmail.com', 'Nuovo messaggio Team Media', `${msg.authorName} ti ha scritto nella chat interna Team Media.`).catch(() => {});
    }
    if (req.access.isOwner) {
        const member = await User.findById(memberId).select('email').lean();
        if (member?.email) sendTeamMediaNotificationEmail(member.email, 'Mattia ti ha risposto — Team Media', 'Mattia ti ha scritto nella chat interna Team Media.').catch(() => {});
    }
    res.status(201).json({ message: msg });
});

module.exports = router;
