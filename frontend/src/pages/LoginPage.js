import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import '../styles/dashboard.css';

const LoginPage = ({ setUser }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);     // RESTYLE: Show/Hide toggle
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  // RESTYLE: honor the saved theme instead of forcing dark app-wide. The login
  // hero itself is a dark plum screen by design regardless of the saved theme.
  useEffect(() => {
    const saved = localStorage.getItem('hcd-theme') || 'dark';
    document.body.setAttribute('data-theme', saved);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const apiUrl = process.env.REACT_APP_API_URL || 'https://hcd-app.up.railway.app/api';
      const response = await fetch(`${apiUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Login failed');
      }

      localStorage.setItem('hcd_token', data.token);
      localStorage.setItem('hcd_user', JSON.stringify(data.user));
      if (data.permissions) {
        localStorage.setItem('hcd_permissions', JSON.stringify(data.permissions));
      }

      setUser(data.user);
      navigate('/hub');               // Phase 7: land on the Hub (was /dashboard)
    } catch (err) {
      setError(err.message || 'Login failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={styles.wrapper}>
      {/* Ambient orbs */}
      <div style={styles.orbGold} />
      <div style={styles.orbViolet} />

      <div style={styles.container}>
        {/* Gold wordmark */}
       <div style={styles.wordmark}>
        <span style={styles.wordmarkTop}>Human Capital</span>
        <span style={styles.wordmarkBottom}>Hub</span>
      </div>

        {/* Login card */}
        <div style={styles.card}>
          {error && (
            <div style={styles.errorBox}>
              <span style={styles.errorIcon}>⚠️</span>
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} style={styles.form}>
            <div style={styles.inputGroup}>
              <label style={styles.label}>Email</label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="name@aljfinance.com"
                required
                style={styles.input}
              />
            </div>

            <div style={styles.inputGroup}>
              <label style={styles.label}>Password</label>
              <div style={styles.passWrap}>
                <input
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  style={{ ...styles.input, paddingRight: 64 }}
                />
                <button
                  type="button"
                  onClick={() => setShowPass(v => !v)}
                  style={styles.showBtn}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <button type="submit" disabled={loading} style={{
              ...styles.submitBtn,
              opacity: loading ? 0.7 : 1,
              cursor: loading ? 'not-allowed' : 'pointer'
            }}>
              {loading ? (
                <span style={styles.spinnerWrap}>
                  <span style={styles.spinner} />
                  Signing in...
                </span>
              ) : 'Sign In'}
            </button>

            <p style={styles.footer}>
              Contact your administrator for account access
            </p>
          </form>
        </div>

        {/* Brand */}
        <div style={styles.brand}>
          <div style={styles.brandName}>Abdul Latif Jameel</div>
          <div style={styles.brandSub}>FINANCE</div>
        </div>
      </div>

      {/* Animations */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap');
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes loginFloat1 { 0%,100% { transform: translate(-50%,-60%); } 50% { transform: translate(-48%,-63%); } }
        @keyframes loginFadeInUp { from { opacity:0; transform:translateY(20px); } to { opacity:1; transform:translateY(0); } }
      `}</style>
    </div>
  );
};

const styles = {
  wrapper: {
    minHeight: '100vh',
    background: '#1a1028',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
    position: 'relative',
    overflow: 'hidden',
    padding: '24px',
    color: '#fff',
  },
  orbGold: {
    position: 'absolute',
    top: '50%', left: '50%',
    transform: 'translate(-50%, -60%)',
    width: 900, height: 900,
    borderRadius: '50%',
    background: 'radial-gradient(circle, rgba(243,192,54,0.14) 0%, transparent 70%)',
    pointerEvents: 'none',
    animation: 'loginFloat1 12s ease-in-out infinite',
  },
  orbViolet: {
    position: 'absolute',
    top: '62%', left: '66%',
    width: 420, height: 420,
    borderRadius: '50%',
    background: 'radial-gradient(circle, rgba(168,85,247,0.30) 0%, transparent 65%)',
    pointerEvents: 'none',
  },
  container: {
    position: 'relative',
    zIndex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 36,
    width: '100%',
    maxWidth: 420,
    animation: 'loginFadeInUp 0.6s ease',
  },
  wordmark: {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  lineHeight: 1.02,
  fontWeight: 800,
  letterSpacing: '-2px',
  color: '#F3C036',
  textAlign: 'center',
},
  wordmarkTop: {
    fontSize: 'clamp(30px, 6vw, 50px)',   // sized so "Human Capital" stays one line
    whiteSpace: 'nowrap',
},
  wordmarkBottom: {
    fontSize: 'clamp(42px, 8vw, 72px)',   // "Hub" can stay large
},
  card: {
    width: '100%',
    background: 'rgba(255,255,255,0.07)',
    backdropFilter: 'blur(24px) saturate(150%)',
    WebkitBackdropFilter: 'blur(24px) saturate(150%)',
    border: '1px solid rgba(255,255,255,0.16)',
    borderRadius: 20,
    padding: 32,
    boxShadow: '0 30px 80px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.12)',
  },
  errorBox: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '12px 16px',
    background: 'rgba(239, 68, 68, 0.1)',
    border: '1px solid rgba(239, 68, 68, 0.3)',
    borderRadius: 10,
    color: '#ef4444',
    fontSize: 13,
    marginBottom: 18,
  },
  errorIcon: { fontSize: 16, flexShrink: 0 },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
  },
  inputGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  label: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 13,
    fontWeight: 600,
  },
  input: {
    width: '100%',
    height: 48,
    padding: '0 14px',
    background: 'rgba(255,255,255,0.06)',
    border: '1px solid rgba(255,255,255,0.14)',
    borderRadius: 10,
    fontFamily: "'Inter', sans-serif",
    fontSize: 14,
    fontWeight: 500,
    color: '#ffffff',
    outline: 'none',
    boxSizing: 'border-box',
  },
  passWrap: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
  },
  showBtn: {
    position: 'absolute',
    right: 12,
    top: '50%',
    transform: 'translateY(-50%)',
    background: 'none',
    border: 'none',
    color: '#F3C036',
    fontFamily: "'Inter', sans-serif",
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    padding: '4px 4px',
    lineHeight: 1,
  },
  submitBtn: {
    width: '100%',
    height: 48,
    background: '#F3C036',
    color: '#1a1028',
    border: 'none',
    borderRadius: 10,
    fontFamily: "'Inter', sans-serif",
    fontWeight: 700,
    fontSize: 15,
    transition: 'all 0.15s ease',
    marginTop: 2,
  },
  spinnerWrap: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  spinner: {
    width: 18,
    height: 18,
    border: '2px solid rgba(26,16,40,0.3)',
    borderTopColor: '#1a1028',
    borderRadius: '50%',
    display: 'inline-block',
    animation: 'spin 0.8s linear infinite',
  },
  footer: {
    textAlign: 'center',
    color: 'rgba(255,255,255,0.55)',
    fontSize: 12,
    margin: 0,
  },
  brand: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 1,
  },
  brandName: {
    fontSize: 18,
    fontWeight: 600,
    color: '#fff',
  },
  brandSub: {
    fontSize: 12,
    letterSpacing: '0.14em',
    color: 'rgba(255,255,255,0.55)',
  },
};

export default LoginPage;
