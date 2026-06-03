// ====================================================
// 1. INICIALIZACIÓN Y AUTO-CARGA
// ====================================================
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);

const DB_NAME = 'LotoDB_V5_5'; 
let db;
let allDataCache = [];
let chartInstance = null;
let currentHighlight = null; // Variable Global para Laser Focus

const initDB = () => {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = (e) => {
            if (!e.target.result.objectStoreNames.contains('sorteos')) {
                e.target.result.createObjectStore('sorteos', { keyPath: 'id' });
            }
        };
        request.onsuccess = (e) => { db = e.target.result; resolve(); };
        request.onerror = (e) => reject(e.target.error);
    });
};

function showView(viewId) {
    document.querySelectorAll('main > div').forEach(el => el.classList.add('hidden'));
    document.getElementById(`view-${viewId}`).classList.remove('hidden');
    if(viewId === 'historial') window.toggleHighlight(null); // Reset highlight al salir
}

const safeSet = (id, htmlContent) => {
    let el = document.getElementById(id);
    if(el) el.innerHTML = htmlContent;
};

async function attemptAutoLoad() {
    if (allDataCache.length > 0) return; 
    try {
        let res = await fetch('backup.json');
        if (res.ok) {
            let data = await res.json();
            await guardarDatosMasivos(data);
            return;
        }
    } catch(e) {}
    try {
        let res = await fetch('data.csv');
        if (res.ok) {
            let text = await res.text();
            await procesarCSV(text, true); 
        }
    } catch(e) {}
}

document.getElementById('csvFileInput').addEventListener('change', function(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async event => await procesarCSV(event.target.result, false);
    reader.readAsText(file);
});

document.getElementById('jsonFileInput').addEventListener('change', function(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async event => {
        try {
            const data = JSON.parse(event.target.result);
            await guardarDatosMasivos(data);
            alert(`¡JSON Cargado! ${data.length} registros restaurados.`);
        } catch(err) { alert("Error leyendo JSON"); }
    };
    reader.readAsText(file);
});

async function guardarDatosMasivos(dataArray) {
    const tx = db.transaction('sorteos', 'readwrite');
    const store = tx.objectStore('sorteos');
    store.clear();
    dataArray.forEach(item => store.put(item));
    tx.oncomplete = () => loadDataFromDB();
}

async function procesarCSV(csvText, silent = false) {
    const rows = csvText.split(/\n(?=(?:(?:[^"]*"){2})*[^"]*$)/);
    let data = [];
    for (let i = 1; i < rows.length; i++) {
        if (!rows[i].trim()) continue;
        const cols = rows[i].split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/);
        if (cols.length >= 5) {
            let fechaStr = cols[1].replace(/"/g, '');
            let sorteoStr = cols[3].replace(/"/g, '');
            let numVal = parseInt(cols[4].replace(/"/g, ''), 10);
            if (isNaN(numVal)) continue;

            let horaPeso = sorteoStr.includes('11') ? 11 : (sorteoStr.includes('3') ? 15 : 21);
            let ts = new Date(fechaStr + "T00:00:00").getTime() + (horaPeso * 3600000);
            data.push({ id: cols[0].replace(/"/g, ''), fecha: fechaStr, sorteo: sorteoStr, numero: numVal, timestamp: ts });
        }
    }
    data.sort((a, b) => a.timestamp - b.timestamp);
    await guardarDatosMasivos(data);
    if(!silent) alert(`¡Cargado! ${data.length} sorteos procesados.`);
}

window.exportarJSON = function() {
    if(allDataCache.length === 0) return alert("No hay datos para exportar");
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(allDataCache));
    const dlAnchorElem = document.createElement('a');
    dlAnchorElem.setAttribute("href", dataStr);
    dlAnchorElem.setAttribute("download", `LotoStats_Backup_${new Date().toISOString().split('T')[0]}.json`);
    dlAnchorElem.click();
};

window.mostrarModalAgregar = () => {
    document.getElementById('modal-agregar').classList.remove('hidden');
    document.getElementById('in-fecha').value = new Date().toISOString().split('T')[0];
};
window.ocultarModalAgregar = () => document.getElementById('modal-agregar').classList.add('hidden');

window.guardarSorteoManual = function() {
    let fecha = document.getElementById('in-fecha').value;
    let sorteo = document.getElementById('in-sorteo').value;
    let numStr = document.getElementById('in-numero').value;
    if(!fecha || !sorteo || numStr === "") return alert("Completa todos los campos");
    let num = parseInt(numStr, 10);
    
    let horaPeso = sorteo.includes('11') ? 11 : (sorteo.includes('3') ? 15 : 21);
    let ts = new Date(fecha + "T00:00:00").getTime() + (horaPeso * 3600000);
    let id = `manual_${fecha}_${sorteo.replace(/\s/g,'')}_${Date.now()}`;
    let newItem = { id: id, fecha: fecha, sorteo: sorteo, numero: num, timestamp: ts };

    const tx = db.transaction('sorteos', 'readwrite');
    tx.objectStore('sorteos').put(newItem);
    tx.oncomplete = () => {
        ocultarModalAgregar();
        loadDataFromDB();
        alert("Sorteo agregado con éxito.");
    };
};

async function loadDataFromDB() {
    const tx = db.transaction('sorteos', 'readonly');
    const request = tx.objectStore('sorteos').getAll();
    request.onsuccess = () => {
        allDataCache = request.result.sort((a, b) => a.timestamp - b.timestamp);
        actualizarDashboard(); 
        actualizarTabla();
    };
}

// ====================================================
// 2. MATEMÁTICAS, ECONOMÍA Y LASER FOCUS
// ====================================================
const factorial = (n) => (n <= 1) ? 1 : n * factorial(n - 1);
const poisson = (k, lambda) => (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
const getDiaSemana = (fechaStr) => ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'][new Date(fechaStr + "T12:00:00").getDay()];

window.updateRisk = function() {
    let sliderEl = document.getElementById('risk-slider');
    if(!sliderEl) return;
    let margin = sliderEl.value;
    safeSet('risk-val', `${margin}%`);
    let prize = 70;
    let keepAmount = prize * (margin / 100);
    let maxSpend = Math.floor(prize - keepAmount);
    
    safeSet('risk-margin', `${keepAmount.toFixed(1)} Q`);
    safeSet('risk-max-nums', maxSpend);
    
    let el = document.getElementById('risk-max-nums');
    if(el) {
        let color = maxSpend >= 21 ? 'text-white' : 'text-red-400';
        el.className = `text-4xl font-black ${color}`;
    }
}

// FUNCION LASER FOCUS (El Buscador Global)
window.toggleHighlight = function(num) {
    const allHighlightables = document.querySelectorAll('.highlightable');
    
    if (num === null || currentHighlight === num) {
        // Apagar Láser
        currentHighlight = null;
        allHighlightables.forEach(el => {
            el.classList.remove('laser-focus', 'laser-dim');
        });
    } else {
        // Encender Láser
        currentHighlight = num;
        allHighlightables.forEach(el => {
            let elNum = parseInt(el.getAttribute('data-num'));
            if (elNum === num) {
                el.classList.remove('laser-dim');
                el.classList.add('laser-focus');
            } else {
                el.classList.remove('laser-focus');
                el.classList.add('laser-dim');
            }
        });
    }
};


// ====================================================
// 3. VISTAS DASHBOARD & TABLA
// ====================================================
function actualizarDashboard() {
    if (allDataCache.length === 0) return;
    safeSet('stat-total', allDataCache.length);
    let frecs = new Array(100).fill(0);
    let sumTotal = 0;
    allDataCache.forEach(d => { frecs[d.numero]++; sumTotal += d.numero; });
    
    safeSet('stat-hot', frecs.indexOf(Math.max(...frecs)).toString().padStart(2, '0'));
    safeSet('stat-cold', frecs.indexOf(Math.min(...frecs.filter(f=>f>0))).toString().padStart(2, '0'));
    safeSet('stat-avg', (sumTotal / allDataCache.length).toFixed(1));

    const ctx = document.getElementById('mainChart');
    if(ctx) {
        if(chartInstance) chartInstance.destroy();
        chartInstance = new Chart(ctx.getContext('2d'), {
            type: 'line', data: { labels: Array.from({length: 100}, (_,i)=>i), datasets: [{ data: frecs, borderColor: '#3b82f6', tension: 0.3, fill: true, backgroundColor: 'rgba(59, 130, 246, 0.2)' }] },
            options: { scales: { x: { display: false } }, plugins: { legend: { display: false } } }
        });
    }
}

function actualizarTabla() {
    const tbody = document.getElementById('tableBody');
    if(!tbody) return;
    tbody.innerHTML = '';
    [...allDataCache].reverse().slice(0, 100).forEach(row => {
        let realIndex = allDataCache.findIndex(d => d.id === row.id);
        let tr = document.createElement('tr');
        tr.innerHTML = `<td class="p-4 font-mono">${row.fecha}</td><td class="p-4 text-slate-400">${row.sorteo}</td><td class="p-4 text-xl font-black text-white">${row.numero.toString().padStart(2, '0')}</td><td class="p-4"><button onclick="verAnalisis(${realIndex})" class="bg-blue-600 hover:bg-blue-500 text-xs px-3 py-2 rounded font-bold shadow">Analizar</button></td>`;
        tbody.appendChild(tr);
    });
}

function construirGrid(arr, containerId, targetNum) {
    const container = document.getElementById(containerId);
    if(!container) return;
    container.innerHTML = '';
    if(arr.length === 0) { container.innerHTML = '<span class="text-slate-500 italic text-sm">No hay datos en este lapso de tiempo.</span>'; return; }
    
    let dias = {};
    arr.forEach(d => {
        if (!dias[d.fecha]) dias[d.fecha] = { nombre: getDiaSemana(d.fecha), '11:00 AM': null, '3:00 PM': null, '9:00 PM': null };
        if (d.sorteo.includes('11')) dias[d.fecha]['11:00 AM'] = d;
        else if (d.sorteo.includes('3')) dias[d.fecha]['3:00 PM'] = d;
        else if (d.sorteo.includes('9')) dias[d.fecha]['9:00 PM'] = d;
    });

    Object.keys(dias).forEach(fecha => {
        let diaObj = dias[fecha];
        let col = document.createElement('div');
        col.className = 'day-col';
        let header = `<div class="day-header">${diaObj.nombre}<br>${fecha.slice(5)}</div>`; 
        
        const renderSlot = (time, slotData) => {
            if(!slotData) return `<div class="draw-slot"><span class="slot-empty">-</span></div>`;
            let isTarget = slotData.numero === targetNum ? 'text-red-400 font-black' : 'text-white';
            return `<div class="draw-slot bg-slate-800 highlightable cursor-pointer hover:bg-slate-700" data-num="${slotData.numero}" onclick="toggleHighlight(${slotData.numero})" title="${slotData.sorteo}"><div class="slot-time">${time}</div><div class="slot-num ${isTarget}">${slotData.numero.toString().padStart(2,'0')}</div></div>`;
        };

        col.innerHTML = header + renderSlot('11a', diaObj['11:00 AM']) + renderSlot('3p', diaObj['3:00 PM']) + renderSlot('9p', diaObj['9:00 PM']);
        container.appendChild(col);
    });
}

// ====================================================
// 4. DOBLE EMBUDO PREDICTIVO
// ====================================================
function renderEmbudoUI(top21, arrReales, containerId, statsId, hitsId, rateId) {
    let statsDiv = document.getElementById(statsId);
    let containerEl = document.getElementById(containerId);
    if(!containerEl) return;

    if (arrReales && arrReales.length > 0) {
        if(statsDiv) statsDiv.classList.remove('hidden');
        let numerosRealesFuturos = [...new Set(arrReales.map(d => d.numero))];
        let aciertos = 0;
        
        containerEl.innerHTML = top21.map((item, idx) => {
            let hit = numerosRealesFuturos.includes(item.n);
            if(hit) aciertos++;
            let bgClass = hit ? 'bg-green-900/60 border-green-400 shadow-[0_0_15px_rgba(74,222,128,0.5)]' : (containerId.includes('-1') ? 'bg-teal-900/30 border-teal-500/30' : 'bg-indigo-900/50 border-indigo-500/30');
            let numColor = hit ? 'text-green-300' : 'text-white';
            return `
                <div class="${bgClass} border p-2 rounded-lg text-center highlightable cursor-pointer hover:scale-105" data-num="${item.n}" onclick="toggleHighlight(${item.n})">
                    <div class="text-xs text-indigo-300 font-bold mb-1">${hit?'✅':`#${idx+1}`}</div>
                    <div class="text-2xl font-black ${numColor}">${item.n.toString().padStart(2,'0')}</div>
                    <div class="text-[0.65rem] mt-1 tracking-widest min-h-[14px]">${item.tags}</div>
                </div>
            `;
        }).join('');

        safeSet(hitsId, `${aciertos}<span class="text-lg text-slate-400 opacity-75">/${arrReales.length}</span>`);
        let porcentaje = ((aciertos / arrReales.length) * 100).toFixed(1);
        let reqGood = arrReales.length > 1 ? 4 : 1; 
        let reqOk = arrReales.length > 1 ? 2 : 0;
        let colorRate = aciertos >= reqGood ? 'text-green-400' : (aciertos >= reqOk ? 'text-yellow-400' : 'text-red-400');
        if(arrReales.length === 1 && aciertos === 0) colorRate = 'text-red-400';

        let rateEl = document.getElementById(rateId);
        if(rateEl) {
            rateEl.className = `text-3xl font-black ${colorRate}`;
            rateEl.innerText = `${porcentaje}%`;
        }
    } else {
        if(statsDiv) statsDiv.classList.add('hidden');
        let bgDef = containerId.includes('-1') ? 'bg-teal-900/30 border-teal-500/30' : 'bg-indigo-900/50 border-indigo-500/30';
        containerEl.innerHTML = top21.map((item, idx) => `
            <div class="${bgDef} border p-2 rounded-lg text-center shadow highlightable cursor-pointer hover:scale-105" data-num="${item.n}" onclick="toggleHighlight(${item.n})">
                <div class="text-xs text-indigo-300 font-bold mb-1">#${idx+1}</div>
                <div class="text-2xl font-black text-white">${item.n.toString().padStart(2,'0')}</div>
                <div class="text-[0.65rem] mt-1 tracking-widest min-h-[14px]">${item.tags}</div>
            </div>
        `).join('');
    }
}

function procesarDobleEmbudo(globalIndex, arrDespues21) {
    let targetRow = allDataCache[globalIndex];
    let arrAntes21 = allDataCache.slice(Math.max(0, globalIndex - 21), globalIndex);
    
    let frecLocal = new Array(100).fill(0);
    arrAntes21.forEach(d => frecLocal[d.numero]++);

    let jaladoresHist = new Array(100).fill(0);
    for (let i = 0; i < globalIndex - 1; i++) {
        if (allDataCache[i].numero === targetRow.numero) {
            for(let j=1; j<=3 && (i+j) < globalIndex; j++) jaladoresHist[allDataCache[i+j].numero]++;
        }
    }

    let trad = [ (targetRow.numero + 25) % 100, (targetRow.numero + 50) % 100, (targetRow.numero + 75) % 100 ];
    let fParts = targetRow.fecha.split('-');
    let cruzCenter = ((fParts[2].split('').reduce((a,b)=>a+parseInt(b),0)%9||9) + (fParts[1].split('').reduce((a,b)=>a+parseInt(b),0)%9||9) + (fParts[0].split('').reduce((a,b)=>a+parseInt(b),0)%9||9)) % 9 || 9;

    let scores = [];
    for(let num = 0; num < 100; num++) {
        let pts = 0;
        let tags = [];

        if (frecLocal[num] > 0) { pts += frecLocal[num] * 6; if(frecLocal[num] >= 2) tags.push('🔥'); }
        if (jaladoresHist[num] > 0) { pts += jaladoresHist[num] * 12; if(jaladoresHist[num] >= 2) tags.push('🧲'); }
        if (trad.includes(num)) { pts += 15; tags.push('📐'); }
        if (num.toString().includes(cruzCenter.toString())) { pts += 5; tags.push('✝️'); }
        if (arrAntes21.length > 0 && arrAntes21[arrAntes21.length-1].numero === num) pts -= 20; 

        scores.push({ n: num, score: pts, tags: tags.slice(0, 3).join('') });
    }

    scores.sort((a,b) => b.score - a.score);
    let top21 = scores.slice(0, 21);

    renderEmbudoUI(top21, arrDespues21, 'embudo-container', 'embudo-stats', 'embudo-hits', 'embudo-rate');
    renderEmbudoUI(top21, arrDespues21.slice(0, 1), 'embudo-container-1', 'embudo-stats-1', 'embudo-hits-1', 'embudo-rate-1');
}

// ====================================================
// 5. MAPAS DE CALOR MACRO (100 Sorteos y 100 Días)
// ====================================================
function renderMacroDraws(globalIndex) {
    let arr = allDataCache.slice(Math.max(0, globalIndex - 100), globalIndex);
    let freq = new Array(100).fill(0);
    arr.forEach(d => freq[d.numero]++);
    
    let dias = {};
    arr.forEach(d => {
        if (!dias[d.fecha]) dias[d.fecha] = { nombre: getDiaSemana(d.fecha), '11:00 AM': null, '3:00 PM': null, '9:00 PM': null };
        if (d.sorteo.includes('11')) dias[d.fecha]['11:00 AM'] = d;
        else if (d.sorteo.includes('3')) dias[d.fecha]['3:00 PM'] = d;
        else if (d.sorteo.includes('9')) dias[d.fecha]['9:00 PM'] = d;
    });

    let html = '';
    Object.keys(dias).forEach(fecha => {
        let dObj = dias[fecha];
        html += `<div class="day-col"><div class="day-header">${dObj.nombre}<br>${fecha.slice(5)}</div>`;
        const rS = (time, sData) => {
            if(!sData) return `<div class="draw-slot"><span class="slot-empty">-</span></div>`;
            let bg = freq[sData.numero] > 1 ? 'bg-orange-900/60 border border-orange-500/50' : 'bg-slate-800';
            let tc = freq[sData.numero] > 1 ? 'text-orange-300 font-bold' : 'text-slate-300';
            return `<div class="draw-slot ${bg} highlightable cursor-pointer hover:opacity-80" data-num="${sData.numero}" onclick="toggleHighlight(${sData.numero})" title="${sData.sorteo}"><div class="slot-time">${time}</div><div class="slot-num ${tc}">${sData.numero.toString().padStart(2,'0')}</div></div>`;
        };
        html += rS('11a', dObj['11:00 AM']) + rS('3p', dObj['3:00 PM']) + rS('9p', dObj['9:00 PM']) + `</div>`;
    });
    safeSet('grid-100-draws', html || '<span class="text-slate-500 italic">No hay suficientes datos.</span>');

    let ausentes = [];
    for(let i=0; i<100; i++) if(freq[i]===0) ausentes.push(i.toString().padStart(2,'0'));
    safeSet('ausentes-100-draws', ausentes.length ? ausentes.map(n => `<span class="bg-slate-800 px-1 rounded">${n}</span>`).join('') : '<span class="text-green-500">¡Salieron todos!</span>');
}

function renderMacroDays(globalIndex) {
    let arr = [];
    let uniqueDays = new Set();
    for(let i = globalIndex - 1; i >= 0; i--) {
        uniqueDays.add(allDataCache[i].fecha);
        if(uniqueDays.size > 100) break;
        arr.push(allDataCache[i]);
    }
    arr.reverse();

    let f11 = new Array(100).fill(0);
    let f15 = new Array(100).fill(0);
    let f21 = new Array(100).fill(0);
    let fG = new Array(100).fill(0);

    arr.forEach(d => {
        fG[d.numero]++;
        if(d.sorteo.includes('11')) f11[d.numero]++;
        else if(d.sorteo.includes('3')) f15[d.numero]++;
        else if(d.sorteo.includes('9')) f21[d.numero]++;
    });

    let dias = {};
    arr.forEach(d => {
        if (!dias[d.fecha]) dias[d.fecha] = { nombre: getDiaSemana(d.fecha), '11:00 AM': null, '3:00 PM': null, '9:00 PM': null };
        if (d.sorteo.includes('11')) dias[d.fecha]['11:00 AM'] = d;
        else if (d.sorteo.includes('3')) dias[d.fecha]['3:00 PM'] = d;
        else if (d.sorteo.includes('9')) dias[d.fecha]['9:00 PM'] = d;
    });

    let html = '';
    Object.keys(dias).forEach(fecha => {
        let dObj = dias[fecha];
        html += `<div class="day-col"><div class="day-header">${dObj.nombre}<br>${fecha.slice(5)}</div>`;
        const rS = (time, sData, freqArr, colorClass, textClass) => {
            if(!sData) return `<div class="draw-slot"><span class="slot-empty">-</span></div>`;
            let isRep = freqArr[sData.numero] > 1;
            let bg = isRep ? colorClass : 'bg-slate-800';
            let tc = isRep ? `${textClass} font-bold` : 'text-slate-300';
            return `<div class="draw-slot ${bg} highlightable cursor-pointer hover:opacity-80" data-num="${sData.numero}" onclick="toggleHighlight(${sData.numero})" title="${sData.sorteo}"><div class="slot-time">${time}</div><div class="slot-num ${tc}">${sData.numero.toString().padStart(2,'0')}</div></div>`;
        };
        html += rS('11a', dObj['11:00 AM'], f11, 'bg-blue-900/60 border border-blue-500/50', 'text-blue-300') + 
                rS('3p', dObj['3:00 PM'], f15, 'bg-emerald-900/60 border border-emerald-500/50', 'text-emerald-300') + 
                rS('9p', dObj['9:00 PM'], f21, 'bg-purple-900/60 border border-purple-500/50', 'text-purple-300') + `</div>`;
    });
    safeSet('grid-100-days', html || '<span class="text-slate-500 italic">No hay suficientes datos.</span>');

    let ausentes = [];
    for(let i=0; i<100; i++) if(fG[i]===0) ausentes.push(i.toString().padStart(2,'0'));
    safeSet('ausentes-100-days', ausentes.length ? ausentes.map(n => `<span class="bg-slate-800 px-1 rounded">${n}</span>`).join('') : '<span class="text-green-500">¡Salieron todos!</span>');
}

// ====================================================
// 6. AUDITORÍA MAESTRA (EL NÚCLEO)
// ====================================================
window.verAnalisis = function(globalIndex) {
    showView('analisis');
    window.toggleHighlight(null); // Apaga el laser al cambiar de sorteo

    const row = allDataCache[globalIndex];
    const targetNum = row.numero;
    safeSet('focus-number', targetNum.toString().padStart(2, '0'));
    safeSet('focus-meta', `🗓️ ${row.fecha} | ⏰ ${row.sorteo}`);

    // NAVEGACIÓN
    let btnPrev = document.getElementById('btn-prev-draw');
    let btnNext = document.getElementById('btn-next-draw');
    if(btnPrev) {
        btnPrev.onclick = () => { if(globalIndex > 0) verAnalisis(globalIndex - 1); };
        btnPrev.style.opacity = globalIndex === 0 ? '0.3' : '1';
        btnPrev.disabled = globalIndex === 0;
    }
    if(btnNext) {
        btnNext.onclick = () => { if(globalIndex < allDataCache.length - 1) verAnalisis(globalIndex + 1); };
        btnNext.style.opacity = globalIndex === allDataCache.length - 1 ? '0.3' : '1';
        btnNext.disabled = globalIndex === allDataCache.length - 1;
    }

    let arrAntes = allDataCache.slice(Math.max(0, globalIndex - 21), globalIndex);
    let arrDespues = allDataCache.slice(globalIndex + 1, globalIndex + 22);
    construirGrid(arrAntes, 'grid-antes', targetNum);
    construirGrid(arrDespues, 'grid-despues', targetNum);

    // Gaps del Numero Actual
    let gaps = [], lastIdx = -1;
    for (let i = 0; i <= globalIndex; i++) {
        if (allDataCache[i].numero === targetNum) {
            if (lastIdx !== -1) gaps.push(i - lastIdx);
            lastIdx = i;
        }
    }
    const updateGap = (id, val) => {
        safeSet(`an-gap-${id}`, val === '-' ? '--' : val);
        safeSet(`an-dia-${id}`, val === '-' ? '--' : `~ ${(val/3).toFixed(1)} días`);
    };
    if (gaps.length > 2) {
        let s = [...gaps].sort((a,b) => a - b);
        updateGap('q1', s[Math.floor(s.length * 0.25)]);
        updateGap('q2', s[Math.floor(s.length * 0.50)]);
        updateGap('q3', s[Math.floor(s.length * 0.75)]);
        updateGap('max', s[s.length - 1]);
    } else { updateGap('q1','-'); updateGap('q2','-'); updateGap('q3','-'); updateGap('max','-'); }

    // LOS 6 EXTRA DE CICLO CORTO
    let shortCycleNums = [];
    for(let n=0; n<100; n++) {
        let nGaps = []; let lIdx = -1;
        for(let i=0; i<=globalIndex; i++) {
            if(allDataCache[i].numero === n) {
                if(lIdx !== -1) nGaps.push(i - lIdx);
                lIdx = i;
            }
        }
        if(nGaps.length > 2) {
            let sG = [...nGaps].sort((a,b)=>a-b);
            let q1 = sG[Math.floor(sG.length * 0.25)];
            if(q1 < 21) {
                shortCycleNums.push({num: n, q1: q1, freq: nGaps.length});
            }
        }
    }
    shortCycleNums.sort((a,b) => a.q1 - b.q1 || b.freq - a.freq); 
    let top6 = shortCycleNums.slice(0, 6);
    safeSet('an-short-cycle', top6.map(item => `
        <div class="bg-sky-900/40 border border-sky-500/50 p-2 rounded text-center w-16 shadow highlightable cursor-pointer hover:scale-105" data-num="${item.num}" onclick="toggleHighlight(${item.num})">
            <div class="text-xl font-black text-white">${item.num.toString().padStart(2,'0')}</div>
            <div class="text-[0.6rem] text-sky-300 mt-1 leading-tight">Q1: ${item.q1}<br>${(item.q1/3).toFixed(1)}d</div>
        </div>
    `).join(''));

    // Cruz Numerológica
    let fParts = row.fecha.split('-'); 
    let A = fParts[2].split('').reduce((a,b)=>a+parseInt(b),0)%9||9; 
    let B = fParts[1].split('').reduce((a,b)=>a+parseInt(b),0)%9||9; 
    let C = fParts[0].split('').reduce((a,b)=>a+parseInt(b),0)%9||9; 
    let Center = (A+B+C)%9||9; 
    let Right = (Center+A)%9||9; 
    safeSet('cruz-top', A); safeSet('cruz-left', B); safeSet('cruz-bot', C); safeSet('cruz-right', Right); safeSet('cruz-center', Center);

    // Jaladores & Markov (Calculados con el pasado)
    const rBBlue = (nums) => nums.map(n => `<span class="bg-blue-800 border border-blue-400 text-white font-bold px-2 py-1 rounded text-sm shadow highlightable cursor-pointer" data-num="${n}" onclick="toggleHighlight(${n})">${n.toString().padStart(2,'0')}</span>`).join('');
    
    let despuesArr = []; let antesArr = [];
    for (let i = 0; i <= globalIndex - 1; i++) {
        if (allDataCache[i].numero === targetNum) despuesArr.push(allDataCache[i+1].numero);
    }
    for (let i = 1; i <= globalIndex; i++) {
        if (allDataCache[i].numero === targetNum) antesArr.push(allDataCache[i-1].numero);
    }
    
    let statsJal = {}; despuesArr.forEach(n => statsJal[n] = (statsJal[n] || 0) + 1);
    let statsAntes = {}; antesArr.forEach(n => statsAntes[n] = (statsAntes[n] || 0) + 1);
    
    let topMarkovAntes = Object.entries(statsAntes).sort((a,b) => b[1] - a[1]).slice(0, 5).map(x => parseInt(x[0]));
    let topMarkovDespues = Object.entries(statsJal).sort((a,b) => b[1] - a[1]).slice(0, 5).map(x => parseInt(x[0]));
    safeSet('an-markov-antes', rBBlue(topMarkovAntes.length ? topMarkovAntes : [0]));
    safeSet('an-markov-despues', rBBlue(topMarkovDespues.length ? topMarkovDespues : [0]));

    let lambda100 = (gaps.length / globalIndex) * 100 || 1;
    safeSet('an-poi-1', (poisson(1, lambda100) * 100).toFixed(1) + '%');
    safeSet('an-poi-2', (poisson(2, lambda100) * 100).toFixed(1) + '%');
    safeSet('an-poi-3', ((1 - (poisson(0, lambda100) + poisson(1, lambda100) + poisson(2, lambda100))) * 100).toFixed(1) + '%');

    // Embudos y Macro
    procesarDobleEmbudo(globalIndex, arrDespues);
    renderMacroDraws(globalIndex);
    renderMacroDays(globalIndex);
};

initDB().then(() => {
    loadDataFromDB().then(attemptAutoLoad);
}).catch(console.error);