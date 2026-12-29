// Candidature team: pagina pubblica /candidature + Dashboard Candidature.
//
// Mattia crea le posizioni da dashboard (bozza/aperta/chiusa); sul sito
// si vedono solo quelle aperte. Il candidato compila il modulo senza
// login e puo' allegare il CV (PDF/DOC/DOCX, max 3MB): il file sta su
// MongoDB e si scarica solo da dashboard con permesso jobs.view.
// Notifica nuova candidatura a Mattia su mattiaghigo60@gmail.com
// (mittente business), conferma via email al candidato.
//
// Montato prima del parser JSON globale: il modulo pubblico porta il
// CV in base64, quindi serve un limite body proprio (4.4MB, sotto il
// limite payload ~4.5MB delle funzioni Vercel).
const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { JobPosition, JobApplication, JobApplicationCv, JobApplicationAttachment } = require('./db');
const { logActivity } = require('./activityLog');
const { verifyToken, isAdmin, requirePermission } = require('./authMiddleware');
const {
    sendJobApplicationNotificationEmail,
    sendJobApplicationConfirmationEmail,
    sendJobCandidateReplyEmail,
    sendJobAcceptedEmail,
} = require('./email');
const { syncJobEmails } = require('./jobEmailSync');

const router = express.Router();
const jsonSmall = express.json({ limit: '256kb' });
const jsonApplication = express.json({ limit: '4.4mb' });

const MAX_CV_SIZE = 3 * 1024 * 1024; // 3 MB
const POSITION_STATUSES = ['draft', 'open', 'closed'];
const APPLICATION_STATUSES = ['new', 'reviewing', 'interview', 'accepted', 'rejected'];

const isValidId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const hashIp = (req) => crypto
    .createHash('sha256')
    .update(String(req.ip || req.headers['x-forwarded-for'] || 'unknown'))
    .digest('hex');

const JOB_CATEGORIES = ['Team Media', 'Team Sviluppo', 'Team Design', 'Team Supporto', 'Team Community', 'Altro'];
const publicPosition = (p) => ({
    _id: p._id,
    title: p.title,
    category: p.category || p.department || 'Altro',
    openings: Math.max(1, Number(p.openings) || 1),
    lookingFor: p.lookingFor || '',
    department: p.department || '',
    location: p.location || '',
    employmentType: p.employmentType || '',
    description: p.description,
    requirements: p.requirements || '',
    createdAt: p.createdAt,
});

const adminPosition = (p) => ({ ...publicPosition(p), status: p.status, updatedAt: p.updatedAt });

const serializeApplication = (a) => {
    const obj = a.toObject ? a.toObject() : { ...a };
    delete obj.ipHash;
    delete obj.shareTokenHash;
    delete obj.outboundMessageIds;
    delete obj.inboundMessageIds;
    delete obj.inboundDedupeKeys;
    delete obj.notificationEmailError;
    return obj;
};

const cleanHttpUrl = (value) => {
    const raw = clean(value, 500);
    if (!raw) return '';
    try {
        const u = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
        return u.toString();
    } catch { return null; }
};

const generateThreadCode = async () => {
    for (let i = 0; i < 20; i += 1) {
        const code = `CAND-${crypto.randomBytes(4).toString('hex').slice(0, 6).toUpperCase()}`;
        if (!(await JobApplication.exists({ threadCode: code }))) return code;
    }
    return `CAND-${Date.now().toString(36).slice(-6).toUpperCase()}`;
};
const ensureThreadCode = async (application) => {
    if (!application.threadCode) {
        application.threadCode = await generateThreadCode();
        await application.save();
    }
    return application.threadCode;
};

// CV: solo PDF/DOC/DOCX, verificati dai magic bytes (non fidarsi
// di estensione/MIME dichiarati dal browser).
const CV_TYPES = [
    {
        ext: '.pdf', mime: 'application/pdf',
        magic: (b) => b.subarray(0, 4).toString('latin1') === '%PDF',
    },
    {
        ext: '.docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        magic: (b) => b[0] === 0x50 && b[1] === 0x4b, // PK (zip)
    },
    {
        ext: '.doc', mime: 'application/msword',
        magic: (b) => b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])),
    },
];

const parseCv = (cv) => {
    if (!cv) return null;
    const fileName = clean(cv.fileName, 255).replace(/[/\\"]/g, '_');
    const dataBase64 = String(cv.dataBase64 || '');
    if (!fileName || !dataBase64) return { error: 'CV non valido: ricarica il file.' };
    const type = CV_TYPES.find((t) => fileName.toLowerCase().endsWith(t.ext));
    if (!type) return { error: 'Il CV deve essere un file PDF, DOC o DOCX.' };
    let data;
    try {
        data = Buffer.from(dataBase64, 'base64');
    } catch {
        return { error: 'CV non valido: ricarica il file.' };
    }
    if (!data.length) return { error: 'CV vuoto: ricarica il file.' };
    if (data.length > MAX_CV_SIZE) {
        return { error: `CV troppo grande: massimo ${MAX_CV_SIZE / 1024 / 1024} MB.` };
    }
    if (!type.magic(data)) {
        return { error: 'Il file caricato non sembra un vero PDF/DOC/DOCX.' };
    }
    return { fileName, mimeType: type.mime, size: data.length, data };
};

const cleanPositionBody = (body, { partial = false } = {}) => {
    const out = {};
    const fields = [
        ['title', 120], ['department', 80], ['category', 80], ['location', 120],
        ['employmentType', 80], ['description', 6000], ['requirements', 4000],
        ['lookingFor', 4000],
    ];
    for (const [field, max] of fields) {
        if (body?.[field] !== undefined) out[field] = clean(body[field], max);
        else if (!partial) out[field] = '';
    }
    if (body?.openings !== undefined) {
        const n = Number(body.openings);
        if (!Number.isInteger(n) || n < 1 || n > 99) return { error: 'Posti disponibili: inserisci un numero da 1 a 99.' };
        out.openings = n;
    } else if (!partial) out.openings = 1;
    if (!partial && !out.category) out.category = out.department || 'Altro';
    if (out.category && !JOB_CATEGORIES.includes(out.category)) out.category = out.category.slice(0, 80);
    if (out.category) out.department = out.category;
    if (body?.status !== undefined) {
        if (!POSITION_STATUSES.includes(body.status)) return { error: 'Stato posizione non valido.' };
        out.status = body.status;
    } else if (!partial) {
        out.status = 'draft';
    }
    if (!partial || out.title !== undefined) {
        if (!out.title || out.title.length < 2) return { error: 'Inserisci il titolo della posizione.' };
    }
    if (!partial || out.description !== undefined) {
        if (!out.description || out.description.length < 10) {
            return { error: 'Inserisci una descrizione della posizione (minimo 10 caratteri).' };
        }
    }
    return { data: out };
};

// --- Pubblico: posizioni aperte ---
router.get('/jobs/positions', async (req, res) => {
    try {
        const filter = { status: 'open' };
        const cat = clean(req.query.category, 80);
        if (cat && cat !== 'Tutte') filter.$or = [{ category: cat }, { department: cat }];
        const positions = await JobPosition.find(filter)
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();
        return res.json({ positions: positions.map(publicPosition), categories: JOB_CATEGORIES });
    } catch (error) {
        console.error('Jobs positions error:', error);
        return res.status(500).json({ message: 'Errore caricamento posizioni' });
    }
});

// --- Pubblico: invio candidatura (nessun login) ---
router.post('/jobs/applications', jsonApplication, async (req, res) => {
    try {
        const body = req.body || {};
        // Honeypot antispam: successo finto, niente salvato.
        if (clean(body.website, 200)) {
            return res.status(201).json({ message: 'Candidatura inviata. Grazie!' });
        }

        const positionId = clean(body.positionId, 40);
        if (!isValidId(positionId)) {
            return res.status(400).json({ message: 'Seleziona una posizione aperta.' });
        }
        const position = await JobPosition.findById(positionId);
        if (!position || position.status !== 'open') {
            return res.status(400).json({ message: 'Questa posizione non è più aperta.' });
        }

        const name = clean(body.name, 100);
        const email = clean(body.email, 254).toLowerCase();
        const phone = clean(body.phone, 40);
        const city = clean(body.city, 100);
        const experience = clean(body.experience, 4000);
        const skills = clean(body.skills, 2000);
        const coverLetter = clean(body.coverLetter, 4000);
        const portfolioUrl = cleanHttpUrl(body.portfolioUrl);

        if (name.length < 2) return res.status(400).json({ message: 'Inserisci nome e cognome.' });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
            return res.status(400).json({ message: 'Inserisci un indirizzo email valido: ti ricontatteremo lì.' });
        }
        if (phone && !/^[+0-9][0-9\s().-]{5,39}$/.test(phone)) {
            return res.status(400).json({ message: 'Il numero di telefono non sembra valido.' });
        }
        if (portfolioUrl === null) {
            return res.status(400).json({ message: 'Il link portfolio/social non sembra valido.' });
        }
        if (experience.length < 10 && coverLetter.length < 10) {
            return res.status(400).json({ message: 'Raccontaci la tua esperienza o presentati in qualche riga.' });
        }
        if (body.privacyConsent !== true) {
            return res.status(400).json({ message: 'Per candidarti devi accettare il trattamento dei dati per la selezione.' });
        }

        const cv = parseCv(body.cv);
        if (cv?.error) return res.status(400).json({ message: cv.error });

        // Antispam: max 5 candidature/ora per IP, 3/ora per email.
        const ipHash = hashIp(req);
        const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const [byIp, byEmail] = await Promise.all([
            JobApplication.countDocuments({ ipHash, createdAt: { $gte: hourAgo } }),
            JobApplication.countDocuments({ email, createdAt: { $gte: hourAgo } }),
        ]);
        if (byIp >= 5 || byEmail >= 3) {
            return res.status(429).json({ message: 'Hai inviato troppe candidature in poco tempo. Riprova tra un po\'.' });
        }

        // Doppione: stessa email per la stessa posizione nelle
        // ultime 24 ore -> non creiamo una seconda candidatura.
        const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const duplicate = await JobApplication.findOne({
            positionId: position._id, email, createdAt: { $gte: dayAgo },
        }).select('_id');
        if (duplicate) {
            return res.status(409).json({
                message: 'Hai già inviato una candidatura per questa posizione nelle ultime 24 ore: l\'abbiamo ricevuta, non serve reinviarla.',
            });
        }

        const application = await JobApplication.create({
            positionId: position._id,
            positionTitle: position.title,
            name,
            email,
            phone,
            city,
            experience,
            skills,
            portfolioUrl: portfolioUrl || '',
            coverLetter,
            cvFileName: cv ? cv.fileName : '',
            cvMimeType: cv ? cv.mimeType : '',
            cvSize: cv ? cv.size : 0,
            status: 'new',
            threadCode: await generateThreadCode(),
            ipHash,
        });

        if (cv) {
            try {
                await JobApplicationCv.create({
                    applicationId: application._id,
                    fileName: cv.fileName,
                    mimeType: cv.mimeType,
                    size: cv.size,
                    data: cv.data,
                });
            } catch (cvError) {
                // Niente candidatura senza il suo CV: annulla tutto.
                await JobApplication.deleteOne({ _id: application._id }).catch(() => {});
                console.error('Job CV save error:', cvError.message);
                return res.status(500).json({ message: 'Salvataggio CV non riuscito. Riprova tra qualche minuto.' });
            }
        }

        // Notifica a Mattia sulla mail principale + conferma candidato.
        // Se un'email fallisce la candidatura resta salvata in dashboard.
        try {
            await sendJobApplicationNotificationEmail(application, position);
            application.notificationEmailSent = true;
        } catch (emailError) {
            console.error('Job notification email error:', emailError.message);
            application.notificationEmailError = String(emailError.message || 'invio fallito').slice(0, 300);
        }
        try {
            await sendJobApplicationConfirmationEmail(application, position);
            application.confirmationEmailSent = true;
        } catch (emailError) {
            console.error('Job confirmation email error:', emailError.message);
        }
        await application.save().catch(() => {});
        logActivity({ category: 'candidature', type: 'application_received', description: `Nuova candidatura di ${name} per ${position.title}`, actorName: name, actorEmail: email, meta: { position: position.title } });

        return res.status(201).json({
            message: 'Candidatura inviata. Ti abbiamo mandato un\'email di conferma.',
            id: application._id,
        });
    } catch (error) {
        console.error('Job application create error:', error);
        return res.status(500).json({ message: 'Invio non riuscito. Riprova tra qualche minuto.' });
    }
});

// --- Dashboard: badge nuove candidature ---
router.get('/admin/jobs/unread-count', verifyToken, requirePermission('jobs.view'), async (req, res) => {
    try {
        const [newCount, unreadReplies] = await Promise.all([
            JobApplication.countDocuments({ status: 'new' }),
            JobApplication.aggregate([{ $group: { _id: null, total: { $sum: '$unreadCandidateMessages' } } }]),
        ]);
        return res.json({ newCount: newCount + (unreadReplies[0]?.total || 0), unreadReplies: unreadReplies[0]?.total || 0 });
    } catch (error) {
        console.error('Jobs unread count error:', error);
        return res.status(500).json({ message: 'Errore caricamento candidature' });
    }
});

// --- Dashboard: sincronizza risposte email candidato (manuale) ---
router.post('/admin/jobs/sync-email', verifyToken, requirePermission('jobs.view'), async (req, res) => {
    try {
        const result = await syncJobEmails({ force: req.body?.force !== false });
        return res.json({
            message: result.error
                ? `Sincronizzazione non riuscita: ${result.error}`
                : result.imported
                    ? `Sincronizzate: ${result.imported} ${result.imported === 1 ? 'nuova risposta candidato' : 'nuove risposte candidato'} ✅`
                    : 'Email sincronizzate: nessuna nuova risposta candidato.',
            ...result,
        });
    } catch (error) {
        console.error('Jobs sync error:', error);
        return res.status(500).json({ message: 'Sincronizzazione email non riuscita.' });
    }
});

// --- Dashboard: posizioni (tutte, anche bozze/chiuse) ---
router.get('/admin/jobs/positions', verifyToken, requirePermission('jobs.view'), async (req, res) => {
    try {
        const positions = await JobPosition.find().sort({ createdAt: -1 }).limit(200).lean();
        const counts = await JobApplication.aggregate([
            { $group: { _id: '$positionId', total: { $sum: 1 }, nuovi: { $sum: { $cond: [{ $eq: ['$status', 'new'] }, 1, 0] } } } },
        ]);
        const byPosition = {};
        for (const c of counts) byPosition[String(c._id)] = { total: c.total, nuovi: c.nuovi };
        return res.json({
            positions: positions.map((p) => ({
                ...adminPosition(p),
                applicationsCount: byPosition[String(p._id)]?.total || 0,
                newApplicationsCount: byPosition[String(p._id)]?.nuovi || 0,
            })),
        });
    } catch (error) {
        console.error('Admin jobs positions error:', error);
        return res.status(500).json({ message: 'Errore caricamento posizioni' });
    }
});

router.post('/admin/jobs/positions', verifyToken, requirePermission('jobs.manage'), jsonSmall, async (req, res) => {
    try {
        const { data, error } = cleanPositionBody(req.body || {});
        if (error) return res.status(400).json({ message: error });
        const position = await JobPosition.create({ ...data, createdBy: req.userId });
        return res.status(201).json({ message: 'Posizione creata.', position: adminPosition(position) });
    } catch (error) {
        console.error('Admin job position create error:', error);
        return res.status(500).json({ message: 'Errore creazione posizione' });
    }
});

router.patch('/admin/jobs/positions/:id', verifyToken, requirePermission('jobs.manage'), jsonSmall, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Posizione non trovata' });
        const { data, error } = cleanPositionBody(req.body || {}, { partial: true });
        if (error) return res.status(400).json({ message: error });
        const position = await JobPosition.findById(req.params.id);
        if (!position) return res.status(404).json({ message: 'Posizione non trovata' });
        Object.assign(position, data, { updatedAt: new Date() });
        await position.save();
        return res.json({ message: 'Posizione aggiornata.', position: adminPosition(position) });
    } catch (error) {
        console.error('Admin job position patch error:', error);
        return res.status(500).json({ message: 'Errore aggiornamento posizione' });
    }
});

// Elimina posizione (solo proprietario) e le sue candidature+CV.
router.delete('/admin/jobs/positions/:id', verifyToken, isAdmin, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Posizione non trovata' });
        const position = await JobPosition.findById(req.params.id);
        if (!position) return res.status(404).json({ message: 'Posizione non trovata' });
        const applications = await JobApplication.find({ positionId: position._id }).select('_id');
        await JobApplicationCv.deleteMany({ applicationId: { $in: applications.map((a) => a._id) } });
        await JobApplicationAttachment.deleteMany({ applicationId: { $in: applications.map((a) => a._id) } });
        await JobApplication.deleteMany({ positionId: position._id });
        await JobPosition.deleteOne({ _id: position._id });
        return res.json({ message: `Posizione eliminata con ${applications.length} candidature.` });
    } catch (error) {
        console.error('Admin job position delete error:', error);
        return res.status(500).json({ message: 'Errore eliminazione posizione' });
    }
});

// --- Dashboard: candidature (filtro posizione/stato) ---
router.get('/admin/jobs/applications', verifyToken, requirePermission('jobs.view'), async (req, res) => {
    try {
        const filter = {};
        if (req.query.positionId && isValidId(req.query.positionId)) {
            filter.positionId = req.query.positionId;
        }
        if (APPLICATION_STATUSES.includes(req.query.status)) {
            filter.status = req.query.status;
        }
        // Elenco leggero: niente conversazione/note/testi lunghi, solo
        // i campi della lista. Il dettaglio completo si carica aprendo
        // la candidatura. La sync email NON blocca piu' l'elenco: la
        // avvia il client in background dopo il primo render.
        const [applications, grouped] = await Promise.all([
            JobApplication.find(filter)
                .select('positionId positionTitle name email status skills cvFileName unreadCandidateMessages lastCandidateReplyAt createdAt updatedAt')
                .sort({ createdAt: -1 })
                .limit(300)
                .lean(),
            JobApplication.aggregate([{ $group: { _id: '$status', total: { $sum: 1 } } }]),
        ]);
        const counts = { new: 0, reviewing: 0, interview: 0, accepted: 0, rejected: 0 };
        for (const g of grouped) if (counts[g._id] !== undefined) counts[g._id] = g.total;
        return res.json({ applications, counts });
    } catch (error) {
        console.error('Admin job applications error:', error);
        return res.status(500).json({ message: 'Errore caricamento candidature' });
    }
});

// Dettaglio completo di una candidatura (conversazione inclusa):
// caricato solo quando Mattia la apre, non nell'elenco.
router.get('/admin/jobs/applications/:id', verifyToken, requirePermission('jobs.view'), async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Candidatura non trovata' });
        const application = await JobApplication.findById(req.params.id).lean();
        if (!application) return res.status(404).json({ message: 'Candidatura non trovata' });
        return res.json({ application: serializeApplication(application) });
    } catch (error) {
        console.error('Admin job application detail error:', error);
        return res.status(500).json({ message: 'Errore caricamento candidatura' });
    }
});

// Apertura candidatura: segna lette le risposte candidato.
router.post('/admin/jobs/applications/:id/read', verifyToken, requirePermission('jobs.view'), async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Candidatura non trovata' });
        const application = await JobApplication.findByIdAndUpdate(
            req.params.id,
            { $set: { unreadCandidateMessages: 0 } },
            { new: true }
        );
        if (!application) return res.status(404).json({ message: 'Candidatura non trovata' });
        return res.json({ application: serializeApplication(application) });
    } catch (error) {
        console.error('Admin job application read error:', error);
        return res.status(500).json({ message: 'Errore apertura candidatura' });
    }
});

// Stato e note interne di una candidatura.
router.patch('/admin/jobs/applications/:id', verifyToken, requirePermission('jobs.manage'), jsonSmall, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Candidatura non trovata' });
        const application = await JobApplication.findById(req.params.id);
        if (!application) return res.status(404).json({ message: 'Candidatura non trovata' });
        application._wasAccepted = application.status === 'accepted';
        if (req.body?.status !== undefined) {
            if (!APPLICATION_STATUSES.includes(req.body.status)) {
                return res.status(400).json({ message: 'Stato candidatura non valido.' });
            }
            // Accettata e' permanente: non torna mai a valutazione.
            if (application.status === 'accepted' && req.body.status !== 'accepted') {
                return res.status(400).json({ message: 'Candidatura gia\' Accettata: lo stato resta Accettata e non puo\' tornare indietro.' });
            }
            // Rifiuta = elimina definitivamente (scelta Mattia 29/12/2026):
            // solo proprietario, nessuna email automatica al candidato.
            if (req.body.status === 'rejected') {
                if (!req.access?.isOwner) {
                    return res.status(403).json({ message: 'Solo Mattia puo\' rifiutare ed eliminare una candidatura.' });
                }
                await JobApplicationCv.deleteMany({ applicationId: application._id });
                await JobApplicationAttachment.deleteMany({ applicationId: application._id });
                await JobApplication.deleteOne({ _id: application._id });
                logActivity({ category: 'candidature', type: 'application_rejected_deleted', description: `Candidatura di ${application.name} (${application.positionTitle}): rifiutata ed eliminata definitivamente`, actor: req.user, meta: { status: 'rejected' } });
                return res.json({ message: 'Candidatura rifiutata ed eliminata definitivamente.', deleted: true });
            }
            application.status = req.body.status;
        }
        if (req.body?.notes !== undefined) {
            application.notes = clean(req.body.notes, 4000);
        }
        const wasAccepted = application._wasAccepted;
        application.updatedAt = new Date();
        await application.save();
        let extra = '';
        if (req.body?.status === 'accepted' && !wasAccepted) {
            try { await ensureThreadCode(application); await sendJobAcceptedEmail(application); extra = ' Email «candidatura accettata» inviata.'; }
            catch (e) { console.error('Job accepted email error:', e.message); extra = ' Email di accettazione non riuscita: riprova con Rispondi via email.'; }
            const position = await JobPosition.findById(application.positionId);
            if (position) {
                const acceptedCount = await JobApplication.countDocuments({ positionId: position._id, status: 'accepted' });
                if (acceptedCount >= Math.max(1, position.openings || 1) && position.status === 'open') {
                    position.status = 'closed'; position.updatedAt = new Date(); await position.save();
                    extra += ' Posti esauriti: annuncio chiuso e nascosto dal sito, nuove candidature bloccate.';
                } else if (position.status === 'open') {
                    extra += ` Posti rimasti: ${Math.max(0,(position.openings||1)-acceptedCount)}.`;
                }
            }
        }
        if (req.body?.status !== undefined) logActivity({ category: 'candidature', type: 'application_status', description: `Candidatura di ${application.name} (${application.positionTitle}): stato ${application.status}`, actor: req.user, meta: { status: application.status } });
        return res.json({ message: `Candidatura aggiornata.${extra}`, application: serializeApplication(application) });
    } catch (error) {
        console.error('Admin job application patch error:', error);
        return res.status(500).json({ message: 'Errore aggiornamento candidatura' });
    }
});

const shareHash = (t) => crypto.createHash('sha256').update(String(t||'')).digest('hex');
const validShare = async (id, token) => {
    if (!isValidId(id) || !token) return null;
    const a = await JobApplication.findById(id);
    if (!a || !a.shareTokenHash || !a.shareExpiresAt || a.shareExpiresAt < new Date()) return null;
    const h = Buffer.from(shareHash(token)); const stored = Buffer.from(a.shareTokenHash);
    if (h.length !== stored.length || !crypto.timingSafeEqual(h, stored)) return null;
    return a;
};
// Link privato firmato (solo Mattia/Pingu): scadenza 7 giorni, revocabile, noindex.
router.post('/admin/jobs/applications/:id/share-link', verifyToken, requirePermission('jobs.manage'), jsonSmall, async (req,res)=>{
    try{
        if(!isValidId(req.params.id)) return res.status(404).json({message:'Candidatura non trovata'});
        const a=await JobApplication.findById(req.params.id); if(!a) return res.status(404).json({message:'Candidatura non trovata'});
        const token=crypto.randomBytes(32).toString('base64url');
        a.shareTokenHash=shareHash(token); a.shareExpiresAt=new Date(Date.now()+7*24*60*60*1000); await a.save();
        const base=(process.env.APP_URL||'https://matty47ghigo-studios.it').replace(/\/$/,'');
        return res.json({url:`${base}/candidatura-privata/${a._id}?token=${token}`,expiresAt:a.shareExpiresAt});
    }catch(e){console.error(e);return res.status(500).json({message:'Creazione link non riuscita'});}
});
router.delete('/admin/jobs/applications/:id/share-link', verifyToken, requirePermission('jobs.manage'), async (req,res)=>{
    const a=await JobApplication.findById(req.params.id).catch(()=>null); if(!a) return res.status(404).json({message:'Candidatura non trovata'});
    a.shareTokenHash=''; a.shareExpiresAt=null; await a.save(); return res.json({message:'Link privato revocato ✅'});
});
router.get('/jobs/private/:id', async (req,res)=>{
    res.setHeader('X-Robots-Tag','noindex, nofollow'); res.setHeader('Cache-Control','private, no-store');
    const a=await validShare(req.params.id, req.query.token);
    if(!a) return res.status(404).json({message:'Link non valido, scaduto o revocato.'});
    const obj=serializeApplication(a); delete obj.notes; delete obj.replies; delete obj.candidateReplies; delete obj.threadCode;
    return res.json({application:obj,expiresAt:a.shareExpiresAt});
});
router.get('/jobs/private/:id/cv', async (req,res)=>{
    res.setHeader('X-Robots-Tag','noindex, nofollow'); res.setHeader('Cache-Control','private, no-store');
    const a=await validShare(req.params.id, req.query.token);
    if(!a) return res.status(404).json({message:'Link non valido, scaduto o revocato.'});
    const cv=await JobApplicationCv.findOne({applicationId:a._id});
    if(!cv) return res.status(404).json({message:'Nessun CV allegato'});
    res.setHeader('Content-Type',cv.mimeType||'application/octet-stream');
    res.setHeader('Content-Disposition',`attachment; filename="${String(cv.fileName).replace(/["\r\n]/g,'_')}"`);
    return res.end(cv.data);
});

// Dashboard: rispondi via email al candidato (+ link prenotazione colloquio).
router.post('/admin/jobs/applications/:id/reply', verifyToken, requirePermission('jobs.manage'), jsonSmall, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Candidatura non trovata' });
        const application = await JobApplication.findById(req.params.id);
        if (!application) return res.status(404).json({ message: 'Candidatura non trovata' });
        const message = clean(req.body?.message, 6000);
        const subject = clean(req.body?.subject, 160) || `Aggiornamento candidatura — ${application.positionTitle}`;
        const bookingUrl = req.body?.bookingUrl ? cleanHttpUrl(req.body.bookingUrl) : '';
        if (message.length < 2) return res.status(400).json({ message: 'Scrivi il messaggio da inviare al candidato.' });
        if (bookingUrl === null) return res.status(400).json({ message: 'Il link di prenotazione non sembra valido.' });
        await ensureThreadCode(application);
        const messageId = `<candidatura-${application.threadCode.toLowerCase()}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}@matty47ghigo-studios.it>`;
        await sendJobCandidateReplyEmail(application, { subject, message, bookingUrl: bookingUrl || '', messageId });
        application.outboundMessageIds = [...(application.outboundMessageIds || []), messageId];
        application.unreadCandidateMessages = 0;
        application.replies = [...(application.replies || []), { subject, message, bookingUrl: bookingUrl || '', emailMessageId: messageId, sentAt: new Date() }];
        if (bookingUrl && ['new','reviewing'].includes(application.status)) application.status = 'interview';
        else if (application.status === 'new') application.status = 'reviewing';
        application.updatedAt = new Date();
        await application.save();
        logActivity({ category: 'candidature', type: 'application_reply', description: `Risposta inviata alla candidatura di ${application.name} (${application.positionTitle})${bookingUrl ? ' con link colloquio' : ''}`, actor: req.user, meta: { status: application.status } });
        return res.json({ message: bookingUrl ? 'Email con link colloquio inviata al candidato ✅' : 'Email inviata al candidato ✅', application: serializeApplication(application) });
    } catch (error) {
        console.error('Job candidate reply error:', error);
        return res.status(500).json({ message: 'Invio email non riuscito. Riprova.' });
    }
});

// Elimina candidatura + CV (solo proprietario, es. spam/test).
router.delete('/admin/jobs/applications/:id', verifyToken, isAdmin, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Candidatura non trovata' });
        const application = await JobApplication.findById(req.params.id);
        if (!application) return res.status(404).json({ message: 'Candidatura non trovata' });
        await JobApplicationCv.deleteMany({ applicationId: application._id });
        await JobApplicationAttachment.deleteMany({ applicationId: application._id });
        await JobApplication.deleteOne({ _id: application._id });
        return res.json({ message: 'Candidatura eliminata.' });
    } catch (error) {
        console.error('Admin job application delete error:', error);
        return res.status(500).json({ message: 'Errore eliminazione candidatura' });
    }
});

// Scarica CV: solo dashboard con permesso jobs.view, mai pubblico.
router.get('/admin/jobs/applications/:id/cv', verifyToken, requirePermission('jobs.view'), async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Candidatura non trovata' });
        const cv = await JobApplicationCv.findOne({ applicationId: req.params.id });
        if (!cv) return res.status(404).json({ message: 'Nessun CV allegato a questa candidatura' });
        const safeName = String(cv.fileName).replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', cv.mimeType || 'application/octet-stream');
        res.setHeader('Content-Length', cv.size);
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(cv.fileName)}`,
        );
        res.setHeader('Cache-Control', 'private, no-store');
        return res.end(cv.data);
    } catch (error) {
        console.error('Admin job CV download error:', error);
        if (!res.headersSent) return res.status(500).json({ message: 'Errore download CV' });
        return res.end();
    }
});

// Scarica allegato risposta candidato: solo dashboard jobs.view.
router.get('/admin/jobs/applications/:id/attachments/:attachmentId', verifyToken, requirePermission('jobs.view'), async (req, res) => {
    try {
        if (!isValidId(req.params.id) || !isValidId(req.params.attachmentId)) {
            return res.status(404).json({ message: 'Allegato non trovato' });
        }
        const att = await JobApplicationAttachment.findOne({
            _id: req.params.attachmentId, applicationId: req.params.id,
        });
        if (!att) return res.status(404).json({ message: 'Allegato non trovato' });
        const safeName = String(att.fileName).replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', att.mimeType || 'application/octet-stream');
        res.setHeader('Content-Length', att.size);
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(att.fileName)}`);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.end(att.data);
    } catch (error) {
        console.error('Admin job attachment download error:', error);
        if (!res.headersSent) return res.status(500).json({ message: 'Errore download allegato' });
        return res.end();
    }
});

module.exports = router;
