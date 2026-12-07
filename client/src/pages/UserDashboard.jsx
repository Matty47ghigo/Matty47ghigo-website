import React from 'react';
import { useNavigate } from 'react-router-dom';

const UserDashboard = () => {
    const navigate = useNavigate();
    const user = JSON.parse(localStorage.getItem('user') || '{}');

    const handleLogout = () => {
        localStorage.removeItem('user');
        navigate('/');
    };

    return (
        <div style={{ 
            minHeight: '100vh', 
            background: 'linear-gradient(135deg, #050505 0%, #1a1a1a 100%)',
            color: '#fff',
            padding: 'clamp(1rem, 5vw, 2rem)',
            textAlign: 'center'
        }}>
            <div className="liquid-glass" style={{ 
                maxWidth: '600px', 
                margin: 'clamp(1.5rem, 8vw, 4rem) auto', 
                padding: 'clamp(1.5rem, 7vw, 3rem)', 
                borderRadius: '30px' 
            }}>
                <img 
                    src={user.picture} 
                    alt="User" 
                    referrerPolicy="no-referrer"
                    style={{ width: '100px', height: '100px', borderRadius: '50%', marginBottom: '1.5rem', border: '3px solid var(--primary)' }} 
                />
                <h1 className="title" style={{ fontSize: 'clamp(1.5rem, 7vw, 2.25rem)', marginBottom: '0.75rem' }}>Benvenuto, {user.name}!</h1>
                <p style={{ opacity: 0.7, marginBottom: '2rem' }}>Questa è la tua area utente. Al momento non hai permessi amministrativi.</p>
                <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                    <button onClick={() => navigate('/')} className="btn-primary" style={{ width: 'auto', minWidth: '140px', background: 'transparent', border: '1px solid #fff', color: '#fff', padding: '0.75rem 1.5rem' }}>Torna alla Home</button>
                    <button onClick={handleLogout} className="btn-primary" style={{ width: 'auto', minWidth: '140px', padding: '0.75rem 1.5rem' }}>Esci</button>
                </div>
            </div>
        </div>
    );
};

export default UserDashboard;
