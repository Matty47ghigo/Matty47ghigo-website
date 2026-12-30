// Team Media: sezione comune con chat di gruppo e progetti condivisi
// a pipeline (Strategist -> Copywriter -> Designer -> Social Media
// Manager -> Mattia; fasi di ruoli senza membri saltate, oggi solo
// Social Media Manager), piu' bozze singole e chat singola col
// proprietario. Permesso teammedia.use; nessuna pubblicazione
// automatica, nessun accesso a clienti/pagamenti/candidature.
const express = require('express');
const mongoose = require('mongoose');
const { User, StaffRole, MediaDraft, MediaDraftFile, MediaMessage, MediaProject, MediaGroupMessage, JobApplication, MigrationMarker } = require('./db');
const pipeline = require('./teamMediaPipeline');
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
        // I quattro ruoli Team Media, tutti con lo stesso permesso
        // limitato; assegnabili da Ruoli e personale. Un ruolo senza
        // membri non blocca la pipeline (fase saltata).
        for (const st of pipeline.STAGES) {
            await StaffRole.updateOne(
                { name: st.roleName },
                { $setOnInsert: { name: st.roleName, description: `Team Media: ${st.task.toLowerCase()}, sezione comune e chat di gruppo.`, permissions: ['teammedia.use'] } },
                { upsert: true }
            );
        }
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


// ---------- Sezione comune: progetti pipeline + chat di gruppo ----------
const displayName = (u) => [u?.name, u?.surname].filter(Boolean).join(' ') || u?.email || 'Membro Team Media';

// Membri Team Media attuali (ruolo con teammedia.use) e fasi presenti.
async function teamPresence() {
    const roles = await StaffRole.find({ permissions: 'teammedia.use' }).select('name permissions').lean();
    const roleById = new Map(roles.map((r) => [String(r._id), r]));
    const users = roles.length
        ? await User.find({ staffRoleId: { $in: roles.map((r) => r._id) } }).select('name surname email staffRoleId').lean()
        : [];
    const members = users.map((u) => {
        const role = roleById.get(String(u.staffRoleId));
        return { _id: u._id, name: displayName(u), email: u.email, roleName: role?.name || '', stage: pipeline.stageForRoleName(role?.name) };
    });
    const presentStages = [...new Set(members.map((m) => m.stage).filter(Boolean))];
    const rolePresence = pipeline.STAGES.map((st) => ({
        stage: st.key, label: st.label, task: st.task,
        present: presentStages.includes(st.key),
        members: members.filter((m) => m.stage === st.key).map((m) => m.name),
    }));
    return { members, presentStages, rolePresence };
}

const notifyMembers = (members, subject, body, exceptUserId) => {
    members.filter((m) => m.email && String(m._id) !== String(exceptUserId || ''))
        .slice(0, 20)
        .forEach((m) => sendTeamMediaNotificationEmail(m.email, subject, body).catch(() => {}));
};

const projectView = (pr, presentStages) => ({
    _id: pr._id, title: pr.title, brief: pr.brief,
    createdByName: pr.createdByName, proposedDate: pr.proposedDate,
    stage: pipeline.effectiveStage(pr.stage, presentStages),
    savedStage: pr.stage, round: pr.round,
    contributions: pr.contributions, history: pr.history,
    reviewComment: pr.reviewComment, reviewedAt: pr.reviewedAt,
    createdAt: pr.createdAt, updatedAt: pr.updatedAt,
});

router.get('/team-media/overview', verifyToken, requireTeamMedia, async (req, res) => {
    const { members, presentStages, rolePresence } = await teamPresence();
    const projects = await MediaProject.find().sort({ createdAt: -1 }).limit(100).lean();
    const groupMessages = await MediaGroupMessage.find().sort({ createdAt: 1 }).limit(300).lean();
    res.json({
        isOwner: req.access.isOwner,
        myRole: req.access.isOwner ? 'Mattia (proprietario)' : (req.access.role?.name || ''),
        myStage: req.access.isOwner ? 'owner' : pipeline.stageForRoleName(req.access.role?.name),
        stages: pipeline.STAGES, rolePresence, presentStages,
        members: members.map((m) => ({ name: m.name, roleName: m.roleName, stage: m.stage })),
        projects: projects.map((pr) => projectView(pr, presentStages)),
        groupMessages,
    });
});

router.post('/team-media/projects', verifyToken, requireTeamMedia, jsonSmall, async (req, res) => {
    const title = String(req.body?.title || '').trim();
    if (title.length < 2) return res.status(400).json({ message: 'Inserisci un titolo per il progetto.' });
    const { members, presentStages } = await teamPresence();
    const stage = pipeline.firstStage(presentStages);
    const authorName = req.access.isOwner ? 'Mattia' : displayName(req.user);
    const project = await MediaProject.create({
        title: title.slice(0, 160),
        brief: String(req.body?.brief || '').trim().slice(0, 5000),
        createdBy: req.userId, createdByName: authorName,
        proposedDate: req.body?.proposedDate ? new Date(req.body.proposedDate) : null,
        stage, round: 1,
        history: [{ action: 'created', fromStage: '', toStage: stage, byId: req.userId, byName: authorName, byRole: req.access.isOwner ? 'Mattia' : (req.access.role?.name || ''), comment: String(req.body?.brief || '').trim().slice(0, 2000), round: 1 }],
    });
    if (req.access.isOwner) {
        notifyMembers(members, `Nuovo progetto Team Media: ${project.title}`, 'Mattia ha creato un progetto nella sezione comune Team Media. Controlla a chi tocca e rispondi dalla chat di gruppo.');
    } else {
        sendTeamMediaNotificationEmail('business.matty47ghigo@gmail.com', `Nuovo progetto Team Media: ${project.title}`, `${authorName} ha creato un progetto nella sezione comune Team Media.`).catch(() => {});
    }
    res.status(201).json({ project: projectView(project.toObject(), presentStages) });
});

// Completa la fase corrente e passa al ruolo successivo (o a Mattia).
router.patch('/team-media/projects/:id/advance', verifyToken, requireTeamMedia, jsonSmall, async (req, res) => {
    if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Progetto non trovato' });
    const project = await MediaProject.findById(req.params.id);
    if (!project) return res.status(404).json({ message: 'Progetto non trovato' });
    const { members, presentStages } = await teamPresence();
    const stage = pipeline.effectiveStage(project.stage, presentStages);
    if (!pipeline.STAGE_KEYS.includes(stage)) return res.status(400).json({ message: 'Questo progetto non e\' in una fase di lavoro.' });
    if (!pipeline.canAdvance({ isOwner: req.access.isOwner, roleName: req.access.role?.name, stage, presentStages })) {
        return res.status(403).json({ message: `Ora tocca a ${pipeline.stageByKey(stage)?.label}: solo quel ruolo puo' completare questa fase.` });
    }
    const attachmentUrl = String(req.body?.attachmentUrl || '').trim();
    if (attachmentUrl && !/^https:\/\//i.test(attachmentUrl)) return res.status(400).json({ message: 'Il link allegato deve iniziare con https://' });
    const authorName = req.access.isOwner ? 'Mattia' : displayName(req.user);
    project.contributions[stage] = {
        text: String(req.body?.text || '').trim().slice(0, 5000),
        attachmentUrl: attachmentUrl.slice(0, 500),
        byId: req.userId, byName: authorName, round: project.round, updatedAt: new Date(),
    };
    const toStage = pipeline.nextStage(stage, presentStages);
    project.stage = toStage;
    project.history.push({ action: 'advance', fromStage: stage, toStage, byId: req.userId, byName: authorName, byRole: req.access.isOwner ? 'Mattia' : (req.access.role?.name || ''), comment: String(req.body?.comment || '').trim().slice(0, 2000), round: project.round });
    project.updatedAt = new Date();
    await project.save();
    const nextLabel = toStage === 'owner' ? 'Mattia' : pipeline.stageByKey(toStage)?.label;
    if (toStage === 'owner') {
        sendTeamMediaNotificationEmail('business.matty47ghigo@gmail.com', `Progetto pronto da approvare: ${project.title}`, 'Il progetto Team Media ha completato il giro ed e\' tornato a te per l\'approvazione.').catch(() => {});
    } else {
        notifyMembers(members.filter((m) => m.stage === toStage), `Tocca a te — progetto Team Media: ${project.title}`, `Il progetto e' passato alla fase ${nextLabel}. Controlla la sezione comune e rispondi dalla chat di gruppo.`, req.userId);
    }
    res.json({ project: projectView(project.toObject(), presentStages) });
});

// Decisione di Mattia: approva, rimanda indietro (giro da capo dalla
// prima fase presente) o rifiuta. Solo proprietario.
router.post('/team-media/projects/:id/decision', verifyToken, requireTeamMedia, jsonSmall, async (req, res) => {
    if (!req.access.isOwner) return res.status(403).json({ message: 'Solo Mattia puo\' approvare o rimandare indietro i progetti.' });
    if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Progetto non trovato' });
    const project = await MediaProject.findById(req.params.id);
    if (!project) return res.status(404).json({ message: 'Progetto non trovato' });
    const decision = String(req.body?.decision || '');
    if (!['approved', 'changes', 'rejected'].includes(decision)) return res.status(400).json({ message: 'Decisione non valida.' });
    const { members, presentStages } = await teamPresence();
    const fromStage = pipeline.effectiveStage(project.stage, presentStages);
    const comment = String(req.body?.comment || '').trim().slice(0, 2000);
    project.reviewComment = comment;
    project.reviewedAt = new Date();
    let toStage;
    if (decision === 'approved') toStage = 'approved';
    else if (decision === 'rejected') toStage = 'rejected';
    else { project.round += 1; toStage = pipeline.firstStage(presentStages); }
    project.stage = toStage;
    project.history.push({ action: decision, fromStage, toStage, byId: req.userId, byName: 'Mattia', byRole: 'Mattia', comment, round: project.round });
    project.updatedAt = new Date();
    await project.save();
    const label = decision === 'approved' ? 'approvato' : decision === 'rejected' ? 'rifiutato' : 'rimandato indietro: il giro ricomincia';
    notifyMembers(members, `Progetto ${label}: ${project.title}`, 'Mattia ha deciso sul progetto nella sezione comune Team Media. Controlla lo stato e rispondi dalla chat di gruppo.');
    res.json({ project: projectView(project.toObject(), presentStages) });
});

router.delete('/team-media/projects/:id', verifyToken, requireTeamMedia, async (req, res) => {
    if (!req.access.isOwner) return res.status(403).json({ message: 'Solo Mattia puo\' eliminare i progetti condivisi.' });
    if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Progetto non trovato' });
    const project = await MediaProject.findById(req.params.id);
    if (!project) return res.status(404).json({ message: 'Progetto non trovato' });
    await project.deleteOne();
    res.json({ message: 'Progetto eliminato.' });
});

router.get('/team-media/group-messages', verifyToken, requireTeamMedia, async (req, res) => {
    const groupMessages = await MediaGroupMessage.find().sort({ createdAt: 1 }).limit(300).lean();
    res.json({ groupMessages, isOwner: req.access.isOwner });
});

router.post('/team-media/group-messages', verifyToken, requireTeamMedia, jsonSmall, async (req, res) => {
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ message: 'Scrivi un messaggio per il gruppo.' });
    const authorName = req.access.isOwner ? 'Mattia' : displayName(req.user);
    const msg = await MediaGroupMessage.create({
        authorId: req.userId, authorName,
        authorRole: req.access.isOwner ? 'Mattia' : (req.access.role?.name || ''),
        fromOwner: req.access.isOwner,
        projectId: isValidId(req.body?.projectId) ? req.body.projectId : null,
        text: text.slice(0, 3000),
    });
    const { members } = await teamPresence();
    if (req.access.isOwner) {
        notifyMembers(members, 'Nuovo messaggio nella chat di gruppo Team Media', 'Mattia ha scritto a tutto il Team Media nella chat di gruppo.');
    } else {
        sendTeamMediaNotificationEmail('business.matty47ghigo@gmail.com', 'Nuovo messaggio chat di gruppo Team Media', `${authorName} ha scritto nella chat di gruppo Team Media.`).catch(() => {});
        notifyMembers(members, 'Nuovo messaggio nella chat di gruppo Team Media', `${authorName} ha scritto nella chat di gruppo Team Media.`, req.userId);
    }
    res.status(201).json({ message: msg });
});

module.exports = router;
