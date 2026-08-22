const $ = id => document.getElementById(id);
const fileInput = $('fileInput'), canvas = $('beadCanvas'), ctx = canvas.getContext('2d');
let sourceImage = null, latestGrid = null, palette = [], previewZoom = 1, selectedCellIndex = null;
const NULL_COLOR = { id: 'null', name: '背景空白', hex: '#f3f1ea', rgb: [243, 241, 234], isBackground: true };

try {
  palette = Object.entries(window.BEAD_PALETTE || {}).map(([id, hex]) => ({
    id, name: `色号 ${id}`, hex, rgb: hex.match(/\w\w/g).map(value => parseInt(value, 16)), series: id.match(/^[A-Z]+/)[0]
  }));
  if (!palette.length) throw new Error('色卡为空');
} catch {
  $('fileName').textContent = '色卡加载失败，请刷新页面后重试';
}

fileInput.addEventListener('change', event => {
  const file = event.target.files[0]; if (!file) return;
  $('fileName').textContent = file.name;
  const reader = new FileReader();
  reader.onload = e => { sourceImage = new Image(); sourceImage.onload = () => { $('generateBtn').disabled = false; $('ratioBtn').disabled = false; generate(); }; sourceImage.src = e.target.result; };
  reader.readAsDataURL(file);
});

$('uploadZone').addEventListener('dragover', e => { e.preventDefault(); e.currentTarget.style.borderColor = '#e95737'; });
$('uploadZone').addEventListener('dragleave', e => e.currentTarget.style.borderColor = '');
$('uploadZone').addEventListener('drop', e => { e.preventDefault(); e.currentTarget.style.borderColor = ''; const file = e.dataTransfer.files[0]; if (file?.type.startsWith('image/')) { const dt = new DataTransfer(); dt.items.add(file); fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change')); } });

$('generateBtn').addEventListener('click', generate);
['gridWidth','gridHeight','paletteScope','fitMode','removeBackground'].forEach(id => $(id).addEventListener('change', () => sourceImage && generate()));
$('ratioBtn').addEventListener('click', () => { if (!sourceImage) return; const w = +$('gridWidth').value || 30; $('gridHeight').value = Math.max(1, Math.min(160, Math.round(w * sourceImage.height / sourceImage.width))); generate(); });
$('artboard').addEventListener('wheel', event => {
  if (!latestGrid) return;
  event.preventDefault();
  previewZoom = Math.max(.35, Math.min(6, previewZoom * (event.deltaY < 0 ? 1.18 : .85)));
  render();
}, { passive: false });
canvas.addEventListener('click', event => {
  if (!latestGrid) return;
  const rect = canvas.getBoundingClientRect(), w = +$('gridWidth').value, h = +$('gridHeight').value;
  const x = Math.floor((event.clientX - rect.left) * (w + 1) / rect.width) - 1;
  const y = Math.floor((event.clientY - rect.top) * (h + 1) / rect.height) - 1;
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  selectedCellIndex = y * w + x;
  showPixelEditor(x, y);
});
$('applyPixelBtn').addEventListener('click', () => {
  if (selectedCellIndex === null) return;
  const color = getEditablePalette().find(item => item.id === $('pixelColorSelect').value);
  if (!color) return;
  latestGrid[selectedCellIndex] = color;
  render(); updateList();
  const w = +$('gridWidth').value;
  showPixelEditor(selectedCellIndex % w, Math.floor(selectedCellIndex / w));
});
$('closePixelBtn').addEventListener('click', () => { selectedCellIndex = null; $('pixelEditor').hidden = true; });

function closestColor(r, g, b, colors) {
  let best = colors[0], distance = Infinity;
  for (const c of colors) { const d = (r-c.rgb[0])**2 + (g-c.rgb[1])**2 + (b-c.rgb[2])**2; if (d < distance) { distance = d; best = c; } }
  return best;
}
function generate() {
  if (!palette.length) { $('fileName').textContent = '色卡仍在加载，请稍后再试'; return; }
  let w = Math.max(1, Math.min(160, +$('gridWidth').value || 30));
  let h = Math.max(1, Math.min(160, +$('gridHeight').value || 30));
  $('gridWidth').value = w; $('gridHeight').value = h;
  const raw = document.createElement('canvas'); raw.width = w; raw.height = h; const rctx = raw.getContext('2d', { willReadFrequently: true });
  const mode = $('fitMode').value, imageRatio = sourceImage.width/sourceImage.height, gridRatio = w/h;
  let sx=0, sy=0, sw=sourceImage.width, sh=sourceImage.height;
  if (mode === 'cover') { if (imageRatio > gridRatio) { sw = sourceImage.height * gridRatio; sx = (sourceImage.width-sw)/2; } else { sh = sourceImage.width / gridRatio; sy = (sourceImage.height-sh)/2; } rctx.drawImage(sourceImage,sx,sy,sw,sh,0,0,w,h); }
  else { rctx.fillStyle='#f7f3e7'; rctx.fillRect(0,0,w,h); const scale=Math.min(w/sourceImage.width,h/sourceImage.height), dw=sourceImage.width*scale,dh=sourceImage.height*scale; rctx.drawImage(sourceImage,(w-dw)/2,(h-dh)/2,dw,dh); }
  const data = rctx.getImageData(0,0,w,h).data;
  const background = $('removeBackground').checked ? getBackgroundMask(data, w, h) : null;
  const activePalette = getActivePalette();
  latestGrid = []; for (let i=0;i<data.length;i+=4) latestGrid.push(background?.[i / 4] ? NULL_COLOR : closestColor(data[i],data[i+1],data[i+2],activePalette));
  $('emptyState').style.display='none'; canvas.style.display='block'; $('downloadBtn').disabled=false; $('artTitle').textContent='你的拼豆图纸'; $('gridInfo').textContent=`${w} × ${h} 网格`;
  previewZoom = 1;
  render(); updateList();
}
function render() {
  if (!latestGrid) return;
  const w=+$('gridWidth').value, h=+$('gridHeight').value;
  // 放大时提升实际画布分辨率，而非拉伸已有像素，确保色号和网格保持清晰。
  const max = Math.min(6000, Math.max(1600, Math.round(1600 * previewZoom)));
  const cell=Math.max(4, Math.floor(max/Math.max(w + 1,h + 1))); canvas.width=(w + 1)*cell; canvas.height=(h + 1)*cell;
  drawGrid(ctx, w, h, cell, true);
  updateCanvasZoom();
}
function drawGrid(target, w, h, cell, showGrid) {
  target.imageSmoothingEnabled=false;
  const fullWidth = (w + 1) * cell, fullHeight = (h + 1) * cell;
  target.fillStyle = '#e2e1dc'; target.fillRect(0, 0, fullWidth, cell); target.fillRect(0, 0, cell, fullHeight);
  target.fillStyle = '#c9c8c2'; target.fillRect(0, 0, cell, cell);
  target.fillStyle = '#555a59'; target.font = `700 ${Math.max(4, Math.min(cell * .32, 18))}px DM Mono, monospace`;
  target.textAlign = 'center'; target.textBaseline = 'middle';
  for (let x = 0; x < w; x++) target.fillText(String(x + 1), (x + 1.5) * cell, cell / 2);
  for (let y = 0; y < h; y++) target.fillText(String(y + 1), cell / 2, (y + 1.5) * cell);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const color = latestGrid[y*w+x], px=(x + 1)*cell, py=(y + 1)*cell;
    target.fillStyle=color.hex; target.fillRect(px,py,cell,cell);
    target.fillStyle = readableText(color.rgb) ? '#1c2020' : '#ffffff';
    target.font = `700 ${Math.max(3, Math.min(cell * .34, color.id.length > 2 ? 18 : 20))}px DM Mono, monospace`;
    target.textAlign='center'; target.textBaseline='middle';
    target.fillText(color.id, px + cell/2, py + cell/2 + .5);
  }
  if (showGrid && cell>=6) { target.strokeStyle='rgba(255,255,255,.48)';target.lineWidth=Math.max(1,cell*.035);target.beginPath();for(let x=0;x<=w;x++){target.moveTo((x+1)*cell,cell);target.lineTo((x+1)*cell,fullHeight)}for(let y=0;y<=h;y++){target.moveTo(cell,(y+1)*cell);target.lineTo(fullWidth,(y+1)*cell)}target.stroke(); }
  // 每 5 格使用红色粗线分区，帮助按 5×5 小块摆放与核对。
  if (cell >= 3) {
    target.strokeStyle = '#dc3f32'; target.lineWidth = Math.max(1.5, cell * .055); target.beginPath();
    for (let x = 0; x <= w; x += 5) { target.moveTo((x + 1) * cell, cell); target.lineTo((x + 1) * cell, fullHeight); }
    for (let y = 0; y <= h; y += 5) { target.moveTo(cell, (y + 1) * cell); target.lineTo(fullWidth, (y + 1) * cell); }
    target.stroke();
  }
}
function updateCanvasZoom() {
  const board = $('artboard');
  const base = Math.min(1, (board.clientWidth - 50) / canvas.width, (board.clientHeight - 50) / canvas.height);
  canvas.style.width = `${Math.max(1, canvas.width * base * previewZoom)}px`;
  canvas.style.height = `${Math.max(1, canvas.height * base * previewZoom)}px`;
  $('gridInfo').textContent = `${$('gridWidth').value} × ${$('gridHeight').value} 网格 · ${Math.round(previewZoom * 100)}%`;
}
function readableText([r,g,b]) { return (r * 299 + g * 587 + b * 114) / 1000 > 145; }
function getActivePalette() {
  const standardSeries = new Set(['A','B','C','D','E','F','G','H','M']);
  return $('paletteScope').value === '221' ? palette.filter(color => standardSeries.has(color.series)) : palette;
}
function getEditablePalette() { return [NULL_COLOR, ...getActivePalette()]; }
function getBackgroundMask(data, width, height) {
  const edgeIndexes = [];
  for (let x = 0; x < width; x++) { edgeIndexes.push(x, (height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { edgeIndexes.push(y * width, y * width + width - 1); }
  const bins = new Map();
  edgeIndexes.forEach(index => {
    const offset = index * 4; if (data[offset + 3] < 20) return;
    const key = `${Math.floor(data[offset] / 32)}-${Math.floor(data[offset + 1] / 32)}-${Math.floor(data[offset + 2] / 32)}`;
    bins.set(key, (bins.get(key) || []).concat(index));
  });
  const samples = [...bins.values()].sort((a, b) => b.length - a.length)[0] || [];
  if (!samples.length) return new Array(width * height).fill(true);
  const base = samples.reduce((sum, index) => { const o = index * 4; sum[0] += data[o]; sum[1] += data[o + 1]; sum[2] += data[o + 2]; return sum; }, [0, 0, 0]).map(value => value / samples.length);
  const isSimilar = index => { const o = index * 4; if (data[o + 3] < 20) return true; return Math.hypot(data[o] - base[0], data[o + 1] - base[1], data[o + 2] - base[2]) < 56; };
  const mask = new Array(width * height).fill(false), queue = edgeIndexes.filter(isSimilar);
  queue.forEach(index => mask[index] = true);
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const index = queue[cursor], x = index % width, y = Math.floor(index / width);
    [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].forEach(([nextX, nextY]) => {
      if (nextX < 0 || nextY < 0 || nextX >= width || nextY >= height) return;
      const next = nextY * width + nextX;
      if (!mask[next] && isSimilar(next)) { mask[next] = true; queue.push(next); }
    });
  }
  return mask;
}
function showPixelEditor(x, y) {
  const color = latestGrid[selectedCellIndex], select = $('pixelColorSelect');
  $('selectedCell').textContent = `第 ${x + 1} 列 · 第 ${y + 1} 行`;
  $('selectedColorInfo').textContent = color.id === 'null' ? '当前：null · 背景空白' : `当前：${color.id} · ${color.hex.toUpperCase()}`;
  $('selectedSwatch').style.background = color.hex;
  select.innerHTML = getEditablePalette().map(item => `<option value="${item.id}" ${item.id === color.id ? 'selected' : ''}>${item.id === 'null' ? 'null · 背景空白' : `${item.id} · ${item.hex.toUpperCase()}`}</option>`).join('');
  $('pixelEditor').hidden = false;
}
function updateList() {
  const items = getUsageItems();
  const beadItems = items.filter(({ c }) => c.id !== 'null');
  $('totalBeads').textContent=beadItems.reduce((total, item) => total + item.count, 0); $('usedColors').textContent=beadItems.length;
  $('paletteList').innerHTML=items.map(({c,count})=>`<div class="palette-item"><i class="swatch" style="background:${c.hex}"></i><div><div class="color-name">${c.name}</div><div class="color-code">${c.id === 'null' ? '色号 null · 不放置拼豆' : `色号 ${c.id} · ${c.hex.toUpperCase()}`}</div></div><div class="bead-number">${count}<small> ${c.id === 'null' ? '格' : '颗'}</small></div></div>`).join('');
}
function getUsageItems() {
  const counts = new Map();
  latestGrid.forEach(color => counts.set(color.id, (counts.get(color.id) || 0) + 1));
  return [...counts.entries()].map(([id, count]) => ({ c: latestGrid.find(color => color.id === id), count })).sort((a, b) => b.count - a.count);
}
$('downloadBtn').addEventListener('click', () => {
  const w = +$('gridWidth').value, h = +$('gridHeight').value;
  const cell = Math.max(36, Math.min(96, Math.floor(Math.sqrt(36000000 / (w * h)))));
  const items = getUsageItems(), gridWidth = (w + 1) * cell, gridHeight = (h + 1) * cell;
  const margin = Math.max(32, Math.round(cell * .55)), width = gridWidth + margin * 2;
  const topMargin = Math.max(86, margin * 2);
  const columns = Math.max(2, Math.min(5, Math.floor(gridWidth / Math.max(260, cell * 3.2))));
  const rowHeight = Math.max(50, Math.round(cell * .72)), headerHeight = Math.max(70, Math.round(cell * 1.05));
  const footerHeight = headerHeight + Math.ceil(items.length / columns) * rowHeight + Math.max(24, Math.round(cell * .35));
  const exportCanvas = document.createElement('canvas'); exportCanvas.width = width; exportCanvas.height = topMargin + gridHeight + footerHeight + margin;
  const exportContext = exportCanvas.getContext('2d');
  exportContext.fillStyle = '#fffefa'; exportContext.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
  drawExportLogo(exportContext, margin, topMargin);
  exportContext.save(); exportContext.translate(margin, topMargin); drawGrid(exportContext, w, h, cell, true); exportContext.restore();
  drawMaterialList(exportContext, items, width, topMargin + gridHeight, footerHeight, columns, headerHeight, rowHeight, cell, margin);
  exportCanvas.toBlob(blob => {
    if (!blob) return;
    const link=document.createElement('a'), url=URL.createObjectURL(blob);
    link.download=`拼豆图纸_${w}x${h}_${cell}px每格.png`; link.href=url; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
});
function drawExportLogo(target, x, topSpace) {
  const y = topSpace / 2;
  target.textAlign = 'left'; target.textBaseline = 'middle';
  target.fillStyle = '#e95737'; target.beginPath(); target.arc(x + 12, y, 12, 0, Math.PI * 2); target.fill();
  target.fillStyle = '#fffefa'; target.font = '700 17px sans-serif'; target.textAlign = 'center'; target.fillText('●', x + 12, y + .5);
  target.textAlign = 'left'; target.fillStyle = '#202325'; target.font = '800 30px Noto Sans SC, sans-serif'; target.fillText('豆格', x + 33, y);
  target.fillStyle = '#777b7a'; target.font = '500 13px DM Mono, monospace'; target.fillText('BEAD GRID', x + 100, y + 1);
}
function drawMaterialList(target, items, width, top, height, columns, headerHeight, rowHeight, cell, margin) {
  const side = margin + Math.max(24, Math.round(cell * .35)), columnWidth = (width - side * 2) / columns;
  const beadItems = items.filter(({ c }) => c.id !== 'null');
  const beadCount = latestGrid.filter(color => color.id !== 'null').length;
  target.strokeStyle = '#d8d4c9'; target.lineWidth = Math.max(2, cell * .025);
  target.beginPath(); target.moveTo(margin, top); target.lineTo(width - margin, top); target.stroke();
  target.fillStyle = '#202325'; target.textAlign = 'left'; target.textBaseline = 'middle';
  target.font = `700 ${Math.max(22, Math.round(cell * .43))}px Noto Sans SC, sans-serif`;
  target.fillText('拼豆用料清单', side, top + headerHeight * .42);
  target.fillStyle = '#767a79'; target.font = `500 ${Math.max(15, Math.round(cell * .24))}px DM Mono, monospace`;
  target.fillText(`共 ${beadCount} 颗 · ${beadItems.length} 种颜色`, side, top + headerHeight * .73);
  items.forEach(({ c, count }, index) => {
    const column = index % columns, row = Math.floor(index / columns);
    const x = side + column * columnWidth, y = top + headerHeight + row * rowHeight + rowHeight / 2;
    const radius = Math.max(10, Math.round(cell * .18));
    target.beginPath(); target.fillStyle = c.hex; target.arc(x + radius, y, radius, 0, Math.PI * 2); target.fill();
    target.strokeStyle = 'rgba(0,0,0,.18)'; target.lineWidth = 1; target.stroke();
    target.fillStyle = '#202325'; target.font = `700 ${Math.max(16, Math.round(cell * .28))}px DM Mono, monospace`;
    target.fillText(c.id, x + radius * 2 + 10, y - Math.max(8, cell * .12));
    target.fillStyle = '#6e7271'; target.font = `500 ${Math.max(12, Math.round(cell * .2))}px DM Mono, monospace`;
    target.fillText(c.id === 'null' ? `背景空白  ·  ${count} 格` : `${c.hex.toUpperCase()}  ·  ${count} 颗`, x + radius * 2 + 10, y + Math.max(10, cell * .14));
  });
}
