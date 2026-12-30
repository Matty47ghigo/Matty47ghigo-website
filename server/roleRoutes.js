// Ruoli e personale: solo il proprietario (Mattia) crea ruoli e li
// assegna. Il personale non puo' promuoversi, modificare ruoli o
// declassare il proprietario: ogni endpoint qui e' owner-only.
const express = require('express');
const mongoose = require('mongoose');
const { User, StaffRole, PERMISSIONS, isAdminEmail } = require('./db');
const { logActivity } = require('./activityLog');
const { sendTeamMediaNotificationEmail } = require('./email');
const { verifyToken, isAdmin, getAccess, sanitizeUser } = require('./authMiddleware');

const router = express.Router();
const isValidId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));
const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const PERMISSION_LABELS = {
    'tickets.view': 'Ticket: vedere tutti i ticket',
    'tickets.reply': 'Ticket: rispondere e chiudere',
    'downloads.view': 'Area Download Utenti: vedere clienti e consegne',
    'downloads.send': 'Area Download Utenti: inviare/modificare file, link e note',
    'orders.view': 'Ordini Shop: vedere gli ordini',
    'orders.manage': 'Ordini Shop: modificare stato e prenotazioni',
    'products.view': 'Prodotti: vedere il catalogo admin',
    'products.manage': 'Prodotti: creare/modificare/eliminare',
    'coupons.view': 'Coupon: vedere i coupon',
    'coupons.manage': 'Coupon: creare/eliminare',
    'users.view': 'Utenti: vedere elenco utenti (sola lettura)',
    'newsletter.view': 'Newsletter: vedere gli iscritti',
    'newsletter.manage': 'Newsletter: creare e inviare post',
    'quotes.view': 'Preventivi: vedere le richieste di preventivo',
    'quotes.reply': 'Preventivi: rispondere ai clienti dalla dashboard',
    'jobs.view': 'Candidature: vedere posizioni e candidature (CV incluso)',
    'jobs.manage': 'Candidature: creare/modificare posizioni e gestire candidature',
    'analytics.view': 'Analytics: vedere le statistiche',
    'teammedia.use': 'Team Media: sezione comune, chat di gruppo, progetti a pipeline e proprie bozze',
    'maintenance.manage': 'Manutenzione: attivare/disattivare la manutenzione del sito',
};

const cleanPermissions = (value) => {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((p) => PERMISSIONS.includes(p)))];
};

const roleWithCount = async (role) => ({
    _id: role._id,
    name: role.name,
    description: role.description || '',
    permissions: role.permissions || [],
    usersCount: await User.countDocuments({ staffRoleId: role._id }),
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
});

// Chi sono e cosa posso fare (il frontend aggiorna menu e sezioni).
router.get('/auth/me', verifyToken, async (req, res) => {
    try {
        const access = await getAccess(req.userId);
        if (!access) return res.status(404).json({ message: 'Utente non trovato' });
        res.json({ user: sanitizeUser(access.user, access) });
    } catch (error) {
        console.error('Auth me error:', error);
        res.status(500).json({ message: 'Errore caricamento profilo' });
    }
});

router.get('/admin/roles', verifyToken, isAdmin, async (req, res) => {
    try {
        const roles = await StaffRole.find().sort({ createdAt: 1 }).lean();
        res.json({
            roles: await Promise.all(roles.map(roleWithCount)),
            permissions: PERMISSIONS.map((key) => ({ key, label: PERMISSION_LABELS[key] || key })),
        });
    } catch (error) {
        console.error('Roles list error:', error);
        res.status(500).json({ message: 'Errore caricamento ruoli' });
    }
});

router.post('/admin/roles', verifyToken, isAdmin, async (req, res) => {
    try {
        const name = String(req.body?.name || '').trim();
        if (!name) return res.status(400).json({ message: 'Dai un nome al ruolo (es. Assistenza)' });
        if (name.length > 60) return res.status(400).json({ message: 'Nome ruolo troppo lungo' });
        const existing = await StaffRole.findOne({ name: new RegExp(`^${escapeRegExp(name)}$`, 'i') });
        if (existing) return res.status(400).json({ message: 'Esiste gia\' un ruolo con questo nome' });
        const role = await StaffRole.create({
            name,
            description: String(req.body?.description || '').trim().slice(0, 300),
            permissions: cleanPermissions(req.body?.permissions),
            createdBy: req.userId,
        });
        logActivity({ category: 'assistenza', type: 'role_created', description: `Ruolo personale creato: ${role.name}`, actor: req.user });
        res.status(201).json(await roleWithCount(role.toObject()));
    } catch (error) {
        console.error('Role create error:', error);
        res.status(500).json({ message: 'Errore creazione ruolo' });
    }
});

router.put('/admin/roles/:id', verifyToken, isAdmin, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Ruolo non valido' });
        const role = await StaffRole.findById(req.params.id);
        if (!role) return res.status(404).json({ message: 'Ruolo non trovato' });
        if (req.body?.name !== undefined) {
            const name = String(req.body.name || '').trim();
            if (!name) return res.status(400).json({ message: 'Dai un nome al ruolo' });
            const existing = await StaffRole.findOne({ _id: { $ne: role._id }, name: new RegExp(`^${escapeRegExp(name)}$`, 'i') });
            if (existing) return res.status(400).json({ message: 'Esiste gia\' un ruolo con questo nome' });
            role.name = name;
        }
        if (req.body?.description !== undefined) role.description = String(req.body.description || '').trim().slice(0, 300);
        if (req.body?.permissions !== undefined) role.permissions = cleanPermissions(req.body.permissions);
        role.updatedAt = new Date();
        await role.save();
        logActivity({ category: 'assistenza', type: 'role_updated', description: `Ruolo personale modificato: ${role.name}`, actor: req.user });
        res.json(await roleWithCount(role.toObject()));
    } catch (error) {
        console.error('Role update error:', error);
        res.status(500).json({ message: 'Errore modifica ruolo' });
    }
});

router.delete('/admin/roles/:id', verifyToken, isAdmin, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Ruolo non valido' });
        const role = await StaffRole.findById(req.params.id);
        if (!role) return res.status(404).json({ message: 'Ruolo non trovato' });
        // Chi aveva il ruolo torna cliente normale, account intatto.
        const unassigned = await User.updateMany({ staffRoleId: role._id }, { $set: { staffRoleId: null } });
        await StaffRole.deleteOne({ _id: role._id });
        logActivity({ category: 'assistenza', type: 'role_deleted', description: `Ruolo personale eliminato: ${role.name}`, actor: req.user });
        res.json({ message: 'Ruolo eliminato', unassigned: unassigned.modifiedCount || 0 });
    } catch (error) {
        console.error('Role delete error:', error);
        res.status(500).json({ message: 'Errore eliminazione ruolo' });
    }
});

// Assegna/rimuove il ruolo a un utente registrato (solo proprietario).
router.put('/admin/users/:id/staff-role', verifyToken, isAdmin, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Utente non valido' });
        const target = await User.findById(req.params.id);
        if (!target) return res.status(404).json({ message: 'Utente non trovato' });
        if (isAdminEmail(target.email)) {
            return res.status(400).json({ message: 'Il proprietario ha gia\' tutti i permessi e non puo\' essere modificato' });
        }
        const roleId = req.body?.roleId || null;
        let role = null;
        if (roleId) {
            if (!isValidId(roleId)) return res.status(400).json({ message: 'Ruolo non valido' });
            role = await StaffRole.findById(roleId);
            if (!role) return res.status(404).json({ message: 'Ruolo non trovato' });
        }
        target.staffRoleId = role ? role._id : null;
        target.isAdmin = false;
        await target.save();
        if (role && (role.permissions || []).includes('teammedia.use')) {
            sendTeamMediaNotificationEmail('business.matty47ghigo@gmail.com', 'Membro Team Media attivato', `${target.name || ''} ${target.surname || ''} (${target.email}) e' stato attivato nel Team Media con ruolo ${role.name}.`).catch(() => {});
            if (target.email) sendTeamMediaNotificationEmail(target.email, 'Benvenuto nel Team Media', `Il tuo ruolo ${role.name} e' attivo. Nella sezione comune trovi la chat di gruppo, i progetti condivisi del Team Media e le tue bozze.`).catch(() => {});
        }
        logActivity({ category: 'assistenza', type: 'staff_role_assigned', description: role ? `Ruolo ${role.name} assegnato a ${target.name || ''} ${target.surname || ''}`.trim() : `Ruolo personale rimosso a ${target.name || ''} ${target.surname || ''}`.trim(), actor: req.user, targetUserId: target._id });
        res.json({
            _id: target._id,
            email: target.email,
            staffRoleId: target.staffRoleId,
            staffRole: role ? { _id: role._id, name: role.name } : null,
        });
    } catch (error) {
        console.error('Staff role assign error:', error);
        res.status(500).json({ message: 'Errore assegnazione ruolo' });
    }
});

module.exports = router;
