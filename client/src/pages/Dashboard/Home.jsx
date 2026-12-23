import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { ShoppingCart, LifeBuoy, CreditCard, ArrowRight, User, LogIn, LogOut, Ticket, UserPlus, ShieldCheck, Wrench, FileText, Briefcase, Settings } from 'lucide-react';
import api from '../../utils/api';
import { useNavigate } from 'react-router-dom';

const Home = () => {
    const navigate = useNavigate();
    const user = JSON.parse(localStorage.getItem('user') || '{}');
    const [stats, setStats] = useState({ visitors: 0, registeredUsers: 0, orders: 0 });
    const [userStats, setUserStats] = useState({ orders: 0, tickets: 0, payments: 0 });
    const [activity, setActivity] = useState([]);
    const [activityFilter, setActivityFilter] = useState('');
    const [activityLoading, setActivityLoading] = useState(true);

    useEffect(() => {
        api.get('/api/stats')
            .then(res => setStats(res.data))
            .catch(err => console.error(err));
            
        if (user._id) {
            api.get(`/api/users/${user._id}/stats`)
                .then(res => setUserStats(res.data))
                .catch(err => console.error(err));
        }
    }, [user._id]);

    useEffect(() => {
        setActivityLoading(true);
        api.get(`/api/activity/recent?limit=30${activityFilter ? `&category=${activityFilter}` : ''}`)
            .then(res => setActivity(res.data.items || []))
            .catch(() => setActivity([]))
            .finally(() => setActivityLoading(false));
    }, [activityFilter]);

    const activityMeta = {
        accessi: { icon: LogIn, color: '#4ade80', label: 'Accessi' },
        ticket: { icon: Ticket, color: '#fb923c', label: 'Ticket' },
        account: { icon: UserPlus, color: '#38bdf8', label: 'Account' },
        assistenza: { icon: ShieldCheck, color: '#c084fc', label: 'Assistenza' },
        shop: { icon: ShoppingCart, color: '#facc15', label: 'Shop' },
        preventivi: { icon: FileText, color: '#2dd4bf', label: 'Preventivi' },
        candidature: { icon: Briefcase, color: '#f472b6', label: 'Candidature' },
        sistema: { icon: Wrench, color: '#f87171', label: 'Sistema' },
    };
    const activityFilters = [
        { key: '', label: 'Tutti' },
        { key: 'accessi', label: 'Accessi' },
        { key: 'ticket', label: 'Ticket' },
        { key: 'account', label: 'Account' },
        { key: 'assistenza', label: 'Assistenza' },
        { key: 'shop', label: 'Shop' },
        { key: 'preventivi', label: 'Preventivi' },
        { key: 'candidature', label: 'Candidature' },
    ];
    const relativeTime = (iso) => {
        const diff = Date.now() - new Date(iso).getTime();
        const min = Math.floor(diff / 60000);
        if (min < 1) return 'adesso';
        if (min < 60) return `${min} min fa`;
        const hours = Math.floor(min / 60);
        if (hours < 24) return hours === 1 ? '1 ora fa' : `${hours} ore fa`;
        const days = Math.floor(hours / 24);
        return days === 1 ? 'ieri' : `${days} giorni fa`;
    };
    const formatWhen = (iso) => new Date(iso).toLocaleString('it-IT', {
        timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
    });

    const cards = user.isAdmin ? [
        { title: 'Visitatori Totali', value: stats.visitors, icon: User, color: 'white', link: '/dashboard/stats' }, // Linking to analytics
        { title: 'Utenti Registrati', value: stats.registeredUsers, icon: User, color: '#4ade80', link: '/dashboard/users' },
        { title: 'Ticket Aperti', value: stats.openTickets || 0, icon: LifeBuoy, color: '#fb923c', link: '/dashboard/support' },
    ] : [
        { title: 'I tuoi Ordini', value: userStats.orders, icon: ShoppingCart, color: 'white', link: '/dashboard/orders' },
        { title: 'Ticket Aperti', value: userStats.tickets, icon: LifeBuoy, color: '#fb923c', link: '/dashboard/support' },
        { title: 'Metodi Pagamento', value: userStats.payments, icon: CreditCard, color: '#c084fc', link: '/dashboard/payments' },
    ];

    return (
        <div style={{ maxWidth: '1152px' }}>
            <motion.div 
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mb-12"
            >
                <h2 className="text-4xl font-bold mb-2">Ciao {user.name},</h2>
                <p className="text-xl text-muted">Cosa vuoi fare oggi?</p>
            </motion.div>

            <div className="grid grid-cols-1 md-grid-cols-3 gap-6 mb-12">
                {cards.map((card, i) => (
                    <motion.div 
                        key={i}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: i * 0.1 }}
                        className="card"
                        style={{ cursor: 'pointer', transition: 'var(--transition-smooth)' }}
                        onClick={() => navigate(card.link)}
                    >
                        <card.icon style={{ color: card.color, marginBottom: '1.5rem', opacity: 0.8 }} size={32} />
                        <p className="text-muted font-bold mb-2 text-xs uppercase tracking-widest">{card.title}</p>
                        <p className="text-3xl font-bold mb-4">{card.value}</p>
                        <button 
                            onClick={(e) => { e.stopPropagation(); navigate(card.link); }}
                            className="btn-primary" 
                            style={{ width: 'auto', padding: '0.5rem 1rem', fontSize: '0.75rem', background: 'rgba(255,255,255,0.05)', color: 'white', border: '1px solid rgba(255,255,255,0.05)' }}
                        >
                            Gestisci <ArrowRight size={14} style={{ marginLeft: '4px' }} />
                        </button>
                    </motion.div>
                ))}
            </div>

            <div className="grid grid-cols-1 lg-grid-cols-2 gap-6">
                <div className="card">
                    <h3 className="text-lg font-bold mb-4">Attività Recente</h3>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '1rem' }}>
                        {activityFilters.map(f => (
                            <button key={f.key || 'tutti'} onClick={() => setActivityFilter(f.key)}
                                style={{ padding: '0.3rem 0.7rem', borderRadius: '999px', fontSize: '0.72rem', cursor: 'pointer',
                                    border: '1px solid rgba(255,255,255,0.12)',
                                    background: activityFilter === f.key ? 'rgba(255,255,255,0.16)' : 'transparent',
                                    color: activityFilter === f.key ? 'white' : 'rgba(255,255,255,0.65)' }}>
                                {f.label}
                            </button>
                        ))}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', maxHeight: '480px', overflowY: 'auto' }}>
                        {activityLoading && <p className="text-xs text-dim" style={{ textAlign: 'center', padding: '1.5rem 0' }}>Caricamento attività…</p>}
                        {!activityLoading && activity.length === 0 && (
                            <p className="text-xs text-dim" style={{ textAlign: 'center', padding: '2rem 0' }}>Nessuna attività recente. Accessi, ticket e azioni appariranno qui.</p>
                        )}
                        {!activityLoading && activity.map(item => {
                            const meta = activityMeta[item.category] || { icon: Settings, color: '#94a3b8', label: item.category };
                            const Icon = item.type === 'logout' ? LogOut : meta.icon;
                            const who = [item.actorName, item.actorEmail].filter(Boolean).join(' · ');
                            return (
                                <div key={item.id} style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
                                    <span style={{ flexShrink: 0, width: '34px', height: '34px', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(255,255,255,0.05)' }}>
                                        <Icon size={17} style={{ color: meta.color }} />
                                    </span>
                                    <div style={{ minWidth: 0 }}>
                                        <p className="text-sm" style={{ margin: 0 }}>{item.description}</p>
                                        <p className="text-xs text-dim" style={{ margin: '0.15rem 0 0' }}>
                                            {meta.label}{item.historical ? ' · storico' : ''}{who ? ` · ${who}` : ''} · {formatWhen(item.createdAt)} ({relativeTime(item.createdAt)})
                                        </p>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                <div className="card flex-col" style={{ textAlign: 'center', justifyContent: 'center' }}>
                    <LifeBuoy size={48} style={{ opacity: 0.2, marginBottom: '1.5rem' }} />
                    <h3 className="text-lg font-bold mb-2">Hai bisogno di aiuto?</h3>
                    <p className="text-sm text-muted mb-6">I nostri esperti sono pronti ad aiutarti in qualsiasi momento.</p>
                    <button 
                        onClick={() => navigate('/dashboard/support')}
                        className="btn-primary" 
                        style={{ width: 'fit-content', paddingLeft: '2rem', paddingRight: '2rem', margin: '0 auto' }}
                    >
                        Apri un Ticket
                    </button>
                </div>
            </div>
        </div>
    );
};

export default Home;

