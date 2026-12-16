// Area Download personalizzata.
//
// Flusso: il cliente compra -> apre un ticket dicendo come vuole il
// prodotto -> l'admin (Mattia) dall'elenco utenti carica il file
// (zip/cartella zippata/qualsiasi file) su quel cliente, collegandolo
// opzionalmente a ordine e ticket -> il cliente lo scarica da
// Dashboard -> Download.
//
// Storage: MongoDB gia' collegato, file a chunk (DeliveryChunk).
// Niente storage esterno, niente nuove credenziali. L'upload e' a
// pezzi binari da 3MB per stare sotto il limite payload delle
// funzioni Vercel (~4.5MB a richiesta): cosi' si caricano file fino
// a MAX_FILE_SIZE anche se una singola richiesta non puo' contenerli.
//
// Sicurezza: ogni endpoint richiede login (JWT cookie). Solo admin
// carica/elimina; solo il proprietario (userId dal token) o un admin
// scarica. Nessun link pubblico permanente, nessun file nelle API
// pubbliche prodotti.
const express = require('express');
const mongoose = require('mongoose');
const { User, Ticket, Order, Delivery, DeliveryChunk } = require('./db');
const { verifyToken, requirePermission, getAccess } = require('./authMiddleware');

const router = express.Router();

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB per file
const CHUNK_SIZE = 3 * 1024 * 1024; // 3 MB binari per richiesta (< 4.5MB Vercel)

const isValidId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));

// Metadati sicuri da mandare al client (mai i chunk).
const publicDelivery = (d) => ({
    _id: d._id,
    userId: d.userId,
    type: d.type || 'file',
    title: d.title,
    notes: d.notes || '',
    url: d.url || '',
    content: d.content || '',
    fileName: d.fileName,
    mimeType: d.mimeType,
    size: d.size,
    orderId: d.orderId || null,
    orderNumber: d.orderNumber || null,
    ticketId: d.ticketId || null,
    status: d.status,
    downloadCount: d.downloadCount || 0,
    lastDownloadedAt: d.lastDownloadedAt || null,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
});

const cleanHttpUrl = (value) => {
    try {
        const u = new URL(String(value || '').trim());
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
        return u.toString();
    } catch { return null; }
};

// Valida collegamenti ordine/ticket: devono appartenere al cliente.
const resolveLinks = async (userId, body) => {
    let orderId = null; let orderNumber = null; let ticketId = null;
    if (body?.orderId) {
        if (!isValidId(body.orderId)) return { error: 'Ordine non valido' };
        const order = await Order.findById(body.orderId).select('userId orderNumber');
        if (!order || String(order.userId) !== String(userId)) return { error: 'Ordine non trovato per questo utente' };
        orderId = order._id; orderNumber = order.orderNumber || null;
    }
    if (body?.ticketId) {
        if (!isValidId(body.ticketId)) return { error: 'Ticket non valido' };
        const ticket = await Ticket.findById(body.ticketId).select('userId');
        if (!ticket || String(ticket.userId) !== String(userId)) return { error: 'Ticket non trovato per questo utente' };
        ticketId = ticket._id;
    }
    return { orderId, orderNumber, ticketId };
};

// Avvisa nel ticket collegato che la consegna e' pronta.
const notifyTicket = async (delivery, adminId) => {
    if (!delivery.ticketId) return;
    try {
        const ticket = await Ticket.findById(delivery.ticketId);
        if (!ticket) return;
        ticket.messages.push({
            senderId: adminId,
            role: 'admin',
            content: `La consegna "${delivery.title}" e' pronta: la trovi nella tua Area Download (Dashboard -> Download).`,
            date: new Date(),
        });
        if (ticket.status !== 'closed') ticket.status = 'answered';
        await ticket.save();
    } catch (e) { console.error('Delivery ticket notice error:', e.message); }
};

// --- Elenco download del cliente loggato ---
router.get('/downloads', verifyToken, async (req, res) => {
    try {
        const [deliveries, orders] = await Promise.all([
            Delivery.find({ userId: req.userId, status: 'ready' }).sort({ createdAt: -1 }),
            Order.find({ userId: req.userId, status: { $in: ['processing', 'completed'] } })
                .select('orderNumber items status deliveryStatus deliveryCompletedAt createdAt')
                .sort({ createdAt: -1 }),
        ]);
        res.json({
            deliveries: deliveries.map(publicDelivery),
            orders: orders.map((o) => ({
                _id: o._id,
                orderNumber: o.orderNumber || null,
                items: (o.items || []).map((it) => ({ name: it.name, quantity: it.quantity })),
                status: o.status,
                deliveryStatus: o.deliveryStatus || 'pending',
                deliveryCompletedAt: o.deliveryCompletedAt || null,
                createdAt: o.createdAt,
            })),
        });
    } catch (error) {
        console.error('Downloads list error:', error);
        res.status(500).json({ message: 'Errore caricamento download' });
    }
});

// --- Clienti Area Download Utenti (admin) ---
// Solo clienti veri: utenti registrati NON admin che hanno acquistato
// (almeno un ordine processing/completed collegato all'account).
// Gli admin sono esclusi anche se hanno ordini con la loro email:
// quell'ordine non risulta un cliente valido in questo elenco
// (l'ordine non viene cancellato, semplicemente non compare qui).
router.get('/admin/download-customers', verifyToken, requirePermission('downloads.view'), async (req, res) => {
    try {
        const purchasedOrders = await Order.find({
            userId: { $ne: null },
            status: { $in: ['processing', 'completed'] },
        }).select('userId').lean();
        const buyerIds = [...new Set(purchasedOrders.map((o) => String(o.userId)))];
        if (buyerIds.length === 0) return res.json([]);
        const users = await User.find({
            _id: { $in: buyerIds },
            isAdmin: { $ne: true },
            // Solo clienti veri: fuori anche il personale con ruolo,
            // anche se ha acquistato come cliente.
            $or: [{ staffRoleId: null }, { staffRoleId: { $exists: false } }],
        })
            .select('name surname email picture isAdmin staffRoleId createdAt lastLogin')
            .sort({ lastLogin: -1 })
            .lean();
        const userIds = users.map((u) => u._id);
        const [tickets, deliveries] = await Promise.all([
            Ticket.find({ userId: { $in: userIds } })
                .select('userId subject status orderId orderNumber createdAt')
                .sort({ createdAt: -1 }).lean(),
            Delivery.find({ userId: { $in: userIds } })
                .select('userId title fileName size status createdAt')
                .sort({ createdAt: -1 }).lean(),
        ]);
        const byUser = (rows) => {
            const map = {};
            for (const row of rows) {
                const key = String(row.userId || '');
                if (!map[key]) map[key] = [];
                map[key].push(row);
            }
            return map;
        };
        const ticketsByUser = byUser(tickets);
        const deliveriesByUser = byUser(deliveries);
        const ordersCountByUser = {};
        for (const o of purchasedOrders) {
            const key = String(o.userId);
            ordersCountByUser[key] = (ordersCountByUser[key] || 0) + 1;
        }
        for (const user of users) {
            const userTickets = ticketsByUser[String(user._id)] || [];
            user.tickets = userTickets;
            user.ticketsCount = userTickets.length;
            user.openTicketsCount = userTickets.filter((t) => t.status !== 'closed').length;
            user.deliveriesCount = (deliveriesByUser[String(user._id)] || [])
                .filter((d) => d.status === 'ready').length;
            user.ordersCount = ordersCountByUser[String(user._id)] || 0;
        }
        res.json(users);
    } catch (error) {
        console.error('Download customers error:', error);
        res.status(500).json({ message: 'Errore caricamento clienti download' });
    }
});

// --- Elenco consegne di un utente (admin, per il pannello Utenti) ---
router.get('/admin/users/:userId/downloads', verifyToken, requirePermission('downloads.view'), async (req, res) => {
    try {
        if (!isValidId(req.params.userId)) return res.status(400).json({ message: 'Utente non valido' });
        const deliveries = await Delivery.find({ userId: req.params.userId })
            .sort({ createdAt: -1 });
        res.json(deliveries.map(publicDelivery));
    } catch (error) {
        console.error('Admin downloads list error:', error);
        res.status(500).json({ message: 'Errore caricamento consegne' });
    }
});

// --- Inizio upload (admin): crea la consegna in stato uploading ---
router.post('/admin/users/:userId/downloads/init', verifyToken, requirePermission('downloads.send'), express.json(), async (req, res) => {
    try {
        const { userId } = req.params;
        if (!isValidId(userId)) return res.status(400).json({ message: 'Utente non valido' });
        const targetUser = await User.findById(userId).select('_id');
        if (!targetUser) return res.status(404).json({ message: 'Utente non trovato' });

        const title = String(req.body?.title || '').trim().slice(0, 200);
        const notes = String(req.body?.notes || '').trim().slice(0, 2000);
        const fileName = String(req.body?.fileName || '').trim().slice(0, 255);
        const mimeType = String(req.body?.mimeType || 'application/octet-stream').slice(0, 120);
        const size = Number(req.body?.size);
        if (!title) return res.status(400).json({ message: 'Inserisci un titolo per la consegna' });
        if (!fileName) return res.status(400).json({ message: 'Nome file mancante' });
        if (!Number.isInteger(size) || size <= 0) return res.status(400).json({ message: 'Dimensione file non valida' });
        if (size > MAX_FILE_SIZE) {
            return res.status(400).json({
                message: `File troppo grande: massimo ${Math.round(MAX_FILE_SIZE / 1024 / 1024)} MB. Per file piu' grandi comprimi in zip o dividili.`,
            });
        }

        const links = await resolveLinks(userId, req.body);
        if (links.error) return res.status(400).json({ message: links.error });
        const { orderId, orderNumber, ticketId } = links;

        const delivery = await Delivery.create({
            userId,
            uploadedBy: req.userId,
            title,
            notes,
            fileName,
            mimeType,
            size,
            chunkCount: Math.ceil(size / CHUNK_SIZE),
            orderId,
            orderNumber,
            ticketId,
            status: 'uploading',
        });
        res.json({ delivery: publicDelivery(delivery), chunkSize: CHUNK_SIZE, maxFileSize: MAX_FILE_SIZE });
    } catch (error) {
        console.error('Download init error:', error);
        res.status(500).json({ message: 'Errore avvio caricamento' });
    }
});

// --- Un pezzo del file (admin, binario grezzo) ---
router.post(
    '/admin/downloads/:id/chunks/:index',
    verifyToken,
    requirePermission('downloads.send'),
    express.raw({ type: () => true, limit: CHUNK_SIZE + 1024 }),
    async (req, res) => {
        try {
            if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Consegna non valida' });
            const index = Number(req.params.index);
            const delivery = await Delivery.findById(req.params.id);
            if (!delivery) return res.status(404).json({ message: 'Consegna non trovata' });
            if (delivery.status !== 'uploading') return res.status(400).json({ message: 'Caricamento gia completato' });
            if (!Number.isInteger(index) || index < 0 || index >= delivery.chunkCount) {
                return res.status(400).json({ message: 'Pezzo file non valido' });
            }
            const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
            const expected = index === delivery.chunkCount - 1
                ? delivery.size - CHUNK_SIZE * (delivery.chunkCount - 1)
                : CHUNK_SIZE;
            if (data.length !== expected) {
                return res.status(400).json({ message: `Pezzo ${index + 1} di dimensione sbagliata (${data.length} invece di ${expected})` });
            }
            await DeliveryChunk.updateOne(
                { deliveryId: delivery._id, index },
                { $set: { data } },
                { upsert: true },
            );
            res.json({ ok: true, index });
        } catch (error) {
            console.error('Download chunk error:', error);
            res.status(500).json({ message: 'Errore caricamento pezzo file' });
        }
    },
);

// --- Fine upload (admin): verifica pezzi e rende scaricabile ---
router.post('/admin/downloads/:id/complete', verifyToken, requirePermission('downloads.send'), express.json(), async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Consegna non valida' });
        const delivery = await Delivery.findById(req.params.id);
        if (!delivery) return res.status(404).json({ message: 'Consegna non trovata' });
        if (delivery.status === 'ready') return res.json({ delivery: publicDelivery(delivery) });

        const chunks = await DeliveryChunk.find({ deliveryId: delivery._id }).select('index data');
        const total = chunks.reduce((sum, c) => sum + (c.data ? c.data.length : 0), 0);
        if (chunks.length !== delivery.chunkCount || total !== delivery.size) {
            return res.status(400).json({
                message: `Caricamento incompleto: ${chunks.length}/${delivery.chunkCount} pezzi, ${total}/${delivery.size} byte. Riprova il caricamento.`,
            });
        }
        delivery.status = 'ready';
        delivery.updatedAt = new Date();
        await delivery.save();

        await notifyTicket(delivery, req.userId);
        res.json({ delivery: publicDelivery(delivery) });
    } catch (error) {
        console.error('Download complete error:', error);
        res.status(500).json({ message: 'Errore completamento caricamento' });
    }
});

// --- Crea consegna link/nota (admin, senza file) ---
router.post('/admin/users/:userId/downloads', verifyToken, requirePermission('downloads.send'), express.json(), async (req, res) => {
    try {
        const { userId } = req.params;
        if (!isValidId(userId)) return res.status(400).json({ message: 'Utente non valido' });
        const targetUser = await User.findById(userId).select('_id');
        if (!targetUser) return res.status(404).json({ message: 'Utente non trovato' });
        const type = req.body?.type;
        if (type !== 'link' && type !== 'note') return res.status(400).json({ message: 'Tipo consegna non valido (link o note)' });
        const title = String(req.body?.title || '').trim().slice(0, 200);
        if (!title) return res.status(400).json({ message: 'Inserisci un titolo per la consegna' });
        const notes = String(req.body?.notes || '').trim().slice(0, 2000);
        let url = '';
        let content = '';
        if (type === 'link') {
            url = cleanHttpUrl(req.body?.url);
            if (!url) return res.status(400).json({ message: 'Link non valido: deve iniziare con http:// o https://' });
        } else {
            content = String(req.body?.content || '').slice(0, 10000);
            if (!content.trim()) return res.status(400).json({ message: 'Scrivi la nota/accessi da consegnare' });
        }
        const links = await resolveLinks(userId, req.body);
        if (links.error) return res.status(400).json({ message: links.error });
        const delivery = await Delivery.create({
            userId, uploadedBy: req.userId, type, title, notes, url, content,
            orderId: links.orderId, orderNumber: links.orderNumber, ticketId: links.ticketId,
            status: 'ready',
        });
        await notifyTicket(delivery, req.userId);
        res.json({ delivery: publicDelivery(delivery) });
    } catch (error) {
        console.error('Download create link/note error:', error);
        res.status(500).json({ message: 'Errore creazione consegna' });
    }
});

// --- Modifica consegna (admin) ---
router.patch('/admin/downloads/:id', verifyToken, requirePermission('downloads.send'), express.json(), async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Consegna non valida' });
        const delivery = await Delivery.findById(req.params.id);
        if (!delivery) return res.status(404).json({ message: 'Consegna non trovata' });
        if (req.body?.title !== undefined) {
            const title = String(req.body.title).trim().slice(0, 200);
            if (!title) return res.status(400).json({ message: 'Titolo mancante' });
            delivery.title = title;
        }
        if (req.body?.notes !== undefined) delivery.notes = String(req.body.notes).slice(0, 2000);
        if ((delivery.type || 'file') === 'link' && req.body?.url !== undefined) {
            const url = cleanHttpUrl(req.body.url);
            if (!url) return res.status(400).json({ message: 'Link non valido' });
            delivery.url = url;
        }
        if ((delivery.type || 'file') === 'note' && req.body?.content !== undefined) {
            const content = String(req.body.content).slice(0, 10000);
            if (!content.trim()) return res.status(400).json({ message: 'Nota vuota' });
            delivery.content = content;
        }
        if (req.body?.orderId !== undefined || req.body?.ticketId !== undefined) {
            const links = await resolveLinks(delivery.userId, {
                orderId: req.body.orderId === undefined ? delivery.orderId : req.body.orderId,
                ticketId: req.body.ticketId === undefined ? delivery.ticketId : req.body.ticketId,
            });
            if (links.error) return res.status(400).json({ message: links.error });
            delivery.orderId = links.orderId;
            delivery.orderNumber = links.orderNumber;
            delivery.ticketId = links.ticketId;
        }
        delivery.updatedAt = new Date();
        await delivery.save();
        res.json({ delivery: publicDelivery(delivery) });
    } catch (error) {
        console.error('Download patch error:', error);
        res.status(500).json({ message: 'Errore modifica consegna' });
    }
});

// --- Contesto ordine per admin: ticket + consegne sincronizzati ---
router.get('/admin/orders/:orderId/context', verifyToken, requirePermission('downloads.view', 'orders.view'), async (req, res) => {
    try {
        if (!isValidId(req.params.orderId)) return res.status(400).json({ message: 'Ordine non valido' });
        const order = await Order.findById(req.params.orderId).select('userId orderNumber items status');
        if (!order) return res.status(404).json({ message: 'Ordine non trovato' });
        const userId = order.userId || null;
        const [linkedTickets, userTickets, deliveries] = await Promise.all([
            Ticket.find({ orderId: order._id }).populate('userId', 'name surname email').sort({ createdAt: -1 }),
            userId ? Ticket.find({ userId }).populate('userId', 'name surname email').sort({ createdAt: -1 }) : [],
            userId ? Delivery.find({ userId }).sort({ createdAt: -1 }) : Delivery.find({ orderId: order._id }).sort({ createdAt: -1 }),
        ]);
        res.json({
            order: { _id: order._id, orderNumber: order.orderNumber, userId, status: order.status, items: order.items },
            linkedTickets,
            userTickets,
            deliveries: deliveries.map(publicDelivery),
        });
    } catch (error) {
        console.error('Order context error:', error);
        res.status(500).json({ message: 'Errore caricamento ticket/consegne ordine' });
    }
});

// --- Stato consegna ordine (admin): In attesa / Ordine completato ---
// Separato dallo stato pagamento Stripe: non tocca status/webhook.
router.patch('/admin/orders/:orderId/delivery-status', verifyToken, requirePermission('downloads.send', 'orders.manage'), express.json(), async (req, res) => {
    try {
        if (!isValidId(req.params.orderId)) return res.status(400).json({ message: 'Ordine non valido' });
        const deliveryStatus = req.body?.deliveryStatus;
        if (deliveryStatus !== 'pending' && deliveryStatus !== 'completed') {
            return res.status(400).json({ message: 'Stato consegna non valido' });
        }
        const order = await Order.findById(req.params.orderId);
        if (!order) return res.status(404).json({ message: 'Ordine non trovato' });
        order.deliveryStatus = deliveryStatus;
        order.deliveryCompletedAt = deliveryStatus === 'completed' ? new Date() : null;
        await order.save();
        // Avvisa nei ticket collegati: la chat resta il riferimento.
        try {
            const tickets = await Ticket.find({ orderId: order._id });
            for (const ticket of tickets) {
                ticket.messages.push({
                    role: 'bot',
                    content: deliveryStatus === 'completed'
                        ? `Ordine completato: abbiamo inviato tutto nella tua Area Download (Dashboard -> Download). Se ti serve altro, scrivici pure qui in chat.`
                        : `Stato consegna aggiornato: In attesa. Ti avvisiamo qui appena inviamo tutto nella tua Area Download.`,
                    date: new Date(),
                });
                if (ticket.status !== 'closed') ticket.status = 'answered';
                // eslint-disable-next-line no-await-in-loop
                await ticket.save();
            }
        } catch (e) { console.error('Delivery status ticket notice error:', e.message); }
        res.json({ order: { _id: order._id, orderNumber: order.orderNumber, deliveryStatus: order.deliveryStatus, deliveryCompletedAt: order.deliveryCompletedAt } });
    } catch (error) {
        console.error('Delivery status error:', error);
        res.status(500).json({ message: 'Errore aggiornamento stato consegna' });
    }
});

// --- Elimina consegna (admin): metadati + pezzi ---
router.delete('/admin/downloads/:id', verifyToken, requirePermission('downloads.send'), async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Consegna non valida' });
        const delivery = await Delivery.findById(req.params.id);
        if (!delivery) return res.status(404).json({ message: 'Consegna non trovata' });
        await DeliveryChunk.deleteMany({ deliveryId: delivery._id });
        await Delivery.deleteOne({ _id: delivery._id });
        res.json({ ok: true });
    } catch (error) {
        console.error('Download delete error:', error);
        res.status(500).json({ message: 'Errore eliminazione consegna' });
    }
});

// --- Scarica il file: solo proprietario o admin ---
router.get('/downloads/:id/file', verifyToken, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Download non valido' });
        const delivery = await Delivery.findById(req.params.id);
        if (!delivery || delivery.status !== 'ready' || (delivery.type && delivery.type !== 'file')) {
            return res.status(404).json({ message: 'File non trovato' });
        }
        const isDeliveryOwner = String(delivery.userId) === String(req.userId);
        if (!isDeliveryOwner) {
            const access = await getAccess(req.userId);
            if (!access || !access.has('downloads.view')) return res.status(403).json({ message: 'Accesso negato' });
        }

        const safeName = delivery.fileName.replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', delivery.mimeType || 'application/octet-stream');
        res.setHeader('Content-Length', delivery.size);
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(delivery.fileName)}`,
        );
        res.setHeader('Cache-Control', 'private, no-store');

        // Streaming pezzo per pezzo: niente file intero in memoria.
        for (let index = 0; index < delivery.chunkCount; index += 1) {
            // eslint-disable-next-line no-await-in-loop
            const chunk = await DeliveryChunk.findOne({ deliveryId: delivery._id, index }).select('data');
            if (!chunk) {
                if (!res.headersSent) return res.status(500).json({ message: 'File incompleto sul server' });
                return res.end();
            }
            res.write(chunk.data);
        }
        res.end();

        Delivery.updateOne(
            { _id: delivery._id },
            { $inc: { downloadCount: 1 }, $set: { lastDownloadedAt: new Date() } },
        ).catch(() => {});
    } catch (error) {
        console.error('Download file error:', error);
        if (!res.headersSent) res.status(500).json({ message: 'Errore download file' });
    }
});

module.exports = router;
module.exports.MAX_FILE_SIZE = MAX_FILE_SIZE;
module.exports.CHUNK_SIZE = CHUNK_SIZE;
