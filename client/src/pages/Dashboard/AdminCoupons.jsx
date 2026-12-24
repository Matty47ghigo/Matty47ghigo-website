import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { 
    Tag, 
    Plus, 
    Trash2, 
    Copy, 
    Check, 
    X, 
    RefreshCw,
    DollarSign,
    Percent,
    Calendar,
    AlertCircle
} from 'lucide-react';

const AdminCoupons = () => {
    const [coupons, setCoupons] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [formData, setFormData] = useState({
        code: '',
        type: 'percentage',
        value: 10,
        duration: 'once',
        maxRedemptions: 100,
        currency: 'eur',
        minAmount: 0,
        validUntil: '',
        excludesConsultations: false
    });
    const [validityEdits, setValidityEdits] = useState({});
    const [busyId, setBusyId] = useState(null);
    const [confirmDeactivateId, setConfirmDeactivateId] = useState(null);
    const [message, setMessage] = useState({ type: '', text: '' });
    const [copiedId, setCopiedId] = useState(null);
    const [deletingId, setDeletingId] = useState(null);

    useEffect(() => {
        fetchCoupons();
    }, []);

    const fetchCoupons = async () => {
        try {
            const response = await fetch('/api/shop/admin/coupons', {
                credentials: 'include',
                headers: {
                    'x-user-id': JSON.parse(localStorage.getItem('user') || '{}')._id || ''
                }
            });
            const data = await response.json();
            if (data.coupons) {
                setCoupons(data.coupons);
            }
        } catch (error) {
            console.error('Error fetching coupons:', error);
            setMessage({ type: 'error', text: 'Errore nel caricamento dei coupon' });
        } finally {
            setLoading(false);
        }
    };

    const handleSyncPerUser = async () => {
        setLoading(true);
        try {
            const response = await fetch('/api/shop/admin/coupons/sync-per-user', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' } });
            const data = await response.json();
            setMessage({ type: data.success ? 'success' : 'error', text: data.message || data.error || 'Sincronizzazione completata' });
            if (data.success) fetchCoupons();
        } catch (error) {
            setMessage({ type: 'error', text: 'Errore sincronizzazione Stripe' });
        } finally { setLoading(false); }
    };

    const handleCreateCoupon = async (e) => {
        e.preventDefault();
        setLoading(true);
        setMessage({ type: '', text: '' });

        try {
            const response = await fetch('/api/shop/admin/coupons/create', {
                method: 'POST',
                credentials: 'include',
                headers: {
                    'Content-Type': 'application/json',
                    'x-user-id': JSON.parse(localStorage.getItem('user') || '{}')._id || ''
                },
                body: JSON.stringify(formData)
            });

            const data = await response.json();

            if (data.success) {
                setMessage({ type: 'success', text: 'Coupon creato con successo su Stripe!' });
                setFormData({
                    code: '',
                    type: 'percentage',
                    value: 10,
                    duration: 'once',
                    maxRedemptions: 100,
                    currency: 'eur',
                    minAmount: 0,
                    validUntil: '',
                    excludesConsultations: false
                });
                setShowForm(false);
                fetchCoupons();
            } else {
                setMessage({ type: 'error', text: data.error || 'Errore nella creazione del coupon' });
            }
        } catch (error) {
            console.error('Error creating coupon:', error);
            setMessage({ type: 'error', text: 'Errore nella creazione del coupon' });
        } finally {
            setLoading(false);
        }
    };

    const handleDeleteCoupon = async (couponId) => {
        if (!window.confirm('Sei sicuro di voler eliminare questo coupon?')) return;
        
        setDeletingId(couponId);
        try {
            const response = await fetch(`/api/shop/admin/coupons/${couponId}`, {
                method: 'DELETE',
                credentials: 'include',
                headers: {
                    'x-user-id': JSON.parse(localStorage.getItem('user') || '{}')._id || ''
                }
            });

            const data = await response.json();

            if (data.success) {
                setMessage({ type: 'success', text: 'Coupon eliminato con successo' });
                fetchCoupons();
            } else {
                setMessage({ type: 'error', text: data.error || 'Errore nell\'eliminazione del coupon' });
            }
        } catch (error) {
            console.error('Error deleting coupon:', error);
            setMessage({ type: 'error', text: 'Errore nell\'eliminazione del coupon' });
        } finally {
            setDeletingId(null);
        }
    };

    const handleSaveValidity = async (coupon) => {
        const validUntil = validityEdits[coupon.id] ?? coupon.validity?.validUntil ?? '';
        setBusyId(coupon.id);
        try {
            const response = await fetch(`/api/shop/admin/coupons/${coupon.id}/validity`, {
                method: 'POST', credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ validUntil: validUntil || null })
            });
            const data = await response.json();
            setMessage({ type: data.success ? 'success' : 'error', text: data.message || data.error || 'Validità aggiornata su Stripe' });
            if (data.success) fetchCoupons();
        } catch (error) {
            setMessage({ type: 'error', text: 'Errore aggiornamento validità su Stripe' });
        } finally { setBusyId(null); }
    };

    const handleDeactivate = async (couponId) => {
        setBusyId(couponId);
        try {
            const response = await fetch(`/api/shop/admin/coupons/${couponId}/deactivate`, {
                method: 'POST', credentials: 'include',
                headers: { 'Content-Type': 'application/json' }
            });
            const data = await response.json();
            setMessage({ type: data.success ? 'success' : 'error', text: data.message || data.error || 'Codice disattivato su Stripe' });
            setConfirmDeactivateId(null);
            if (data.success) fetchCoupons();
        } catch (error) {
            setMessage({ type: 'error', text: 'Errore disattivazione su Stripe' });
        } finally { setBusyId(null); }
    };

    const copyToClipboard = (text, id) => {
        navigator.clipboard.writeText(text);
        setCopiedId(id);
        setTimeout(() => setCopiedId(null), 2000);
    };

    const generateRandomCode = () => {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        let result = '';
        for (let i = 0; i < 8; i++) {
            result += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        setFormData({ ...formData, code: result });
    };

    return (
        <div className="admin-coupons" style={{ padding: '2rem' }}>
            {/* Header */}
            <div className="admin-coupons-header" style={{ 
                display: 'flex', 
                justifyContent: 'space-between', 
                alignItems: 'center',
                marginBottom: '2rem'
            }}>
                <div>
                    <h1 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.5rem' }}>
                        Gestione Coupon Stripe
                    </h1>
                    <p style={{ color: 'var(--text-muted)' }}>
                        Ogni codice vale una sola volta per utente registrato: chi lo ha usato non puo riutilizzarlo, gli altri possono usarlo una volta a testa. Stripe non supporta il limite per-cliente (max_redemptions e globale), quindi la regola e applicata dal sito e sincronizzata su Stripe via metadata.
                    </p>
                </div>
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                <button onClick={handleSyncPerUser} style={{ padding: '0.75rem 1.25rem', borderRadius: '100px', background: 'rgba(255,255,255,0.06)', color: 'white', border: '1px solid var(--border-subtle)', fontWeight: 700, cursor: 'pointer' }}>
                    Sincronizza regola per-utente con Stripe
                </button>
                <button
                    onClick={() => setShowForm(true)}
                    className="btn-primary"
                    style={{ 
                        display: 'flex', 
                        alignItems: 'center', 
                        gap: '0.5rem',
                        padding: '0.75rem 1.5rem',
                        background: 'var(--accent)',
                        color: 'white',
                        fontWeight: 700,
                        boxShadow: '0 0 20px rgba(0, 229, 255, 0.3)',
                        border: 'none',
                        borderRadius: '100px'
                    }}
                >
                    <Plus size={18} />
                    Nuovo Coupon
                </button>
                </div>
            </div>

            {/* Message */}
            {message.text && (
                <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    style={{
                        padding: '1rem',
                        marginBottom: '1.5rem',
                        borderRadius: '1rem',
                        background: message.type === 'error' 
                            ? 'rgba(239, 68, 68, 0.1)' 
                            : 'rgba(34, 197, 94, 0.1)',
                        border: `1px solid ${message.type === 'error' ? '#ef4444' : '#22c55e'}`,
                        color: message.type === 'error' ? '#ef4444' : '#22c55e',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem'
                    }}
                >
                    {message.type === 'error' ? <AlertCircle size={20} /> : <Check size={20} />}
                    {message.text}
                </motion.div>
            )}

            {/* Create Coupon Form */}
            {showForm && (
                <motion.div
                    initial={{ opacity: 0, y: -20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="coupon-form"
                    style={{
                        background: 'rgba(255,255,255,0.02)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: '1.5rem',
                        padding: '2rem',
                        marginBottom: '2rem'
                    }}
                >
                    <div style={{ 
                        display: 'flex', 
                        justifyContent: 'space-between', 
                        alignItems: 'center',
                        marginBottom: '1.5rem'
                    }}>
                        <h2 style={{ fontSize: '1.25rem', fontWeight: 600 }}>
                            Crea Nuovo Coupon
                        </h2>
                        <button
                            onClick={() => setShowForm(false)}
                            aria-label="Chiudi modulo"
                            className="coupon-icon-btn"
                            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
                        >
                            <X size={20} />
                        </button>
                    </div>

                    <form onSubmit={handleCreateCoupon} style={{ display: 'grid', gap: '1.5rem' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '1rem' }}>
                            {/* Code */}
                            <div>
                                <label style={{ 
                                    display: 'block', 
                                    marginBottom: '0.5rem',
                                    fontSize: '0.85rem',
                                    color: 'var(--text-muted)'
                                }}>
                                    Codice Coupon *
                                </label>
                                <div style={{ display: 'flex', gap: '0.5rem' }}>
                                    <input
                                        type="text"
                                        value={formData.code}
                                        onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                                        placeholder="es: SCONTO10"
                                        required
                                        style={{
                                            flex: 1,
                                            padding: '0.75rem 1rem',
                                            background: 'rgba(255,255,255,0.05)',
                                            border: '1px solid var(--border-subtle)',
                                            borderRadius: '0.75rem',
                                            color: 'white',
                                            fontSize: '0.9rem',
                                            outline: 'none'
                                        }}
                                    />
                                    <button
                                        type="button"
                                        onClick={generateRandomCode}
                                        style={{
                                            padding: '0.75rem',
                                            background: 'rgba(255,255,255,0.05)',
                                            border: '1px solid var(--border-subtle)',
                                            borderRadius: '0.75rem',
                                            color: 'var(--text-muted)',
                                            cursor: 'pointer'
                                        }}
                                    >
                                        <RefreshCw size={18} />
                                    </button>
                                </div>
                            </div>

                            {/* Type */}
                            <div>
                                <label style={{ 
                                    display: 'block', 
                                    marginBottom: '0.5rem',
                                    fontSize: '0.85rem',
                                    color: 'var(--text-muted)'
                                }}>
                                    Tipo Sconto *
                                </label>
                                <div style={{ display: 'flex', gap: '0.5rem' }}>
                                    <button
                                        type="button"
                                        onClick={() => setFormData({ ...formData, type: 'percentage' })}
                                        style={{
                                            flex: 1,
                                            padding: '0.75rem',
                                            background: formData.type === 'percentage' 
                                                ? 'rgba(0, 229, 255, 0.1)' 
                                                : 'rgba(255,255,255,0.05)',
                                            border: formData.type === 'percentage' 
                                                ? '1px solid var(--accent)' 
                                                : '1px solid var(--border-subtle)',
                                            borderRadius: '0.75rem',
                                            color: 'white',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: '0.5rem'
                                        }}
                                    >
                                        <Percent size={18} />
                                        Percentuale
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setFormData({ ...formData, type: 'fixed' })}
                                        style={{
                                            flex: 1,
                                            padding: '0.75rem',
                                            background: formData.type === 'fixed' 
                                                ? 'rgba(0, 229, 255, 0.1)' 
                                                : 'rgba(255,255,255,0.05)',
                                            border: formData.type === 'fixed' 
                                                ? '1px solid var(--accent)' 
                                                : '1px solid var(--border-subtle)',
                                            borderRadius: '0.75rem',
                                            color: 'white',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: '0.5rem'
                                        }}
                                    >
                                        <DollarSign size={18} />
                                        Fisso (€)
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '1rem' }}>
                            {/* Value */}
                            <div>
                                <label style={{ 
                                    display: 'block', 
                                    marginBottom: '0.5rem',
                                    fontSize: '0.85rem',
                                    color: 'var(--text-muted)'
                                }}>
                                    {formData.type === 'percentage' ? 'Percentuale (%) *' : 'Valore (€) *'}
                                </label>
                                <input
                                    type="number"
                                    value={formData.value}
                                    onChange={(e) => setFormData({ ...formData, value: parseFloat(e.target.value) || 0 })}
                                    min={formData.type === 'percentage' ? 1 : 1}
                                    max={formData.type === 'percentage' ? 100 : undefined}
                                    required
                                    style={{
                                        width: '100%',
                                        padding: '0.75rem 1rem',
                                        background: 'rgba(255,255,255,0.05)',
                                        border: '1px solid var(--border-subtle)',
                                        borderRadius: '0.75rem',
                                        color: 'white',
                                        fontSize: '0.9rem',
                                        outline: 'none'
                                    }}
                                />
                            </div>

                            {/* Duration */}
                            <div>
                                <label style={{ 
                                    display: 'block', 
                                    marginBottom: '0.5rem',
                                    fontSize: '0.85rem',
                                    color: 'var(--text-muted)'
                                }}>
                                    Durata *
                                </label>
                                <select
                                    value={formData.duration}
                                    onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '0.75rem 1rem',
                                        background: 'rgba(255,255,255,0.05)',
                                        border: '1px solid var(--border-subtle)',
                                        borderRadius: '0.75rem',
                                        color: 'white',
                                        fontSize: '0.9rem',
                                        outline: 'none',
                                        cursor: 'pointer'
                                    }}
                                >
                                    <option value="once">Una tantum</option>
                                    <option value="repeating">Ripetente (mesi)</option>
                                    <option value="forever">Per sempre</option>
                                </select>
                            </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: '1rem' }}>
                            <div>
                                <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                                    Utilizzi
                                </label>
                                <div style={{ padding: '0.75rem 1rem', background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.35)', borderRadius: '0.75rem', color: '#22c55e', fontSize: '0.9rem', fontWeight: 700 }}>
                                    1 volta per utente registrato
                                </div>
                            </div>

                            {/* Min Amount */}
                            <div>
                                <label style={{ 
                                    display: 'block', 
                                    marginBottom: '0.5rem',
                                    fontSize: '0.85rem',
                                    color: 'var(--text-muted)'
                                }}>
                                    Min. Ordine (€)
                                </label>
                                <input
                                    type="number"
                                    value={formData.minAmount}
                                    onChange={(e) => setFormData({ ...formData, minAmount: parseFloat(e.target.value) || 0 })}
                                    min={0}
                                    style={{
                                        width: '100%',
                                        padding: '0.75rem 1rem',
                                        background: 'rgba(255,255,255,0.05)',
                                        border: '1px solid var(--border-subtle)',
                                        borderRadius: '0.75rem',
                                        color: 'white',
                                        fontSize: '0.9rem',
                                        outline: 'none'
                                    }}
                                />
                            </div>

                            {/* Currency */}
                            <div>
                                <label style={{ 
                                    display: 'block', 
                                    marginBottom: '0.5rem',
                                    fontSize: '0.85rem',
                                    color: 'var(--text-muted)'
                                }}>
                                    Valuta
                                </label>
                                <select
                                    value={formData.currency}
                                    onChange={(e) => setFormData({ ...formData, currency: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '0.75rem 1rem',
                                        background: 'rgba(255,255,255,0.05)',
                                        border: '1px solid var(--border-subtle)',
                                        borderRadius: '0.75rem',
                                        color: 'white',
                                        fontSize: '0.9rem',
                                        outline: 'none',
                                        cursor: 'pointer'
                                    }}
                                >
                                    <option value="eur">EUR (€)</option>
                                    <option value="usd">USD ($)</option>
                                    <option value="gbp">GBP (£)</option>
                                </select>
                            </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '1rem' }}>
                            <div>
                                <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                                    Valido fino al (vuoto = senza scadenza)
                                </label>
                                <input
                                    type="date"
                                    value={formData.validUntil}
                                    onChange={(e) => setFormData({ ...formData, validUntil: e.target.value })}
                                    style={{ width: '100%', padding: '0.75rem 1rem', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border-subtle)', borderRadius: '0.75rem', color: 'white', fontSize: '0.9rem', outline: 'none', colorScheme: 'dark' }}
                                />
                                <p style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginTop: '0.35rem' }}>
                                    Scadenza salvata su Stripe (coupon + promotion code), fine giornata Europe/Rome.
                                </p>
                            </div>
                            <label style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', padding: '0.75rem 1rem', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border-subtle)', borderRadius: '0.75rem', cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    checked={formData.excludesConsultations}
                                    onChange={(e) => setFormData({ ...formData, excludesConsultations: e.target.checked })}
                                    style={{ width: '18px', height: '18px', marginTop: '2px' }}
                                />
                                <span style={{ fontSize: '0.9rem' }}>
                                    <strong>Solo sito, non valido per le consulenze</strong>
                                    <br /><span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Come SCONTO30: il checkout rifiuta il codice con consulenze nel carrello.</span>
                                </span>
                            </label>
                        </div>

                        <button
                            type="submit"
                            disabled={loading}
                            style={{
                                padding: '1rem 2rem',
                                background: 'var(--accent)',
                                border: 'none',
                                borderRadius: '100px',
                                color: 'white',
                                fontSize: '1.1rem',
                                fontWeight: 800,
                                cursor: loading ? 'default' : 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.5rem',
                                marginTop: '1rem',
                                width: '100%',
                                boxShadow: '0 10px 30px rgba(0, 229, 255, 0.4)',
                                transition: 'all 0.2s'
                            }}
                            onMouseEnter={(e) => {
                                if (!loading) e.currentTarget.style.transform = 'translateY(-2px)';
                            }}
                            onMouseLeave={(e) => {
                                if (!loading) e.currentTarget.style.transform = 'translateY(0)';
                            }}
                        >
                            {loading ? (
                                <>
                                    <motion.div
                                        animate={{ rotate: 360 }}
                                        transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                                    >
                                        <RefreshCw size={20} />
                                    </motion.div>
                                    Creazione in corso...
                                </>
                            ) : (
                                <>
                                    <Tag size={22} />
                                    CREA COUPON SU STRIPE
                                </>
                            )}
                        </button>
                    </form>
                </motion.div>
            )}

            {/* Coupons List */}
            {loading && !coupons.length ? (
                <div style={{ textAlign: 'center', padding: '3rem' }}>
                    <motion.div
                        animate={{ rotate: 360 }}
                        transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                        style={{ display: 'inline-block', color: 'var(--text-muted)' }}
                    >
                        <RefreshCw size={32} />
                    </motion.div>
                    <p style={{ marginTop: '1rem', color: 'var(--text-muted)' }}>Caricamento coupon...</p>
                </div>
            ) : coupons.length === 0 ? (
                <div style={{
                    textAlign: 'center',
                    padding: '4rem',
                    background: 'rgba(255,255,255,0.02)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '1.5rem'
                }}>
                    <Tag size={48} style={{ color: 'var(--text-dim)', marginBottom: '1rem' }} />
                    <h3 style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: '0.5rem' }}>
                        Nessun coupon trovato
                    </h3>
                    <p style={{ color: 'var(--text-muted)', marginBottom: '1.5rem' }}>
                        Crea il tuo primo coupon per iniziare a offrire sconti ai clienti
                    </p>
                    <button
                        onClick={() => setShowForm(true)}
                        style={{ 
                            padding: '1rem 2rem', 
                            background: 'var(--accent)', 
                            color: 'white', 
                            fontWeight: 800, 
                            border: 'none', 
                            borderRadius: '100px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            fontSize: '1rem',
                            boxShadow: '0 10px 30px rgba(0, 229, 255, 0.2)'
                        }}
                    >
                        <Plus size={20} />
                        Crea il primo Coupon
                    </button>
                </div>
            ) : (
                <div style={{ display: 'grid', gap: '1rem' }}>
                    {coupons.map((coupon, index) => (
                        <motion.div
                            key={coupon.id}
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: index * 0.05 }}
                            className="coupon-card"
                            style={{
                                background: 'rgba(255,255,255,0.02)',
                                border: '1px solid var(--border-subtle)',
                                borderRadius: '1rem',
                                padding: '1.5rem',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center'
                            }}
                        >
                            <div className="coupon-card-info" style={{ display: 'flex', alignItems: 'center', gap: '1.5rem', minWidth: 0, flex: 1 }}>
                                <div className="coupon-card-icon" style={{
                                    width: '60px',
                                    height: '60px',
                                    background: 'linear-gradient(135deg, var(--accent) 0%, rgba(0,229,255,0.7) 100%)',
                                    borderRadius: '1rem',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center'
                                }}>
                                    <Tag size={28} color="white" />
                                </div>
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.25rem' }}>
                                        <h3 className="coupon-card-id" style={{ fontSize: '1.1rem', fontWeight: 700, fontFamily: 'monospace' }}>
                                            {coupon.id}
                                        </h3>
                                        <button
                                            onClick={() => copyToClipboard(coupon.id, coupon.id)}
                                            aria-label="Copia codice coupon"
                                            className="coupon-icon-btn"
                                            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', flexShrink: 0 }}
                                        >
                                            {copiedId === coupon.id ? <Check size={16} style={{ color: '#22c55e' }} /> : <Copy size={16} />}
                                        </button>
                                    </div>
                                    <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
                                        {coupon.percent_off ? `${coupon.percent_off}%` : `${coupon.amount_off / 100} ${coupon.currency.toUpperCase()}`} di sconto
                                        {' • 1 volta per utente registrato'}
                                        {coupon.name && ` • ${coupon.name}`}
                                    </p>
                                    {/* A cosa si applica e se vale per le consulenze (dati live da Stripe, arricchiti dal server) */}
                                    {coupon.display && (
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', marginBottom: '0.5rem' }}>
                                            <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                                                Si applica a: {coupon.display.appliesTo}
                                            </span>
                                            <span style={{
                                                fontSize: '0.75rem',
                                                fontWeight: 700,
                                                padding: '0.25rem 0.6rem',
                                                borderRadius: '50px',
                                                background: coupon.display.validForConsultations ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                                                color: coupon.display.validForConsultations ? '#22c55e' : '#ef4444',
                                                border: `1px solid ${coupon.display.validForConsultations ? '#22c55e' : '#ef4444'}`
                                            }}>
                                                {coupon.display.validForConsultations ? '✓ Vale per le consulenze' : '✗ Non valido per le consulenze'}
                                            </span>
                                        </div>
                                    )}
                                    <div className="coupon-card-meta" style={{ display: 'flex', gap: '1rem', fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                            <Calendar size={12} />
                                            Creato: {new Date(coupon.created * 1000).toLocaleDateString('it')}
                                        </span>
                                        {coupon.times_redeemed !== undefined && (
                                            <span>
                                                Usato da {coupon.perUserUsage?.redeemed || 0} utenti{coupon.perUserUsage?.reserved ? ` • ${coupon.perUserUsage.reserved} checkout in corso` : ''} • Stripe times_redeemed: {coupon.times_redeemed}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                {coupon.metadata?.holiday_id && (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', margin: '0.5rem 0' }}>
                                        <span style={{ fontSize: '0.75rem', fontWeight: 800, padding: '0.25rem 0.6rem', borderRadius: '50px', background: 'rgba(34,197,94,0.15)', color: '#22c55e', border: '1px solid #22c55e' }}>
                                            🎉 Festività: {coupon.metadata.holiday_name || coupon.metadata.holiday_id} — sincronizzato con Stripe
                                        </span>
                                        <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                                            Gestiscilo da Dashboard → Festività: attivo solo mentre la festività è attiva, stesso codice ogni anno.
                                        </span>
                                    </div>
                                )}
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', margin: '0.5rem 0' }}>
                                    <span style={{
                                        fontSize: '0.75rem', fontWeight: 700, padding: '0.25rem 0.6rem', borderRadius: '50px',
                                        background: coupon.validity?.status === 'active' ? 'rgba(34,197,94,0.15)' : coupon.validity?.status === 'expired' ? 'rgba(239,68,68,0.15)' : 'rgba(245,158,11,0.15)',
                                        color: coupon.validity?.status === 'active' ? '#22c55e' : coupon.validity?.status === 'expired' ? '#ef4444' : '#f59e0b',
                                        border: `1px solid ${coupon.validity?.status === 'active' ? '#22c55e' : coupon.validity?.status === 'expired' ? '#ef4444' : '#f59e0b'}`
                                    }}>
                                        {coupon.validity?.status === 'active' ? '● Attivo su Stripe' : coupon.validity?.status === 'expired' ? '● Scaduto' : '● Disattivato'}
                                    </span>
                                    <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                                        {coupon.validity?.validUntil ? `Valido fino al ${new Date(coupon.validity.validUntil + 'T12:00:00').toLocaleDateString('it')}` : 'Senza scadenza'}
                                    </span>
                                </div>
                                {!coupon.metadata?.holiday_id && (<>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', marginBottom: '0.5rem' }}>
                                    <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Valido fino al</label>
                                    <input
                                        type="date"
                                        value={validityEdits[coupon.id] ?? coupon.validity?.validUntil ?? ''}
                                        onChange={(e) => setValidityEdits({ ...validityEdits, [coupon.id]: e.target.value })}
                                        style={{ padding: '0.45rem 0.6rem', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border-subtle)', borderRadius: '0.6rem', color: 'white', fontSize: '0.85rem', colorScheme: 'dark' }}
                                    />
                                    <button
                                        type="button"
                                        disabled={busyId === coupon.id}
                                        onClick={() => handleSaveValidity(coupon)}
                                        style={{ padding: '0.45rem 0.9rem', borderRadius: '50px', background: 'rgba(0,229,255,0.12)', border: '1px solid var(--accent)', color: 'white', fontWeight: 700, cursor: 'pointer', fontSize: '0.8rem' }}
                                    >
                                        {busyId === coupon.id ? 'Salvataggio…' : 'Salva validità su Stripe'}
                                    </button>
                                    {coupon.validity?.status === 'active' && (confirmDeactivateId === coupon.id ? (
                                        <>
                                            <span style={{ fontSize: '0.8rem', color: '#f59e0b' }}>Disattivare davvero?</span>
                                            <button type="button" disabled={busyId === coupon.id} onClick={() => handleDeactivate(coupon.id)} style={{ padding: '0.45rem 0.9rem', borderRadius: '50px', background: 'rgba(239,68,68,0.15)', border: '1px solid #ef4444', color: '#ef4444', fontWeight: 700, cursor: 'pointer', fontSize: '0.8rem' }}>Sì, disattiva</button>
                                            <button type="button" onClick={() => setConfirmDeactivateId(null)} style={{ padding: '0.45rem 0.9rem', borderRadius: '50px', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border-subtle)', color: 'white', cursor: 'pointer', fontSize: '0.8rem' }}>Annulla</button>
                                        </>
                                    ) : (
                                        <button type="button" onClick={() => setConfirmDeactivateId(coupon.id)} style={{ padding: '0.45rem 0.9rem', borderRadius: '50px', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontWeight: 700, cursor: 'pointer', fontSize: '0.8rem' }}>Disattiva</button>
                                    ))}
                                </div>
                                <p style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginBottom: '0.5rem' }}>
                                    Stripe non modifica la scadenza esistente: salvando, il codice viene ricreato su Stripe con la nuova data (stesso codice e sconto, uso per-utente intatto). Data vuota = senza scadenza.
                                </p>
                                </>)}
                                {coupon.perUserUsage?.users?.length > 0 && (
                                    <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                                        {coupon.perUserUsage.users.slice(0, 10).map((u, i) => (
                                            <div key={i}>{u.status === 'redeemed' ? '✅' : '⏳'} {u.name || ''} {u.email || ''}{u.orderNumber ? ` • ${u.orderNumber}` : ''}{u.redeemedAt ? ` • ${new Date(u.redeemedAt).toLocaleDateString('it')}` : ''}</div>
                                        ))}
                                    </div>
                                )}
                            </div>
                            {!coupon.metadata?.holiday_id && (<button
                                onClick={() => handleDeleteCoupon(coupon.id)}
                                disabled={deletingId === coupon.id}
                                aria-label="Elimina coupon"
                                className="coupon-card-actions"
                                style={{
                                    padding: '0.75rem',
                                    minWidth: '44px',
                                    minHeight: '44px',
                                    background: deletingId === coupon.id ? 'rgba(239, 68, 68, 0.1)' : 'rgba(255,255,255,0.05)',
                                    border: '1px solid var(--border-subtle)',
                                    borderRadius: '0.75rem',
                                    color: deletingId === coupon.id ? '#ef4444' : 'var(--text-muted)',
                                    cursor: deletingId === coupon.id ? 'default' : 'pointer',
                                    transition: 'all 0.2s'
                                }}
                            >
                                {deletingId === coupon.id ? (
                                    <motion.div
                                        animate={{ rotate: 360 }}
                                        transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                                    >
                                        <RefreshCw size={18} />
                                    </motion.div>
                                ) : (
                                    <Trash2 size={18} />
                                )}
                            </button>)}
                        </motion.div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default AdminCoupons;
