// Team Media: bozze social + chat interna tra proprietario e membro
// con permesso teammedia.use. Il membro vede SOLO le proprie bozze e
// la propria chat; nessuna pubblicazione automatica.
const express = require('express');
const mongoose = require('mongoose');
const { User, StaffRole, MediaDraft, MediaDraftFile, MediaMessage, JobApplication, MigrationMarker } = require('./db');
const { verifyToken, getAccess } = require('./authMiddleware');
const { sendTeamMediaNotificationEmail } = require('./email');

const router = express.Router();
// Bozze con file immagine/video in base64: limite proprio 4.4MB
// (sotto il payload Vercel), file max 3MB come i CV candidature.
const jsonLarge = express.json({ limit: '4.4mb' });
const jsonSmall = express.json({ limit: '256kb' });
const MAX_FILE_SIZE = 3 * 1024 * 1024;
const FILE_TYPES = [
    { ext: '.jpg', mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 },
    { ext: '.jpeg', mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 },
    { ext: '.png', mime: 'image/png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])) },
    { ext: '.gif', mime: 'image/gif', magic: (b) => ['GIF87a','GIF89a'].includes(b.subarray(0,6).toString('latin1')) },
    { ext: '.webp', mime: 'image/webp', magic: (b) => b.subarray(0,4).toString('latin1') === 'RIFF' && b.subarray(8,12).toString('latin1') === 'WEBP' },
    { ext: '.mp4', mime: 'video/mp4', magic: (b) => b.subarray(4,8).toString('latin1') === 'ftyp' },
    { ext: '.mov', mime: 'video/quicktime', magic: (b) => b.subarray(4,8).toString('latin1') === 'ftyp' },
    { ext: '.webm', mime: 'video/webm', magic: (b) => b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])) },
];
const parseAttachmentFile = (file) => {
    if (!file) return null;
    const fileName = String(file.fileName || '').trim().slice(0, 255).replace(/[/\\"]/g, '_');
    const dataBase64 = String(file.dataBase64 || '');
    if (!fileName || !dataBase64) return { error: 'File non valido: ricarica immagine o video.' };
    const type = FILE_TYPES.find((t) => fileName.toLowerCase().endsWith(t.ext));
    if (!type) return { error: 'Allega solo immagini (JPG, PNG, GIF, WEBP) o video (MP4, MOV, WEBM).' };
    let data;
    try { data = Buffer.from(dataBase64, 'base64'); } catch { return { error: 'File non valido: ricarica immagine o video.' }; }
    if (!data.length) return { error: 'File vuoto: ricarica immagine o video.' };
    if (data.length > MAX_FILE_SIZE) return { error: 'File troppo grande: massimo 3 MB. Per video più grandi usa il link allegato.' };
    if (!type.magic(data)) return { error: 'Il file caricato non sembra una vera immagine/video del formato dichiarato.' };
    return { fileName, mimeType: type.mime, size: data.length, data };
};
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

const draftView = (d, fileMeta) => ({
    _id: d._id, authorId: d.authorId, authorName: d.authorName, title: d.title,
    caption: d.caption, attachmentName: d.attachmentName, attachmentUrl: d.attachmentUrl,
    attachmentFile: fileMeta ? { fileName: fileMeta.fileName, mimeType: fileMeta.mimeType, size: fileMeta.size } : null,
    proposedDate: d.proposedDate, status: d.status, reviewComment: d.reviewComment,
    reviewedAt: d.reviewedAt, createdAt: d.createdAt, updatedAt: d.updatedAt,
});
const fileMetaMap = async (drafts) => {
    const files = await MediaDraftFile.find({ draftId: { $in: drafts.map((d) => d._id) } }).select('draftId fileName mimeType size').lean();
    return new Map(files.map((f) => [String(f.draftId), f]));
};

router.get('/team-media/drafts', verifyToken, requireTeamMedia, async (req, res) => {
    const filter = req.access.isOwner ? {} : { authorId: req.userId };
    const drafts = await MediaDraft.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    const metas = await fileMetaMap(drafts);
    res.json({ drafts: drafts.map((d) => draftView(d, metas.get(String(d._id)))), isOwner: req.access.isOwner });
});

router.post('/team-media/drafts', verifyToken, requireTeamMedia, jsonLarge, async (req, res) => {
    const title = String(req.body?.title || '').trim();
    if (title.length < 2) return res.status(400).json({ message: 'Inserisci un titolo per la bozza.' });
    const attachmentUrl = String(req.body?.attachmentUrl || '').trim();
    if (attachmentUrl && !/^https:\/\//i.test(attachmentUrl)) return res.status(400).json({ message: 'Il link allegato deve iniziare con https://' });
    const file = parseAttachmentFile(req.body?.attachmentFile);
    if (file?.error) return res.status(400).json({ message: file.error });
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
    let fileMeta = null;
    if (file) {
        try { fileMeta = await MediaDraftFile.create({ draftId: draft._id, ...file }); }
        catch (e) { await draft.deleteOne().catch(() => {}); return res.status(500).json({ message: 'Salvataggio file non riuscito. Riprova.' }); }
    }
    if (!req.access.isOwner) {
        sendTeamMediaNotificationEmail('business.matty47ghigo@gmail.com', `Nuova bozza Team Media: ${draft.title}`, `${draft.authorName} ha inviato una bozza social in attesa di approvazione.`).catch(() => {});
    }
    res.status(201).json({ draft: draftView(draft, fileMeta) });
});

router.patch('/team-media/drafts/:id', verifyToken, requireTeamMedia, jsonLarge, async (req, res) => {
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
        if (req.body?.attachmentFile !== undefined) {
            if (req.body.attachmentFile === null) {
                await MediaDraftFile.deleteMany({ draftId: draft._id });
            } else {
                const file = parseAttachmentFile(req.body.attachmentFile);
                if (file?.error) return res.status(400).json({ message: file.error });
                await MediaDraftFile.findOneAndUpdate({ draftId: draft._id }, { draftId: draft._id, ...file }, { upsert: true });
            }
        }
    }
    draft.updatedAt = new Date();
    await draft.save();
    if (req.access.isOwner && req.body?.status !== undefined && String(draft.authorId) !== String(req.userId)) {
        const member = await User.findById(draft.authorId).select('email').lean();
        if (member?.email) sendTeamMediaNotificationEmail(member.email, `Bozza aggiornata: ${draft.title}`, 'Mattia ha aggiornato lo stato della tua bozza Team Media. Controlla la sezione dedicata e rispondi dalla chat interna.').catch(() => {});
    }
    const metas = await fileMetaMap([draft]);
    res.json({ draft: draftView(draft, metas.get(String(draft._id))) });
});

// File allegato: solo admin o autore della bozza, nessun URL pubblico.
router.get('/team-media/drafts/:id/attachment', verifyToken, requireTeamMedia, async (req, res) => {
    if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Bozza non trovata' });
    const draft = await MediaDraft.findById(req.params.id).lean();
    if (!draft) return res.status(404).json({ message: 'Bozza non trovata' });
    if (!req.access.isOwner && String(draft.authorId) !== String(req.userId)) return res.status(403).json({ message: 'Accesso negato.' });
    const file = await MediaDraftFile.findOne({ draftId: draft._id });
    if (!file) return res.status(404).json({ message: 'Nessun file allegato a questa bozza' });
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', file.size);
    res.setHeader('Content-Disposition', `inline; filename="${String(file.fileName).replace(/["\r\n]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end(file.data);
});

router.delete('/team-media/drafts/:id', verifyToken, requireTeamMedia, async (req, res) => {
    if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Bozza non trovata' });
    const draft = await MediaDraft.findById(req.params.id);
    if (!draft) return res.status(404).json({ message: 'Bozza non trovata' });
    if (!req.access.isOwner && String(draft.authorId) !== String(req.userId)) return res.status(403).json({ message: 'Accesso negato.' });
    await MediaDraftFile.deleteMany({ draftId: draft._id });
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

router.post('/team-media/messages', verifyToken, requireTeamMedia, jsonSmall, async (req, res) => {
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
