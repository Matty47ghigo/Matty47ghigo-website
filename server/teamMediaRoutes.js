// Team Media: solo sezione comune con chat di gruppo e progetti
// condivisi a pipeline (Strategist -> Copywriter -> Designer ->
// Social Media Manager -> Mattia; fasi di ruoli senza membri
// saltate, oggi solo Social Media Manager). Le sezioni singole
// (bozze singole e chat singola) sono state rimosse il 30/12/2026
// su richiesta di Mattia; i vecchi dati restano nel database ma
// senza endpoint ne' interfaccia. Permesso teammedia.use; nessuna
// pubblicazione automatica, nessun accesso a
// clienti/pagamenti/candidature.
const express = require('express');
const mongoose = require('mongoose');
const { User, StaffRole, MediaProject, MediaGroupMessage, JobApplication, MigrationMarker } = require('./db');
const pipeline = require('./teamMediaPipeline');
const { verifyToken, getAccess } = require('./authMiddleware');
const { sendTeamMediaNotificationEmail } = require('./email');

const router = express.Router();
const jsonSmall = express.json({ limit: '256kb' });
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
