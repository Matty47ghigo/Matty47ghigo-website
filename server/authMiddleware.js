const jwt = require('jsonwebtoken');
const { contactCompletion, effectiveTwoFactorMethods } = require('./authVerification');
const { User, StaffRole, PERMISSIONS, isAdminEmail, fixAdminRoles, refreshEffectivePicture } = require('./db');

// Verify JWT token middleware
const verifyToken = async (req, res, next) => {
    try {
        const token = req.cookies.token;
        if (!token) {
            return res.status(401).json({ message: 'Token di autenticazione mancante' });
        }
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.userId = decoded.userId;
        req.userEmail = decoded.email;
        next();
    } catch (error) {
        if (error.name === 'JsonWebTokenError') {
            return res.status(401).json({ message: 'Token non valido' });
        }
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ message: 'Token scaduto' });
        }
        return res.status(500).json({ message: 'Errore verifica autenticazione' });
    }
};

// Un permesso di gestione include la lettura della stessa sezione.
const IMPLIED = {
    'tickets.reply': ['tickets.view'],
    'downloads.send': ['downloads.view'],
    'orders.manage': ['orders.view'],
    'products.manage': ['products.view'],
    'coupons.manage': ['coupons.view'],
    'newsletter.manage': ['newsletter.view'],
    'quotes.reply': ['quotes.view'],
    'jobs.manage': ['jobs.view'],
};
const expandPermissions = (perms) => {
    const set = new Set((perms || []).filter((p) => PERMISSIONS.includes(p)));
    for (const p of [...set]) (IMPLIED[p] || []).forEach((x) => set.add(x));
    return [...set];
};

// Accesso effettivo di un utente: proprietario (Mattia, tutti i
// permessi), personale con ruolo (solo i permessi del ruolo) o
// cliente normale (nessun permesso staff).
const getAccess = async (userId) => {
    await fixAdminRoles();
    const user = await User.findById(userId);
    if (!user) return null;
    const isOwner = !!user.isAdmin && isAdminEmail(user.email);
    let role = null;
    let permissions = [];
    if (isOwner) {
        permissions = [...PERMISSIONS];
    } else if (user.staffRoleId) {
        role = await StaffRole.findById(user.staffRoleId).lean();
        if (role) permissions = expandPermissions(role.permissions);
    }
    return {
        user,
        isOwner,
        role: role ? { _id: role._id, name: role.name, description: role.description || '' } : null,
        permissions,
        has: (perm) => isOwner || permissions.includes(perm),
    };
};

// Solo proprietario (Mattia). Usato per ruoli/personale, ban, reset,
// sincronizzazioni e altre azioni che il personale non deve fare.
const isAdmin = async (req, res, next) => {
    try {
        const access = await getAccess(req.userId);
        if (!access) return res.status(404).json({ message: 'Utente non trovato' });
        if (!access.isOwner) {
            return res.status(403).json({ message: 'Accesso negato. Solo il proprietario puo\' accedere a questa risorsa.' });
        }
        req.user = access.user;
        req.access = access;
        next();
    } catch (error) {
        return res.status(500).json({ message: 'Errore verifica permessi' });
    }
};

// Proprietario oppure personale con almeno uno dei permessi indicati.
const requirePermission = (...perms) => async (req, res, next) => {
    try {
        const access = await getAccess(req.userId);
        if (!access) return res.status(404).json({ message: 'Utente non trovato' });
        if (!perms.some((p) => access.has(p))) {
            return res.status(403).json({ message: 'Accesso negato: il tuo ruolo non ha il permesso per questa sezione.' });
        }
        req.user = access.user;
        req.access = access;
        next();
    } catch (error) {
        return res.status(500).json({ message: 'Errore verifica permessi' });
    }
};

const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const generateToken = (userId, email, ttlMs = DEFAULT_SESSION_TTL_MS) => {
    return jwt.sign(
        { userId, email },
        process.env.JWT_SECRET,
        { expiresIn: Math.max(60, Math.floor(ttlMs / 1000)) }
    );
};

const setTokenCookie = (res, token, ttlMs = DEFAULT_SESSION_TTL_MS) => {
    res.cookie('token', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
        maxAge: ttlMs
    });
};

// Sanitize user object before sending to client
const sanitizeUser = (user, access = null) => {
    const userObj = user.toObject ? user.toObject() : { ...user };
    // Foto effettiva sempre con priorita' manuale > Google > altro
    // social, anche per account vecchi senza campi separati.
    refreshEffectivePicture(userObj);
    userObj.hasManualPicture = !!userObj.manualPicture;
    userObj.hasGooglePicture = !!userObj.googlePicture;
    delete userObj.manualPicture;
    delete userObj.fallbackPicture;
    delete userObj.fallbackPictureSource;
    const isOwner = access ? access.isOwner : (!!userObj.isAdmin && isAdminEmail(userObj.email));
    userObj.isAdmin = isOwner;
    userObj.isOwner = isOwner;
    userObj.permissions = access ? access.permissions : (isOwner ? [...PERMISSIONS] : (userObj.permissions || []));
    userObj.staffRole = access ? access.role : (userObj.staffRole || null);
    // Metodi di accesso collegati allo stesso account (per il Profilo):
    // password mai esposta, solo se e' impostata.
    userObj.hasPassword = !!userObj.passwordHash;
    const linked = userObj.linkedAccounts || {};
    userObj.authMethods = {
        password: !!userObj.passwordHash,
        google: !!linked.google || userObj.provider === 'google',
        github: !!linked.github || userObj.provider === 'github',
        discord: !!linked.discord || userObj.provider === 'discord',
        telegram: !!linked.telegram || userObj.provider === 'telegram',
        // Telefono salvato: login numero + stessa password.
        phone: !!userObj.phone,
    };
    delete userObj.passwordHash;
    userObj.twoFactorBackupCodesCount = Array.isArray(userObj.twoFactorBackupCodes) ? userObj.twoFactorBackupCodes.length : 0;
    delete userObj.twoFactorSecret;
    delete userObj.twoFactorPendingSecret;
    delete userObj.twoFactorPendingExpires;
    delete userObj.twoFactorBackupCodes;
    delete userObj.tempAuthCode;
    delete userObj.tempAuthCodeExpires;
    delete userObj.resetPasswordToken;
    delete userObj.resetPasswordExpires;
    delete userObj.verificationToken;
    userObj.contactCompletion = contactCompletion(userObj);
    userObj.twoFactorMethods = effectiveTwoFactorMethods(userObj);
    return userObj;
};

module.exports = {
    verifyToken,
    isAdmin,
    isOwner: isAdmin,
    requirePermission,
    getAccess,
    expandPermissions,
    generateToken,
    setTokenCookie,
    sanitizeUser
};
