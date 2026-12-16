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
const { verifyToken, isAdmin } = require('./authMiddleware');

const router = express.Router();

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB per file
const CHUNK_SIZE = 3 * 1024 * 1024; // 3 MB binari per richiesta (< 4.5MB Vercel)

const isValidId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));

// Metadati sicuri da mandare al client (mai i chunk).
const publicDelivery = (d) => ({
    _id: d._id,
    userId: d.userId,
    title: d.title,
    notes: d.notes || '',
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

// --- Elenco download del cliente loggato ---
router.get('/downloads', verifyToken, async (req, res) => {
    try {
        const deliveries = await Delivery.find({ userId: req.userId, status: 'ready' })
            .sort({ createdAt: -1 });
        res.json(deliveries.map(publicDelivery));
    } catch (error) {
        console.error('Downloads list error:', error);
        res.status(500).json({ message: 'Errore caricamento download' });
    }
});

// --- Elenco consegne di un utente (admin, per il pannello Utenti) ---
router.get('/admin/users/:userId/downloads', verifyToken, isAdmin, async (req, res) => {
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
router.post('/admin/users/:userId/downloads/init', verifyToken, isAdmin, express.json(), async (req, res) => {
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

        // Collegamenti opzionali: devono appartenere a quel cliente.
        let orderId = null;
        let orderNumber = null;
        if (req.body?.orderId) {
            if (!isValidId(req.body.orderId)) return res.status(400).json({ message: 'Ordine non valido' });
            const order = await Order.findById(req.body.orderId).select('userId orderNumber');
            if (!order || String(order.userId) !== String(userId)) {
                return res.status(400).json({ message: 'Ordine non trovato per questo utente' });
            }
            orderId = order._id;
            orderNumber = order.orderNumber || null;
        }
        let ticketId = null;
        if (req.body?.ticketId) {
            if (!isValidId(req.body.ticketId)) return res.status(400).json({ message: 'Ticket non valido' });
            const ticket = await Ticket.findById(req.body.ticketId).select('userId');
            if (!ticket || String(ticket.userId) !== String(userId)) {
                return res.status(400).json({ message: 'Ticket non trovato per questo utente' });
            }
            ticketId = ticket._id;
        }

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
    isAdmin,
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
router.post('/admin/downloads/:id/complete', verifyToken, isAdmin, express.json(), async (req, res) => {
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

        // Avvisa nel ticket collegato, se c'e': il cliente vede che il
        // file e' pronto e dove scaricarlo.
        if (delivery.ticketId) {
            try {
                const ticket = await Ticket.findById(delivery.ticketId);
                if (ticket) {
                    ticket.messages.push({
                        senderId: req.userId,
                        role: 'admin',
                        content: `Il tuo file "${delivery.title}" (${delivery.fileName}) e' pronto: lo trovi in Dashboard -> Download, da dove puoi scaricarlo.`,
                        date: new Date(),
                    });
                    if (ticket.status !== 'closed') ticket.status = 'answered';
                    await ticket.save();
                }
            } catch (e) {
                console.error('Delivery ticket notice error:', e.message);
            }
        }
        res.json({ delivery: publicDelivery(delivery) });
    } catch (error) {
        console.error('Download complete error:', error);
        res.status(500).json({ message: 'Errore completamento caricamento' });
    }
});

// --- Elimina consegna (admin): metadati + pezzi ---
router.delete('/admin/downloads/:id', verifyToken, isAdmin, async (req, res) => {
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
        if (!delivery || delivery.status !== 'ready') {
            return res.status(404).json({ message: 'File non trovato' });
        }
        const isOwner = String(delivery.userId) === String(req.userId);
        if (!isOwner) {
            const me = await User.findById(req.userId).select('isAdmin');
            if (!me || !me.isAdmin) return res.status(403).json({ message: 'Accesso negato' });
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
