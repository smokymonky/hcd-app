import React, { useState } from 'react';
import { ICON_PATHS, getHubTheme } from '../config/moduleConfig';

// =============================================
// HubTile
// Config-driven tile. Renders from a tile object — never has
// module-specific logic. Rule 13 #2.
//
// Restyled to the approved design (01_Login___Hub.dc.html):
//   - desktop: tall glass card — icon, title, CTA row, optional "N awaiting" badge
//   - mobile:  compact glass row — icon, title, optional count badge, chevron
// Theming comes from the shared `k` palette (getHubTheme) so the tile tracks
// the Hub's dark/light theme.
//
// Props:
//   tile     tile config object (id, type, title, cta, iconKey, route, ...)
//   locked   boolean — render as inaccessible (lock badge + dim); click still
//            fires onClick so the parent can show the Access Denied modal
//   onClick  called with (tile) when tile is clicked
//   k        theme palette from getHubTheme(); defaults to the dark palette
//   badge    number — shows the gold "awaiting" badge when > 0 (e.g. My Inbox)
//   mobile   boolean — compact row layout
// =============================================

export default function HubTile({ tile, locked = false, onClick, k, badge = 0, mobile = false }) {
  const [hover, setHover] = useState(false);
  const t = k || getHubTheme(false);

  const iconPath = ICON_PATHS[tile.iconKey] || ICON_PATHS.dashboards;
  const showBadge = !locked && typeof badge === 'number' && badge > 0;

  const handleClick = (e) => {
    e.preventDefault();
    if (onClick) onClick(tile);
  };

  // ---- shared card chrome ----
  const base = {
    position: 'relative',
    textDecoration: 'none',
    color: t.text,
    background: t.glass,
    border: `1px solid ${t.glassBorder}`,
    backdropFilter: 'blur(18px) saturate(140%)',
    WebkitBackdropFilter: 'blur(18px) saturate(140%)',
    boxShadow: t.glassShadow,
    cursor: locked ? 'not-allowed' : 'pointer',
    transition: 'transform .3s cubic-bezier(.2,.8,.2,1), box-shadow .3s ease, border-color .3s ease, background .3s ease',
    opacity: locked ? 0.55 : 1,
  };

  const hoverCard = hover && !locked
    ? {
        transform: mobile ? 'translateX(4px)' : 'translateY(-8px) scale(1.02)',
        borderColor: 'rgba(243,192,54,.6)',
        boxShadow: mobile ? t.glassShadow : '0 24px 60px rgba(26,16,40,.35), 0 0 32px rgba(243,192,54,.18)',
        background: t.glassHover,
      }
    : {};

  const iconBox = {
    flexShrink: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    borderRadius: mobile ? 12 : 14,
    width: mobile ? 44 : 56,
    height: mobile ? 44 : 56,
    background: locked ? 'rgba(127,127,127,0.12)' : t.goldSoft,
    color: locked ? t.faint : t.goldInk,
  };

  const lockBadge = (
    <div style={{
      position: 'absolute', top: mobile ? 14 : 16, right: mobile ? 14 : 16,
      width: 22, height: 22, borderRadius: '50%',
      background: 'rgba(0,0,0,0.3)', border: `1px solid ${t.border}`,
      display: 'flex', alignItems: 'center', justifyContent: 'center', color: t.faint,
    }} aria-label="Access required">
      <svg width="11" height="11" fill="none" viewBox="0 0 24 24" stroke="currentColor"
           dangerouslySetInnerHTML={{ __html: ICON_PATHS.lock }} />
    </div>
  );

  // ---- mobile: compact row ----
  if (mobile) {
    return (
      <a
        href={tile.route || '#'} onClick={handleClick}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
        aria-disabled={locked || undefined} role="button" tabIndex={0}
        style={{
          ...base, ...hoverCard,
          display: 'flex', alignItems: 'center', gap: 14,
          padding: 16, borderRadius: 18,
        }}
      >
        {locked && lockBadge}
        <div style={iconBox}>
          <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor"
               dangerouslySetInnerHTML={{ __html: iconPath }} />
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: '-0.2px' }}>{tile.title}</div>
          {showBadge && (
            <div style={{
              minWidth: 20, height: 20, padding: '0 6px', borderRadius: 10,
              background: '#F3C036', color: '#1a1028', fontSize: 11, fontWeight: 700,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>{badge}</div>
          )}
        </div>
        <div style={{ color: t.faint, fontSize: 18 }}>›</div>
      </a>
    );
  }

  // ---- desktop: tall card ----
  return (
    <a
      href={tile.route || '#'} onClick={handleClick}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      aria-disabled={locked || undefined} role="button" tabIndex={0}
      style={{
        ...base, ...hoverCard,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        textAlign: 'center', gap: 14, minHeight: 260, padding: 24, borderRadius: 20,
      }}
    >
      {locked && lockBadge}
      {showBadge && (
        <div style={{
          position: 'absolute', top: 16, right: 16,
          padding: '4px 10px', borderRadius: 20,
          background: '#F3C036', color: '#1a1028', fontSize: 12, fontWeight: 700,
        }}>{badge} awaiting</div>
      )}
      <div style={{ ...iconBox, marginBottom: 6 }}>
        <svg width="26" height="26" fill="none" viewBox="0 0 24 24" stroke="currentColor"
             dangerouslySetInnerHTML={{ __html: iconPath }} />
      </div>
      <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.3px', lineHeight: 1.2 }}>{tile.title}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: t.goldInk }}>
        {locked ? 'Access required' : (tile.cta || 'Open')} <span>→</span>
      </div>
    </a>
  );
}
