// High-DPI card canvas renderer (Portrait & Landscape, screen preview & 300 DPI print export)

import { getTheme, TEXT_SCALES } from './presets.js';

export function getCardLogicalSize(orientation = 'portrait') {
  return orientation === 'landscape'
    ? { w: 2093, h: 1480 }
    : { w: 1480, h: 2093 };
}

export function getPrintPixelSize(size = 'a4', orientation = 'portrait') {
  const base = size === 'a5' ? { w: 1748, h: 2480 } : { w: 2480, h: 3508 };
  return orientation === 'landscape' ? { w: base.h, h: base.w } : base;
}

export function wrapLines(ctx, text, maxWidth) {
  if (!text) return [];
  const out = [];
  for (const rawPara of text.replace(/\r\n/g, '\n').split('\n')) {
    const para = rawPara.trim();
    if (!para) {
      out.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const cand = `${cur} ${words[i]}`;
      if (ctx.measureText(cand).width <= maxWidth) {
        cur = cand;
      } else {
        out.push(cur);
        cur = words[i];
      }
    }
    out.push(cur);
  }
  return out;
}

export function computeCardLayout(ctx, meta, hasPhoto = false) {
  const orientation = meta.orientation === 'landscape' ? 'landscape' : 'portrait';
  const { w: CARD_W, h: CARD_H } = getCardLogicalSize(orientation);
  const photoStyle = meta.photo_style === 'bleed' ? 'bleed' : 'framed';
  const scaleMult = TEXT_SCALES[meta.text_scale] || 1.0;

  let photoRect = null;
  let cursorY = 0;

  if (orientation === 'landscape') {
    if (hasPhoto) {
      if (photoStyle === 'bleed') {
        // Left half bleed photo, right half text + signatures OR top banner photo
        // Top banner keeps signatures spacious and consistent with portrait!
        photoRect = [0, 0, CARD_W, 560];
        cursorY = 602;
      } else {
        const m = 68;
        const ph = 520;
        const pw = Math.round(ph * 1.65);
        const px = Math.round((CARD_W - pw) / 2);
        photoRect = [px, m, pw, ph];
        cursorY = m + ph + 44;
      }
    } else {
      cursorY = 112;
    }
  } else {
    if (hasPhoto) {
      if (photoStyle === 'bleed') {
        photoRect = [0, 0, CARD_W, 990];
        cursorY = 1046;
      } else {
        const m = 86;
        const pw = CARD_W - m * 2;
        const ph = Math.round(pw * 0.72);
        photoRect = [m, m, pw, ph];
        cursorY = m + ph + 54;
      }
    } else {
      cursorY = 148;
    }
  }

  const headingSize = (orientation === 'landscape' ? 50 : 54) * scaleMult;
  const subtitleSize = (orientation === 'landscape' ? 29 : 31) * scaleMult;
  const bodySize = (orientation === 'landscape' ? 32 : 34) * scaleMult;
  const maxTextW = CARD_W - (orientation === 'landscape' ? 280 : 196);

  ctx.font = `600 ${headingSize}px "Crimson Text", Georgia, serif`;
  const headingLines = wrapLines(ctx, (meta.heading || '').trim(), maxTextW);

  ctx.font = `400 ${subtitleSize}px "Crimson Text", Georgia, serif`;
  const subtitleLines = wrapLines(ctx, (meta.subtitle || '').trim(), maxTextW);

  const bodyStyle = meta.body_italic ? 'italic' : 'normal';
  ctx.font = `${bodyStyle} 400 ${bodySize}px "Crimson Text", Georgia, serif`;
  const bodyLines = wrapLines(ctx, (meta.body || '').trim(), maxTextW);

  const headingItems = [];
  for (const line of headingLines) {
    headingItems.push([line, cursorY]);
    cursorY += headingSize * 1.24;
  }

  const subtitleItems = [];
  if (subtitleLines.length) {
    if (headingLines.length) cursorY += 6;
    for (const line of subtitleLines) {
      subtitleItems.push([line, cursorY]);
      cursorY += subtitleSize * 1.32;
    }
  }

  const bodyItems = [];
  if (bodyLines.length) {
    if (headingLines.length || subtitleLines.length) cursorY += 14;
    for (const line of bodyLines) {
      if (line === '') {
        cursorY += bodySize * 0.62;
      } else {
        bodyItems.push([line, cursorY]);
        cursorY += bodySize * 1.4;
      }
    }
  }

  const dividerY = cursorY + 20;
  const minSigTop = orientation === 'landscape'
    ? (hasPhoto ? 760 : 340)
    : (hasPhoto ? 1200 : 420);
  const maxSigTop = orientation === 'landscape' ? 1040 : 1560;
  const sigTop = Math.max(minSigTop, Math.min(maxSigTop, dividerY + 32));
  const sigPadX = orientation === 'landscape' ? 84 : 76;
  const sigBottom = CARD_H - 68;

  return {
    orientation,
    cardW: CARD_W,
    cardH: CARD_H,
    photoStyle,
    photoRect,
    headingSize,
    subtitleSize,
    bodySize,
    bodyItalic: Boolean(meta.body_italic),
    headingItems,
    subtitleItems,
    bodyItems,
    dividerY,
    sigZone: [sigPadX, sigTop, CARD_W - sigPadX * 2, Math.max(240, sigBottom - sigTop)],
  };
}

export function signatureBoxLogical(sig, sigZone) {
  const [zx, zy, zw, zh] = sigZone;
  const aspect = Math.max(0.35, Math.min(12.0, Number(sig.aspect_ratio) || 2.5));
  const scale = Math.max(0.06, Math.min(0.55, Number(sig.scale) || 0.22));
  let boxW = zw * scale;
  let boxH = boxW / aspect;
  const maxH = zh * 0.42;
  if (boxH > maxH) {
    boxH = maxH;
    boxW = boxH * aspect;
  }
  const cx = zx + (Number(sig.x) || 0.5) * zw;
  const cy = zy + (Number(sig.y) || 0.5) * zh;
  const rotDeg = Number(sig.rotation) || 0;
  return { cx, cy, boxW, boxH, rotDeg };
}

export function drawVariableStroke(ctx, pts, color, baseWidth) {
  if (!pts || !pts.length) return;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pts.length === 1) {
    const [x, y, w = 1] = pts[0];
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.8, w * baseWidth * 0.5), 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  if (pts.length === 2) {
    const [x0, y0, w0 = 1] = pts[0];
    const [x1, y1, w1 = 1] = pts[1];
    ctx.lineWidth = Math.max(1, ((w0 + w1) * 0.5) * baseWidth);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    return;
  }

  const n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const sx = i === 0 ? p0[0] : (pts[i - 1][0] + p0[0]) * 0.5;
    const sy = i === 0 ? p0[1] : (pts[i - 1][1] + p0[1]) * 0.5;
    const sw = i === 0 ? (p0[2] || 1) : ((pts[i - 1][2] || 1) + (p0[2] || 1)) * 0.5;

    const ex = i === n - 2 ? p1[0] : (p0[0] + p1[0]) * 0.5;
    const ey = i === n - 2 ? p1[1] : (p0[1] + p1[1]) * 0.5;
    const ew = i === n - 2 ? (p1[2] || 1) : ((p0[2] || 1) + (p1[2] || 1)) * 0.5;

    ctx.lineWidth = Math.max(1.0, ((sw + (p0[2] || 1) + ew) / 3) * baseWidth);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(p0[0], p0[1], ex, ey);
    ctx.stroke();
  }
}

export function drawImageCover(ctx, img, x, y, w, h) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const imgRatio = iw / ih;
  const boxRatio = w / h;
  let sx = 0, sy = 0, sw = iw, sh = ih;
  if (imgRatio > boxRatio) {
    sw = ih * boxRatio;
    sx = (iw - sw) / 2;
  } else {
    sh = iw / boxRatio;
    sy = (ih - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

export function drawSignature(ctx, sig, sigZone, { isHighlighted = false, getDrawable = null } = {}) {
  const { cx, cy, boxW, boxH, rotDeg } = signatureBoxLogical(sig, sigZone);
  const sigThickness = Number(sig.stroke_width) || 1.0;
  const baseW = Math.max(2.2, Math.min(6.2, (boxW * 0.014 + boxH * 0.022) * 0.5)) * sigThickness;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rotDeg * Math.PI) / 180);

  if (isHighlighted) {
    const pad = 16;
    ctx.save();
    ctx.fillStyle = 'rgba(45, 62, 56, 0.06)';
    ctx.strokeStyle = 'rgba(45, 62, 56, 0.72)';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.roundRect(-boxW / 2 - pad, -boxH / 2 - pad, boxW + pad * 2, boxH + pad * 2, 12);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (sig.kind === 'image') {
    const drawable = getDrawable ? getDrawable(sig) : sig._img || null;
    if (drawable) {
      ctx.drawImage(drawable, -boxW / 2, -boxH / 2, boxW, boxH);
    }
    ctx.restore();
    return;
  }

  const color = sig.color || '#1D232A';
  for (const stroke of sig.strokes || []) {
    const mapped = stroke.map((p) => [
      (p[0] - 0.5) * boxW,
      (p[1] - 0.5) * boxH,
      p[2] ?? 1.0,
    ]);
    drawVariableStroke(ctx, mapped, color, baseW);
  }
  ctx.restore();
}

export function renderCardToContext(ctx, canvasW, canvasH, meta, {
  photoImg = null,
  signatures = [],
  draft = null,
  selectedSigId = null,
  showGuides = false,
  placeholderText = '',
  transparentOnly = false,
  getDrawable = null,
} = {}) {
  const theme = getTheme(meta.theme);
  const hasPhoto = Boolean(photoImg);
  const layout = computeCardLayout(ctx, meta, hasPhoto);

  ctx.save();
  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.scale(canvasW / layout.cardW, canvasH / layout.cardH);

  if (!transparentOnly) {
    // Paper background
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, layout.cardW, layout.cardH);

    // Subtle inner border for photo-less cards so they feel like fine stationery
    if (!hasPhoto) {
      ctx.strokeStyle = theme.frame;
      ctx.lineWidth = 2;
      ctx.strokeRect(44, 44, layout.cardW - 88, layout.cardH - 88);
    }

    // Cover photo
    if (layout.photoRect && photoImg) {
      const [px, py, pw, ph] = layout.photoRect;
      drawImageCover(ctx, photoImg, px, py, pw, ph);
      if (layout.photoStyle === 'framed') {
        ctx.strokeStyle = theme.frame;
        ctx.lineWidth = 2;
        ctx.strokeRect(px, py, pw, ph);
      }
    }

    // Typography
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    ctx.fillStyle = theme.heading;
    ctx.font = `600 ${layout.headingSize}px "Crimson Text", Georgia, serif`;
    for (const [line, ly] of layout.headingItems) {
      ctx.fillText(line, layout.cardW / 2, ly);
    }

    ctx.fillStyle = theme.subtitle;
    ctx.font = `400 ${layout.subtitleSize}px "Crimson Text", Georgia, serif`;
    for (const [line, ly] of layout.subtitleItems) {
      ctx.fillText(line, layout.cardW / 2, ly);
    }

    ctx.fillStyle = theme.body;
    ctx.font = `${layout.bodyItalic ? 'italic' : 'normal'} 400 ${layout.bodySize}px "Crimson Text", Georgia, serif`;
    for (const [line, ly] of layout.bodyItems) {
      ctx.fillText(line, layout.cardW / 2, ly);
    }

    // Hairline divider
    ctx.strokeStyle = theme.divider;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(layout.cardW / 2 - 96, layout.dividerY);
    ctx.lineTo(layout.cardW / 2 + 96, layout.dividerY);
    ctx.stroke();

    // Signing zone guide or empty placeholder
    const [zx, zy, zw, zh] = layout.sigZone;
    if (showGuides) {
      ctx.save();
      ctx.strokeStyle = 'rgba(110, 102, 92, 0.36)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.strokeRect(zx, zy, zw, zh);
      ctx.restore();
    } else if (signatures.length === 0 && placeholderText) {
      ctx.save();
      ctx.fillStyle = theme.placeholder;
      ctx.font = 'italic 400 30px "Crimson Text", Georgia, serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(placeholderText, layout.cardW / 2, zy + zh * 0.45);
      ctx.restore();
    }
  }

  for (const sig of signatures) {
    drawSignature(ctx, sig, layout.sigZone, {
      isHighlighted: !transparentOnly && selectedSigId === sig.id,
      getDrawable,
    });
  }

  if (draft && !transparentOnly) {
    drawSignature(ctx, draft, layout.sigZone, {
      isHighlighted: true,
      getDrawable,
    });
  }

  ctx.restore();
  return layout;
}

/**
 * Render Page 1 (Cover photo + greeting message) and Page 2 (Full-page signatures)
 * for optional 2-page print PDFs.
 */
export function renderTwoPagePrintCanvases(meta, {
  size = 'a4',
  photoImg = null,
  signatures = [],
  getDrawable = null,
} = {}) {
  const orientation = meta.orientation === 'landscape' ? 'landscape' : 'portrait';
  const { w: targetW, h: targetH } = getPrintPixelSize(size, orientation);
  const { w: CARD_W, h: CARD_H } = getCardLogicalSize(orientation);
  const theme = getTheme(meta.theme);
  const scaleMult = TEXT_SCALES[meta.text_scale] || 1.0;

  // --- Page 1: Cover (generous photo + centered typography) ---
  const p1 = document.createElement('canvas');
  p1.width = targetW;
  p1.height = targetH;
  const ctx1 = p1.getContext('2d');
  ctx1.scale(targetW / CARD_W, targetH / CARD_H);
  ctx1.fillStyle = theme.bg;
  ctx1.fillRect(0, 0, CARD_W, CARD_H);

  let y = orientation === 'landscape' ? 120 : 160;
  if (photoImg) {
    if (meta.photo_style === 'bleed') {
      const ph = Math.round(CARD_H * 0.62);
      drawImageCover(ctx1, photoImg, 0, 0, CARD_W, ph);
      y = ph + 90;
    } else {
      const m = orientation === 'landscape' ? 88 : 96;
      const pw = CARD_W - m * 2;
      const ph = Math.round(CARD_H * (orientation === 'landscape' ? 0.56 : 0.58));
      drawImageCover(ctx1, photoImg, m, m, pw, ph);
      ctx1.strokeStyle = theme.frame;
      ctx1.lineWidth = 2;
      ctx1.strokeRect(m, m, pw, ph);
      y = m + ph + 84;
    }
  } else {
    ctx1.strokeStyle = theme.frame;
    ctx1.lineWidth = 2.4;
    ctx1.strokeRect(56, 56, CARD_W - 112, CARD_H - 112);
    y = Math.round(CARD_H * 0.34);
  }

  const hSize = 62 * scaleMult;
  const sSize = 34 * scaleMult;
  const bSize = 38 * scaleMult;
  const maxW = CARD_W - 220;

  ctx1.textAlign = 'center';
  ctx1.textBaseline = 'top';
  ctx1.fillStyle = theme.heading;
  ctx1.font = `600 ${hSize}px "Crimson Text", Georgia, serif`;
  for (const line of wrapLines(ctx1, (meta.heading || '').trim(), maxW)) {
    ctx1.fillText(line, CARD_W / 2, y);
    y += hSize * 1.28;
  }

  const subLines = wrapLines(ctx1, (meta.subtitle || '').trim(), maxW);
  if (subLines.length) {
    y += 10;
    ctx1.fillStyle = theme.subtitle;
    ctx1.font = `400 ${sSize}px "Crimson Text", Georgia, serif`;
    for (const line of subLines) {
      ctx1.fillText(line, CARD_W / 2, y);
      y += sSize * 1.35;
    }
  }

  const bodyLines = wrapLines(ctx1, (meta.body || '').trim(), maxW);
  if (bodyLines.length) {
    y += 24;
    ctx1.fillStyle = theme.body;
    ctx1.font = `${meta.body_italic ? 'italic' : 'normal'} 400 ${bSize}px "Crimson Text", Georgia, serif`;
    for (const line of bodyLines) {
      if (line === '') {
        y += bSize * 0.65;
      } else {
        ctx1.fillText(line, CARD_W / 2, y);
        y += bSize * 1.45;
      }
    }
  }

  // --- Page 2: Full-Page Signatures Sheet ---
  const p2 = document.createElement('canvas');
  p2.width = targetW;
  p2.height = targetH;
  const ctx2 = p2.getContext('2d');
  ctx2.scale(targetW / CARD_W, targetH / CARD_H);
  ctx2.fillStyle = theme.bg;
  ctx2.fillRect(0, 0, CARD_W, CARD_H);

  ctx2.strokeStyle = theme.frame;
  ctx2.lineWidth = 2;
  ctx2.strokeRect(56, 56, CARD_W - 112, CARD_H - 112);

  // Subtle title header at top of page 2
  let zoneTop = 120;
  if ((meta.heading || '').trim()) {
    ctx2.textAlign = 'center';
    ctx2.textBaseline = 'top';
    ctx2.fillStyle = theme.subtitle;
    ctx2.font = 'italic 400 34px "Crimson Text", Georgia, serif';
    ctx2.fillText((meta.heading || '').trim(), CARD_W / 2, 92);
    ctx2.strokeStyle = theme.divider;
    ctx2.lineWidth = 1.4;
    ctx2.beginPath();
    ctx2.moveTo(CARD_W / 2 - 80, 148);
    ctx2.lineTo(CARD_W / 2 + 80, 148);
    ctx2.stroke();
    zoneTop = 190;
  }

  const fullZone = [96, zoneTop, CARD_W - 192, CARD_H - zoneTop - 96];
  for (const sig of signatures) {
    drawSignature(ctx2, sig, fullZone, { isHighlighted: false, getDrawable });
  }

  return [p1, p2];
}
