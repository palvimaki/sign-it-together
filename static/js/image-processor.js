// Client-side cover photo compression & signature image extraction
// 100% browser-side: dark-table-safe paper removal, smart auto-center, crop-to-frame.

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function isImageFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|bmp|svg|heic|heif)$/i.test(file.name || '');
}

export async function decodeImageFileToCanvas(file, maxDim = 2200) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, maxDim / Math.max(bitmap.width || 1, bitmap.height || 1));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, w, h);
      if (typeof bitmap.close === 'function') bitmap.close();
      return c;
    } catch {
      // Fall through to HTMLImageElement fallback (handles SVG cleanly!)
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Unsupported image format in this browser.'));
      im.src = url;
    });
    const nw = img.naturalWidth || img.width || 1;
    const nh = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, maxDim / Math.max(nw, nh));
    const w = Math.max(1, Math.round(nw * scale));
    const h = Math.max(1, Math.round(nh * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function compressCoverPhotoToJpegBytes(file, maxDim = 1800) {
  const canvas = await decodeImageFileToCanvas(file, maxDim);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not compress cover photo.'))),
      'image/jpeg',
      0.86
    );
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { canvas, bytes };
}

export function detectCanvasTransparency(sourceCanvas) {
  const maxProbe = 240;
  const nw = sourceCanvas.width || 1;
  const nh = sourceCanvas.height || 1;
  const scale = Math.min(1, maxProbe / Math.max(nw, nh));
  const pw = Math.max(1, Math.round(nw * scale));
  const ph = Math.max(1, Math.round(nh * scale));
  const probe = document.createElement('canvas');
  probe.width = pw;
  probe.height = ph;
  const pctx = probe.getContext('2d');
  pctx.drawImage(sourceCanvas, 0, 0, pw, ph);
  const pixels = pctx.getImageData(0, 0, pw, ph).data;
  let transparentCount = 0;
  const total = pw * ph;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] < 240) transparentCount += 1;
  }
  return transparentCount / Math.max(1, total) >= 0.05;
}

export function buildCleanSignatureCanvas(sourceCanvas, {
  quarterTurns = 0,
  removeBg = true,
  threshold = 48,
  color = '#1D232A',
} = {}) {
  const turns = ((quarterTurns % 4) + 4) % 4;
  const rawW = sourceCanvas.width || 1;
  const rawH = sourceCanvas.height || 1;
  const rotW = turns % 2 === 1 ? rawH : rawW;
  const rotH = turns % 2 === 1 ? rawW : rawH;

  const maxWork = 1500;
  const workScale = Math.min(1, maxWork / Math.max(rotW, rotH));
  const workW = Math.max(4, Math.round(rotW * workScale));
  const workH = Math.max(4, Math.round(rotH * workScale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = workW;
  workCanvas.height = workH;
  const wctx = workCanvas.getContext('2d', { willReadFrequently: true });
  wctx.save();
  wctx.translate(workW / 2, workH / 2);
  wctx.rotate((turns * Math.PI) / 2);
  const drawW = turns % 2 === 1 ? workH : workW;
  const drawH = turns % 2 === 1 ? workW : workH;
  wctx.drawImage(sourceCanvas, -drawW / 2, -drawH / 2, drawW, drawH);
  wctx.restore();

  const imgData = wctx.getImageData(0, 0, workW, workH);
  const data = imgData.data;
  const pixelCount = workW * workH;
  const tintRgb = color !== 'original' ? hexToRgb(color) : null;

  if (removeBg) {
    const lum = new Float32Array(pixelCount);
    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      lum[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }

    // Sample both border and center so white paper on a dark table is never misclassified
    const borderSamples = [];
    const stepX = Math.max(1, Math.floor(workW / 80));
    const stepY = Math.max(1, Math.floor(workH / 80));
    for (let x = 0; x < workW; x += stepX) {
      borderSamples.push(lum[x]);
      borderSamples.push(lum[(workH - 1) * workW + x]);
    }
    for (let y = 0; y < workH; y += stepY) {
      borderSamples.push(lum[y * workW]);
      borderSamples.push(lum[y * workW + (workW - 1)]);
    }
    borderSamples.sort((a, b) => a - b);
    const borderMedian = borderSamples[Math.floor(borderSamples.length / 2)] || 255;

    const centerSamples = [];
    const cX0 = Math.floor(workW * 0.2);
    const cX1 = Math.ceil(workW * 0.8);
    const cY0 = Math.floor(workH * 0.2);
    const cY1 = Math.ceil(workH * 0.8);
    const cStepX = Math.max(1, Math.floor((cX1 - cX0) / 40));
    const cStepY = Math.max(1, Math.floor((cY1 - cY0) / 40));
    for (let y = cY0; y < cY1; y += cStepY) {
      const rowOff = y * workW;
      for (let x = cX0; x < cX1; x += cStepX) {
        centerSamples.push(lum[rowOff + x]);
      }
    }
    centerSamples.sort((a, b) => a - b);
    const centerP80 = centerSamples[Math.min(centerSamples.length - 1, Math.floor(centerSamples.length * 0.8))] ?? 255;
    const isDarkBg = borderMedian < 85 && centerP80 < 95;

    // Coarse local paper illumination map (removes uneven phone shadows cleanly)
    const gw = Math.min(36, Math.max(6, Math.round(workW / 28)));
    const gh = Math.min(28, Math.max(6, Math.round(workH / 28)));
    const grid = new Float32Array(gw * gh);
    const cellSamples = [];

    for (let gy = 0; gy < gh; gy++) {
      const y0 = Math.floor((gy * workH) / gh);
      const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * workH) / gh));
      const sy = Math.max(1, Math.floor((y1 - y0) / 10));
      for (let gx = 0; gx < gw; gx++) {
        const x0 = Math.floor((gx * workW) / gw);
        const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * workW) / gw));
        const sx = Math.max(1, Math.floor((x1 - x0) / 10));
        cellSamples.length = 0;
        for (let y = y0; y < y1; y += sy) {
          const rowOff = y * workW;
          for (let x = x0; x < x1; x += sx) {
            cellSamples.push(lum[rowOff + x]);
          }
        }
        cellSamples.sort((a, b) => a - b);
        const pctIdx = isDarkBg
          ? Math.floor(cellSamples.length * 0.15)
          : Math.min(cellSamples.length - 1, Math.floor(cellSamples.length * 0.86));
        grid[gy * gw + gx] = cellSamples[pctIdx] ?? centerP80;
      }
    }

    const smoothGrid = new Uint8ClampedArray(gw * gh * 4);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = gy + dy;
          if (ny < 0 || ny >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= gw) continue;
            sum += grid[ny * gw + nx];
            cnt += 1;
          }
        }
        const v = Math.round(sum / Math.max(1, cnt));
        const idx = (gy * gw + gx) * 4;
        smoothGrid[idx] = v;
        smoothGrid[idx + 1] = v;
        smoothGrid[idx + 2] = v;
        smoothGrid[idx + 3] = 255;
      }
    }

    const smallBg = document.createElement('canvas');
    smallBg.width = gw;
    smallBg.height = gh;
    smallBg.getContext('2d').putImageData(new ImageData(smoothGrid, gw, gh), 0, 0);

    const fullBg = document.createElement('canvas');
    fullBg.width = workW;
    fullBg.height = workH;
    const bgCtx = fullBg.getContext('2d');
    bgCtx.imageSmoothingEnabled = true;
    bgCtx.imageSmoothingQuality = 'high';
    bgCtx.drawImage(smallBg, 0, 0, workW, workH);
    const bgPixels = bgCtx.getImageData(0, 0, workW, workH).data;

    const t = clamp(threshold, 10, 90) / 100;
    const lo = 0.04 + t * 0.28;
    const hi = lo + 0.14 + (1 - t) * 0.12;
    const invSpan = 1 / Math.max(0.02, hi - lo);

    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      const srcA = data[p + 3] / 255;
      if (srcA === 0) continue;
      const bgL = bgPixels[p];
      const diff = isDarkBg
        ? (lum[i] - bgL) / Math.max(255 - bgL, 45)
        : (bgL - lum[i]) / Math.max(bgL, 45);
      const u = clamp((diff - lo) * invSpan, 0, 1);
      const smoothA = u * u * (3 - 2 * u);
      const outA = Math.round(Math.pow(smoothA, 0.85) * srcA * 255);
      data[p + 3] = outA;
      if (outA > 0 && tintRgb) {
        data[p] = tintRgb[0];
        data[p + 1] = tintRgb[1];
        data[p + 2] = tintRgb[2];
      }
    }
  } else if (tintRgb) {
    for (let p = 0; p < data.length; p += 4) {
      if (data[p + 3] > 0) {
        data[p] = tintRgb[0];
        data[p + 1] = tintRgb[1];
        data[p + 2] = tintRgb[2];
      }
    }
  }

  wctx.putImageData(imgData, 0, 0);

  let anyInk = false;
  for (let p = 3; p < data.length; p += 4) {
    if (data[p] >= 10) {
      anyInk = true;
      break;
    }
  }

  return { canvas: workCanvas, hasAnyInk: anyInk };
}

export function findSmartSignatureBounds(cleanCanvas) {
  const w = cleanCanvas.width;
  const h = cleanCanvas.height;
  const ctx = cleanCanvas.getContext('2d', { willReadFrequently: true });
  const data = ctx.getImageData(0, 0, w, h).data;

  const scale = Math.min(1, 160 / Math.max(w, h));
  const mw = Math.max(8, Math.round(w * scale));
  const mh = Math.max(8, Math.round(h * scale));
  const cellInk = new Float32Array(mw * mh);
  const stepX = Math.max(1, Math.floor(w / (mw * 3)));
  const stepY = Math.max(1, Math.floor(h / (mh * 3)));

  let totalInk = 0;
  for (let y = 0; y < h; y += stepY) {
    const gy = Math.min(mh - 1, Math.floor((y * mh) / h));
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x += stepX) {
      const a = data[rowOff + x * 4 + 3];
      if (a >= 28) {
        const gx = Math.min(mw - 1, Math.floor((x * mw) / w));
        cellInk[gy * mw + gx] += a / 255;
        totalInk += a / 255;
      }
    }
  }
  if (totalInk < 1) return null;

  const dilated = new Uint8Array(mw * mh);
  const dilR = 2;
  for (let gy = 0; gy < mh; gy++) {
    for (let gx = 0; gx < mw; gx++) {
      if (cellInk[gy * mw + gx] <= 0) continue;
      for (let ny = Math.max(0, gy - dilR); ny <= Math.min(mh - 1, gy + dilR); ny++) {
        const rOff = ny * mw;
        for (let nx = Math.max(0, gx - dilR); nx <= Math.min(mw - 1, gx + dilR); nx++) {
          dilated[rOff + nx] = 1;
        }
      }
    }
  }

  const visited = new Uint8Array(mw * mh);
  const queue = new Int32Array(mw * mh);
  const edgeX = Math.max(2, Math.round(mw * 0.03));
  const edgeY = Math.max(2, Math.round(mh * 0.03));
  const comps = [];

  for (let idx = 0; idx < mw * mh; idx++) {
    if (!dilated[idx] || visited[idx]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = idx;
    visited[idx] = 1;

    let minGx = mw, minGy = mh, maxGx = -1, maxGy = -1;
    let inkSum = 0, sumX = 0, sumY = 0;
    let touchesEdge = false;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % mw;
      const cy = (cur - cx) / mw;
      const wgt = cellInk[cur];
      if (wgt > 0) {
        if (cx < minGx) minGx = cx;
        if (cy < minGy) minGy = cy;
        if (cx > maxGx) maxGx = cx;
        if (cy > maxGy) maxGy = cy;
        inkSum += wgt;
        sumX += cx * wgt;
        sumY += cy * wgt;
        if (cx < edgeX || cx >= mw - edgeX || cy < edgeY || cy >= mh - edgeY) {
          touchesEdge = true;
        }
      }
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= mh) continue;
        const rOff = ny * mw;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= mw) continue;
          const nIdx = rOff + nx;
          if (dilated[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }

    if (inkSum >= 1 && maxGx >= minGx) {
      const centX = sumX / inkSum / mw;
      const centY = sumY / inkSum / mh;
      comps.push({
        minGx, minGy, maxGx, maxGy, inkSum, touchesEdge,
        centerDist: Math.hypot(centX - 0.5, centY - 0.5),
      });
    }
  }

  const interior = comps.filter((c) => !c.touchesEdge && c.inkSum >= 3);
  let chosenMinX = 0, chosenMinY = 0, chosenMaxX = w - 1, chosenMaxY = h - 1;

  if (interior.length > 0) {
    let best = interior[0];
    let bestScore = -1;
    let maxInteriorInk = 0;
    for (const c of interior) {
      if (c.inkSum > maxInteriorInk) maxInteriorInk = c.inkSum;
      const score = c.inkSum / (0.28 + c.centerDist);
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    let gMinX = best.minGx, gMinY = best.minGy, gMaxX = best.maxGx, gMaxY = best.maxGy;
    const padGx = Math.max(12, Math.round(Math.max(6, best.maxGx - best.minGx + 1) * 0.6));
    const padGy = Math.max(10, Math.round(Math.max(6, best.maxGy - best.minGy + 1) * 0.85));

    for (const c of interior) {
      if (c.inkSum < maxInteriorInk * 0.02) continue;
      if (c.maxGx >= gMinX - padGx && c.minGx <= gMaxX + padGx && c.maxGy >= gMinY - padGy && c.minGy <= gMaxY + padGy) {
        if (c.minGx < gMinX) gMinX = c.minGx;
        if (c.minGy < gMinY) gMinY = c.minGy;
        if (c.maxGx > gMaxX) gMaxX = c.maxGx;
        if (c.maxGy > gMaxY) gMaxY = c.maxGy;
      }
    }
    chosenMinX = Math.max(0, Math.floor((gMinX * w) / mw) - 4);
    chosenMinY = Math.max(0, Math.floor((gMinY * h) / mh) - 4);
    chosenMaxX = Math.min(w - 1, Math.ceil(((gMaxX + 1) * w) / mw) + 4);
    chosenMaxY = Math.min(h - 1, Math.ceil(((gMaxY + 1) * h) / mh) + 4);
  }

  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = chosenMinY; y <= chosenMaxY; y++) {
    const rowOff = y * w * 4;
    for (let x = chosenMinX; x <= chosenMaxX; x++) {
      if (data[rowOff + x * 4 + 3] >= 28) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) {
    for (let y = 0; y < h; y++) {
      const rowOff = y * w * 4;
      for (let x = 0; x < w; x++) {
        if (data[rowOff + x * 4 + 3] >= 10) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  }
  return maxX >= minX && maxY >= minY ? { minX, minY, maxX, maxY } : null;
}

export function exportFramedSignature(cleanCanvas, { frameW, frameH, cx, cy, zoom }) {
  const srcW = cleanCanvas.width || 1;
  const srcH = cleanCanvas.height || 1;
  const baseScale = Math.min(frameW / srcW, frameH / srcH);
  const drawScale = baseScale * clamp(zoom || 1, 0.5, 8.0);
  const visW = frameW / drawScale;
  const visH = frameH / drawScale;
  const visX = cx * srcW - visW / 2;
  const visY = cy * srcH - visH / 2;

  const hiScale = Math.min(1, 1400 / Math.max(1, visW), 900 / Math.max(1, visH));
  const cropW = Math.max(4, Math.round(visW * hiScale));
  const cropH = Math.max(4, Math.round(visH * hiScale));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropW;
  cropCanvas.height = cropH;
  const cctx = cropCanvas.getContext('2d', { willReadFrequently: true });
  cctx.imageSmoothingEnabled = true;
  cctx.imageSmoothingQuality = 'high';
  cctx.drawImage(cleanCanvas, -visX * hiScale, -visY * hiScale, srcW * hiScale, srcH * hiScale);

  const data = cctx.getImageData(0, 0, cropW, cropH).data;
  let minX = cropW, minY = cropH, maxX = -1, maxY = -1;
  const scan = (cut) => {
    minX = cropW;
    minY = cropH;
    maxX = -1;
    maxY = -1;
    for (let y = 0; y < cropH; y++) {
      const rowOff = y * cropW * 4;
      for (let x = 0; x < cropW; x++) {
        if (data[rowOff + x * 4 + 3] >= cut) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  };
  scan(28);
  if (maxX < minX) scan(10);
  if (maxX < minX || maxY < minY) return null;

  const rawW = maxX - minX + 1;
  const rawH = maxY - minY + 1;
  const pad = Math.round(clamp(Math.min(rawW, rawH) * 0.04, 4, 24));
  const cx0 = Math.max(0, minX - pad);
  const cy0 = Math.max(0, minY - pad);
  const cx1 = Math.min(cropW, maxX + 1 + pad);
  const cy1 = Math.min(cropH, maxY + 1 + pad);
  const outW = Math.max(4, cx1 - cx0);
  const outH = Math.max(4, cy1 - cy0);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const octx = outCanvas.getContext('2d');
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(cropCanvas, cx0, cy0, outW, outH, 0, 0, outW, outH);

  // Keep PNG compact enough for fast E2EE upload (< 900 KB)
  const dataUrl = outCanvas.toDataURL('image/png');
  const aspectRatio = Number(clamp(outW / outH, 0.35, 12.0).toFixed(3));
  return { canvas: outCanvas, dataUrl, aspectRatio };
}
