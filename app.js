if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);

const DB_NAME = 'LotoDB_V7_1_Dual'; 
let db, cacheCSV1 = [], cacheCSV2 = [], allDataCache = [], chartInstance = null, currentHighlight = null;
let activeDataset = 'csv1'; // 'csv1', 'csv2', 'both'
let activeTableTab = 'csv1';
let activeAnalysisTab = 'csv1';

const initDB = () => {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = (e) => {
            let db = e.target.result;
            if (!db.objectStoreNames.contains('sorteos_csv1')) db.createObjectStore('sorteos_csv1', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('sorteos_csv2')) db.createObjectStore('sorteos_csv2', { keyPath: 'id' });
        };
        req.onsuccess = (e) => { db = e.target.result; resolve(); };
        req.onerror = (e) => reject(e.target.error);
    });
};

function showView(viewId) {
    document.querySelectorAll('main > div').forEach(el => el.classList.add('hidden'));
    document.getElementById(`view-${viewId}`).classList.remove('hidden');
    if(viewId === 'historial') window.toggleHighlight(null);
}

const safeSet = (id, html) => { let el = document.getElementById(id); if(el) el.innerHTML = html; };

function normalizarSorteo(horaStr) {
    let normalized = horaStr.toLowerCase().replace(/[^a-z0-9:]/g, ''); // "10:00am", "2:00pm", "9:00pm"
    if (normalized.includes('10') || normalized.includes('11')) {
        return "11:00 AM";
    } else if (normalized.includes('2') || normalized.includes('3') || normalized.includes('14') || normalized.includes('15')) {
        return "3:00 PM";
    } else if (normalized.includes('9') || normalized.includes('21')) {
        return "9:00 PM";
    }
    return "9:00 PM"; // fallback
}

async function attemptAutoLoad() {
    let check1 = new Promise((resolve) => {
        db.transaction('sorteos_csv1', 'readonly').objectStore('sorteos_csv1').count().onsuccess = (e) => resolve(e.target.result);
    });
    let check2 = new Promise((resolve) => {
        db.transaction('sorteos_csv2', 'readonly').objectStore('sorteos_csv2').count().onsuccess = (e) => resolve(e.target.result);
    });
    
    let count1 = await check1;
    let count2 = await check2;
    
    if (count1 === 0) {
        try {
            let res = await fetch('loteria_archivo_diaria_honduras_2026-06-02.csv');
            if (res.ok) await procesarCSV(await res.text(), 'sorteos_csv1', true);
        } catch(e) { console.error("Error auto-loading CSV1:", e); }
    }
    if (count2 === 0) {
        try {
            let res = await fetch('historial_completo_diaria.csv');
            if (res.ok) await procesarCSV(await res.text(), 'sorteos_csv2', true);
        } catch(e) { console.error("Error auto-loading CSV2:", e); }
    }
    
    await loadDataFromDB();
}

document.getElementById('csvFileInput').addEventListener('change', e => {
    if(e.target.files[0]) {
        let r = new FileReader();
        let targetStore = activeDataset === 'csv2' ? 'sorteos_csv2' : 'sorteos_csv1';
        r.onload = async ev => await procesarCSV(ev.target.result, targetStore, false);
        r.readAsText(e.target.files[0]);
    }
});

document.getElementById('jsonFileInput').addEventListener('change', e => {
    if(e.target.files[0]) {
        let r = new FileReader();
        r.onload = async ev => {
            try {
                let data = JSON.parse(ev.target.result);
                let targetStore = activeDataset === 'csv2' ? 'sorteos_csv2' : 'sorteos_csv1';
                await guardarDatosMasivos(data, targetStore);
                alert(`¡JSON Cargado! ${data.length} registros.`);
            } catch(err) {
                alert("Error leyendo JSON");
            }
        };
        r.readAsText(e.target.files[0]);
    }
});

async function guardarDatosMasivos(dataArray, storeName) {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear(); dataArray.forEach(item => store.put(item));
    tx.oncomplete = () => loadDataFromDB();
}

async function procesarCSV(csvText, storeName, silent = false) {
    const rows = csvText.split(/\n(?=(?:(?:[^"]*"){2})*[^"]*$)/);
    let data = [];
    if (rows.length === 0) return;
    
    const header = rows[0].toLowerCase();
    let isHistorialCompleto = header.includes('numero sorteado') || header.includes('multiplicador');
    
    for (let i = 1; i < rows.length; i++) {
        if (!rows[i].trim()) continue;
        const cols = rows[i].split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/);
        
        if (isHistorialCompleto) {
            if (cols.length >= 3) {
                let fechaStr = cols[0].replace(/"/g, '').trim();
                let horaStr = cols[1].replace(/"/g, '').trim();
                let numVal = parseInt(cols[2].replace(/"/g, '').trim(), 10);
                if (isNaN(numVal)) continue;
                
                let sorteoStr = normalizarSorteo(horaStr);
                let hp = sorteoStr.includes('11') ? 11 : (sorteoStr.includes('3') ? 15 : 21);
                data.push({
                    id: `historial_${fechaStr}_${sorteoStr.replace(/[\s:]/g, '')}`,
                    fecha: fechaStr,
                    sorteo: sorteoStr,
                    numero: numVal,
                    timestamp: new Date(fechaStr+"T00:00:00").getTime() + (hp * 3600000)
                });
            }
        } else {
            if (cols.length >= 5) {
                let idStr = cols[0].replace(/"/g, '').trim();
                let fechaStr = cols[1].replace(/"/g, '').trim();
                let sorteoStrRaw = cols[3].replace(/"/g, '').trim();
                let numVal = parseInt(cols[4].replace(/"/g, '').trim(), 10);
                if (isNaN(numVal)) continue;
                
                let sorteoStr = normalizarSorteo(sorteoStrRaw);
                let hp = sorteoStr.includes('11') ? 11 : (sorteoStr.includes('3') ? 15 : 21);
                data.push({
                    id: idStr || `diaria_${fechaStr}_${sorteoStr.replace(/[\s:]/g, '')}`,
                    fecha: fechaStr,
                    sorteo: sorteoStr,
                    numero: numVal,
                    timestamp: new Date(fechaStr+"T00:00:00").getTime() + (hp * 3600000)
                });
            }
        }
    }
    data.sort((a, b) => a.timestamp - b.timestamp);
    await guardarDatosMasivos(data, storeName);
    if(!silent) alert(`¡Cargado! ${data.length} procesados.`);
}

window.exportarJSON = () => {
    if(allDataCache.length===0) return alert("Sin datos");
    let a = document.createElement('a'); a.setAttribute("href", "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(allDataCache)));
    a.setAttribute("download", `LotoStats_${new Date().toISOString().split('T')[0]}.json`); a.click();
};

window.mostrarModalAgregar = () => { document.getElementById('modal-agregar').classList.remove('hidden'); document.getElementById('in-fecha').value = new Date().toISOString().split('T')[0]; };
window.ocultarModalAgregar = () => document.getElementById('modal-agregar').classList.add('hidden');

window.guardarSorteoManual = () => {
    let f = document.getElementById('in-fecha').value, s = document.getElementById('in-sorteo').value, n = document.getElementById('in-numero').value;
    if(!f || !s || n==="") return alert("Completa los campos");
    let hp = s.includes('11') ? 11 : (s.includes('3') ? 15 : 21), ts = new Date(f+"T00:00:00").getTime() + (hp * 3600000);
    
    let storeName = activeDataset === 'csv2' ? 'sorteos_csv2' : 'sorteos_csv1';
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put({ id: `manual_${f}_${Date.now()}`, fecha: f, sorteo: s, numero: parseInt(n,10), timestamp: ts });
    tx.oncomplete = () => { ocultarModalAgregar(); loadDataFromDB(); };
};

async function loadDataFromDB() {
    const tx = db.transaction(['sorteos_csv1', 'sorteos_csv2'], 'readonly');
    let req1 = tx.objectStore('sorteos_csv1').getAll();
    req1.onsuccess = (e) => {
        cacheCSV1 = e.target.result.sort((a, b) => a.timestamp - b.timestamp);
    };
    let req2 = tx.objectStore('sorteos_csv2').getAll();
    req2.onsuccess = (e) => {
        cacheCSV2 = e.target.result.sort((a, b) => a.timestamp - b.timestamp);
    };
    tx.oncomplete = () => {
        aplicarDatasetActivo();
    };
}

function aplicarDatasetActivo() {
    if (activeDataset === 'csv1') {
        allDataCache = cacheCSV1;
        document.getElementById('tableTabsContainer')?.classList.add('hidden');
        document.getElementById('analysisTabsContainer')?.classList.add('hidden');
        document.getElementById('comparison-embudo-panel')?.classList.add('hidden');
    } else if (activeDataset === 'csv2') {
        allDataCache = cacheCSV2;
        document.getElementById('tableTabsContainer')?.classList.add('hidden');
        document.getElementById('analysisTabsContainer')?.classList.add('hidden');
        document.getElementById('comparison-embudo-panel')?.classList.add('hidden');
    } else {
        // 'both'
        allDataCache = activeTableTab === 'csv2' ? cacheCSV2 : cacheCSV1;
        document.getElementById('tableTabsContainer')?.classList.remove('hidden');
        document.getElementById('analysisTabsContainer')?.classList.remove('hidden');
        document.getElementById('comparison-embudo-panel')?.classList.remove('hidden');
    }
    actualizarDashboard();
    actualizarTabla();
    if (window.lastGlobalIndex !== undefined) {
        let currentSource = activeDataset === 'both' ? activeAnalysisTab : activeDataset;
        verAnalisisDeDataset(currentSource, window.lastGlobalIndex);
    }
}

window.switchDataset = function(value) {
    activeDataset = value;
    aplicarDatasetActivo();
};

window.switchTableTab = function(tab) {
    activeTableTab = tab;
    let btn1 = document.getElementById('tabBtn-csv1');
    let btn2 = document.getElementById('tabBtn-csv2');
    if (btn1 && btn2) {
        if (tab === 'csv1') {
            btn1.className = "flex-1 text-center py-2 rounded-lg text-xs font-black bg-blue-600 text-white";
            btn2.className = "flex-1 text-center py-2 rounded-lg text-xs font-black text-slate-400 hover:text-slate-200";
        } else {
            btn2.className = "flex-1 text-center py-2 rounded-lg text-xs font-black bg-blue-600 text-white";
            btn1.className = "flex-1 text-center py-2 rounded-lg text-xs font-black text-slate-400 hover:text-slate-200";
        }
    }
    aplicarDatasetActivo();
};

window.switchAnalysisTab = function(source) {
    activeAnalysisTab = source;
    let btn1 = document.getElementById('analysisTabBtn-csv1');
    let btn2 = document.getElementById('analysisTabBtn-csv2');
    if (btn1 && btn2) {
        if (source === 'csv1') {
            btn1.className = "flex-1 text-center py-2 rounded-lg text-xs font-black bg-blue-600 text-white";
            btn2.className = "flex-1 text-center py-2 rounded-lg text-xs font-black text-slate-400 hover:text-slate-200";
        } else {
            btn2.className = "flex-1 text-center py-2 rounded-lg text-xs font-black bg-blue-600 text-white";
            btn1.className = "flex-1 text-center py-2 rounded-lg text-xs font-black text-slate-400 hover:text-slate-200";
        }
    }
    
    let currentDraw = (window.lastDatasetSource === 'csv2' ? cacheCSV2 : cacheCSV1)[window.lastGlobalIndex];
    if (currentDraw) {
        let targetData = source === 'csv2' ? cacheCSV2 : cacheCSV1;
        let matchIdx = targetData.findIndex(d => d.fecha === currentDraw.fecha && d.sorteo === currentDraw.sorteo);
        if (matchIdx === -1) {
            let closestIdx = 0;
            let minDiff = Infinity;
            let targetTime = currentDraw.timestamp;
            for (let i = 0; i < targetData.length; i++) {
                let diff = Math.abs(targetData[i].timestamp - targetTime);
                if (diff < minDiff) {
                    minDiff = diff;
                    closestIdx = i;
                }
            }
            matchIdx = closestIdx;
        }
        window.lastDatasetSource = source;
        window.lastGlobalIndex = matchIdx;
        verAnalisisDeDataset(source, matchIdx);
    }
};

window.verAnalisisDeDataset = function(source, index) {
    let targetData = source === 'csv2' ? cacheCSV2 : cacheCSV1;
    if (index < 0 || index >= targetData.length) return;
    
    window.lastDatasetSource = source;
    window.lastGlobalIndex = index;
    allDataCache = targetData;
    
    verAnalisis(index);
};

const factorial = (n) => (n <= 1) ? 1 : n * factorial(n - 1);
const poisson = (k, lambda) => (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
const getDiaSemana = (fStr) => ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'][new Date(fStr + "T12:00:00").getDay()];

window.updateRisk = () => {
    let slider = document.getElementById('risk-slider'); if(!slider) return;
    let k = 70 * (slider.value / 100), m = Math.floor(70 - k);
    safeSet('risk-val', `${slider.value}%`); safeSet('risk-margin', `${k.toFixed(1)} Q`); safeSet('risk-max-nums', m);
    let el = document.getElementById('risk-max-nums'); if(el) el.className = m >= 21 ? 'text-white' : 'text-red-400';
    if(window.lastPoolCisne && window.lastBlacklist) {
        window.renderCobertura(21, window.lastPoolCisne, window.lastBlacklist);
    }
}

window.toggleHighlight = (num) => {
    const els = document.querySelectorAll('.highlightable');
    if (num === null || currentHighlight === num) {
        currentHighlight = null; els.forEach(el => el.classList.remove('laser-focus', 'laser-dim'));
    } else {
        currentHighlight = num;
        els.forEach(el => {
            if (parseInt(el.getAttribute('data-num')) === num) { el.classList.remove('laser-dim'); el.classList.add('laser-focus'); }
            else { el.classList.remove('laser-focus'); el.classList.add('laser-dim'); }
        });
    }
};

function actualizarDashboard() {
    const ctx = document.getElementById('mainChart');
    if (!ctx) return;
    
    if (activeDataset !== 'both') {
        if (allDataCache.length === 0) return;
        safeSet('stat-total', allDataCache.length);
        let frecs = new Array(100).fill(0), sum = 0;
        allDataCache.forEach(d => { frecs[d.numero]++; sum += d.numero; });
        safeSet('stat-hot', frecs.indexOf(Math.max(...frecs)).toString().padStart(2, '0'));
        safeSet('stat-cold', frecs.indexOf(Math.min(...frecs.filter(f=>f>0))).toString().padStart(2, '0'));
        safeSet('stat-avg', (sum / allDataCache.length).toFixed(1));
        
        if (chartInstance) chartInstance.destroy();
        chartInstance = new Chart(ctx.getContext('2d'), {
            type: 'line',
            data: {
                labels: Array.from({length: 100}, (_,i)=>i),
                datasets: [{
                    label: activeDataset === 'csv1' ? 'Archivo 1 (Reciente)' : 'Archivo 2 (Completo)',
                    data: frecs,
                    borderColor: '#3b82f6',
                    tension: 0.3,
                    fill: true,
                    backgroundColor: 'rgba(59, 130, 246, 0.2)'
                }]
            },
            options: {
                scales: { x: { display: false } },
                plugins: { legend: { display: true, labels: { color: '#94a3b8' } } }
            }
        });
    } else {
        if (cacheCSV1.length === 0 && cacheCSV2.length === 0) return;
        
        let frecs1 = new Array(100).fill(0), sum1 = 0;
        cacheCSV1.forEach(d => { frecs1[d.numero]++; sum1 += d.numero; });
        let hot1 = frecs1.indexOf(Math.max(...frecs1)).toString().padStart(2, '0');
        let cold1 = frecs1.indexOf(Math.min(...frecs1.filter(f=>f>0))).toString().padStart(2, '0');
        let avg1 = cacheCSV1.length ? (sum1 / cacheCSV1.length).toFixed(1) : '-';
        
        let frecs2 = new Array(100).fill(0), sum2 = 0;
        cacheCSV2.forEach(d => { frecs2[d.numero]++; sum2 += d.numero; });
        let hot2 = frecs2.indexOf(Math.max(...frecs2)).toString().padStart(2, '0');
        let cold2 = frecs2.indexOf(Math.min(...frecs2.filter(f=>f>0))).toString().padStart(2, '0');
        let avg2 = cacheCSV2.length ? (sum2 / cacheCSV2.length).toFixed(1) : '-';
        
        safeSet('stat-total', `<span class="text-blue-400">${cacheCSV1.length}</span> <span class="text-slate-500">/</span> <span class="text-purple-400">${cacheCSV2.length}</span>`);
        safeSet('stat-hot', `<span class="text-red-400">${hot1}</span> <span class="text-slate-500">/</span> <span class="text-fuchsia-400">${hot2}</span>`);
        safeSet('stat-cold', `<span class="text-blue-300">${cold1}</span> <span class="text-slate-500">/</span> <span class="text-indigo-300">${cold2}</span>`);
        safeSet('stat-avg', `<span class="text-green-400">${avg1}</span> <span class="text-slate-500">/</span> <span class="text-teal-400">${avg2}</span>`);
        
        if (chartInstance) chartInstance.destroy();
        chartInstance = new Chart(ctx.getContext('2d'), {
            type: 'line',
            data: {
                labels: Array.from({length: 100}, (_,i)=>i),
                datasets: [
                    {
                        label: 'Archivo 1 (Reciente)',
                        data: frecs1,
                        borderColor: '#3b82f6',
                        tension: 0.3,
                        fill: false
                    },
                    {
                        label: 'Archivo 2 (Completo)',
                        data: frecs2,
                        borderColor: '#d946ef',
                        tension: 0.3,
                        fill: false
                    }
                ]
            },
            options: {
                scales: { x: { display: false } },
                plugins: { legend: { display: true, labels: { color: '#94a3b8' } } }
            }
        });
    }
}

function actualizarTabla() {
    const tbody = document.getElementById('tableBody'); if(!tbody) return;
    const tabsContainer = document.getElementById('tableTabsContainer');
    
    if (activeDataset === 'both') {
        if (tabsContainer) tabsContainer.classList.remove('hidden');
        let targetData = activeTableTab === 'csv2' ? cacheCSV2 : cacheCSV1;
        tbody.innerHTML = [...targetData].reverse().slice(0, 100).map(row => {
            return `<tr><td class="p-4 font-mono">${row.fecha}</td><td class="p-4 text-slate-400">${row.sorteo}</td><td class="p-4 text-xl font-black text-white">${row.numero.toString().padStart(2, '0')}</td><td class="p-4"><button onclick="verAnalisisDeDataset('${activeTableTab}', ${targetData.findIndex(d=>d.id===row.id)})" class="bg-blue-600 hover:bg-blue-500 text-xs px-3 py-2 rounded font-bold shadow">Analizar</button></td></tr>`;
        }).join('');
    } else {
        if (tabsContainer) tabsContainer.classList.add('hidden');
        tbody.innerHTML = [...allDataCache].reverse().slice(0, 100).map(row => {
            return `<tr><td class="p-4 font-mono">${row.fecha}</td><td class="p-4 text-slate-400">${row.sorteo}</td><td class="p-4 text-xl font-black text-white">${row.numero.toString().padStart(2, '0')}</td><td class="p-4"><button onclick="verAnalisisDeDataset('${activeDataset}', ${allDataCache.findIndex(d=>d.id===row.id)})" class="bg-blue-600 hover:bg-blue-500 text-xs px-3 py-2 rounded font-bold shadow">Analizar</button></td></tr>`;
        }).join('');
    }
}

function construirGrid(arr, containerId, targetNum) {
    const container = document.getElementById(containerId); if(!container) return;
    if(arr.length === 0) { container.innerHTML = '<span class="text-slate-500 italic text-sm">No hay datos suficientes.</span>'; return; }
    let dias = {};
    arr.forEach(d => {
        if (!dias[d.fecha]) dias[d.fecha] = { nombre: getDiaSemana(d.fecha), '11:00 AM': null, '3:00 PM': null, '9:00 PM': null };
        if (d.sorteo.includes('11')) dias[d.fecha]['11:00 AM'] = d; else if (d.sorteo.includes('3')) dias[d.fecha]['3:00 PM'] = d; else if (d.sorteo.includes('9')) dias[d.fecha]['9:00 PM'] = d;
    });
    container.innerHTML = Object.keys(dias).map(fecha => {
        let d = dias[fecha];
        const rS = (t, s) => {
            if(!s) return `<div class="draw-slot"><span class="slot-empty">-</span></div>`;
            let myElo = window.currentElos ? window.currentElos[s.numero] : 1000;
            return `<div class="draw-slot bg-slate-800 highlightable cursor-pointer hover:bg-slate-700" data-num="${s.numero}" onclick="toggleHighlight(${s.numero})" title="${s.sorteo}"><div class="slot-time">${t}</div><div class="slot-num ${s.numero===targetNum?'text-red-400 font-black':'text-white'}">${s.numero.toString().padStart(2,'0')}</div><div class="text-[0.55rem] text-slate-400 mt-1 leading-none opacity-70">E:${myElo}</div></div>`;
        };
        return `<div class="day-col"><div class="day-header">${d.nombre}<br>${fecha.slice(5)}</div>${rS('11a',d['11:00 AM'])}${rS('3p',d['3:00 PM'])}${rS('9p',d['9:00 PM'])}</div>`;
    }).join('');
}

function renderEmbudoUnificado(top21, arrReales, containerId, statsId, hitsId, rateId) {
    let statsDiv = document.getElementById(statsId), containerEl = document.getElementById(containerId);
    if(!containerEl) return;
    let hasFuture = arrReales && arrReales.length > 0;
    let numsReales = hasFuture ? [...new Set(arrReales.map(d => d.numero))] : [];
    let aciertos = 0;

    containerEl.innerHTML = top21.map((item, idx) => {
        let hit = numsReales.includes(item.n);
        if(hit) aciertos++;
        
        let bgClass = hit ? 'bg-green-900/60 border-green-400 shadow-[0_0_15px_rgba(74,222,128,0.5)]' : (containerId.includes('-2') ? 'bg-fuchsia-900/30 border-fuchsia-500/30' : 'bg-indigo-900/50 border-indigo-500/30');
        let numColor = hit ? 'text-green-300' : 'text-white';
        let icon = hit ? '✅' : `#${idx+1}`;

        return `<div class="${bgClass} border p-2 rounded-lg text-center highlightable cursor-pointer hover:scale-105 transition-all relative" data-num="${item.n}" onclick="toggleHighlight(${item.n})">
            <div class="text-xs font-bold mb-1 opacity-80">${icon}</div><div class="text-2xl font-black ${numColor}">${item.n.toString().padStart(2,'0')}</div><div class="text-[0.65rem] mt-1 tracking-widest min-h-[14px]">${item.tags}</div>
        </div>`;
    }).join('');

    if (hasFuture && statsDiv) {
        statsDiv.classList.remove('hidden');
        safeSet(hitsId, `${aciertos}<span class="text-lg opacity-75">/${arrReales.length}</span>`);
        let perc = ((aciertos / arrReales.length) * 100).toFixed(1);
        let cr = aciertos >= (arrReales.length>1?4:1) ? 'text-green-400' : (aciertos >= (arrReales.length>1?2:0) ? 'text-yellow-400' : 'text-red-400');
        if(arrReales.length===1 && aciertos===0) cr = 'text-red-400';
        let rateEl = document.getElementById(rateId); if(rateEl) { rateEl.className = `text-3xl font-black ${cr}`; rateEl.innerText = `${perc}%`; }
    } else if(statsDiv) statsDiv.classList.add('hidden');
}

function renderMacroMapas(globalIndex, poolCisneRef) {
    // 100 Sorteos
    let arr100S = allDataCache.slice(Math.max(0, globalIndex - 100), globalIndex);
    let freq100S = new Array(100).fill(0); arr100S.forEach(d => freq100S[d.numero]++);
    let aus100S = []; let noRep100S = [];
    for(let i=0; i<100; i++) {
        if(freq100S[i]===0) aus100S.push(i);
        if(freq100S[i]===1) noRep100S.push(i);
    }

    let htmlS = '', diasS = {};
    arr100S.forEach(d => {
        if (!diasS[d.fecha]) diasS[d.fecha] = { nombre: getDiaSemana(d.fecha), '11:00 AM': null, '3:00 PM': null, '9:00 PM': null };
        if (d.sorteo.includes('11')) diasS[d.fecha]['11:00 AM'] = d; else if (d.sorteo.includes('3')) diasS[d.fecha]['3:00 PM'] = d; else if (d.sorteo.includes('9')) diasS[d.fecha]['9:00 PM'] = d;
    });
    Object.keys(diasS).forEach(fecha => {
        htmlS += `<div class="day-col"><div class="day-header">${diasS[fecha].nombre}<br>${fecha.slice(5)}</div>`;
        const rS = (t, s) => {
            if(!s) return `<div class="draw-slot"><span class="slot-empty">-</span></div>`;
            let myElo = window.currentElos ? window.currentElos[s.numero] : 1000;
            return `<div class="draw-slot ${freq100S[s.numero]>1?'bg-orange-900/60 border border-orange-500/50':'bg-slate-800'} highlightable cursor-pointer hover:opacity-80" data-num="${s.numero}" onclick="toggleHighlight(${s.numero})" title="${s.sorteo}"><div class="slot-time">${t}</div><div class="slot-num ${freq100S[s.numero]>1?'text-orange-300 font-bold':'text-slate-300'}">${s.numero.toString().padStart(2,'0')}</div><div class="text-[0.55rem] text-slate-400 mt-1 leading-none opacity-70">E:${myElo}</div></div>`;
        };
        htmlS += rS('11a',diasS[fecha]['11:00 AM']) + rS('3p',diasS[fecha]['3:00 PM']) + rS('9p',diasS[fecha]['9:00 PM']) + `</div>`;
    });
    safeSet('grid-100-draws', htmlS || '<span class="text-slate-500">Sin datos.</span>');
    safeSet('ausentes-100-draws', aus100S.length ? aus100S.map(n=>`<span class="bg-fuchsia-900/60 border border-fuchsia-400 text-fuchsia-300 px-2 py-0.5 rounded shadow highlightable cursor-pointer hover:scale-110" data-num="${n}" onclick="toggleHighlight(${n})">${n.toString().padStart(2,'0')}</span>`).join('') : '<span class="text-green-500">¡Ninguno!</span>');
    safeSet('norepetidos-100-draws', noRep100S.length ? noRep100S.map(n=>`<span class="bg-indigo-900/60 border border-indigo-400 text-indigo-300 px-2 py-0.5 rounded shadow highlightable cursor-pointer hover:scale-110" data-num="${n}" onclick="toggleHighlight(${n})">${n.toString().padStart(2,'0')}</span>`).join('') : '<span class="text-slate-500">Ninguno</span>');

    // 100 Dias
    let arr100D = [], uD = new Set();
    for(let i=globalIndex-1; i>=0; i--) { uD.add(allDataCache[i].fecha); if(uD.size>100) break; arr100D.push(allDataCache[i]); }
    arr100D.reverse();
    let f11=new Array(100).fill(0), f15=new Array(100).fill(0), f21=new Array(100).fill(0), fG=new Array(100).fill(0);
    arr100D.forEach(d => { fG[d.numero]++; if(d.sorteo.includes('11')) f11[d.numero]++; else if(d.sorteo.includes('3')) f15[d.numero]++; else if(d.sorteo.includes('9')) f21[d.numero]++; });
    let aus100D = []; let noRep100D = [];
    for(let i=0; i<100; i++) {
        if(fG[i]===0) aus100D.push(i);
        if(fG[i]===1) noRep100D.push(i);
    }

    let htmlD = '', diasD = {};
    arr100D.forEach(d => {
        if (!diasD[d.fecha]) diasD[d.fecha] = { nombre: getDiaSemana(d.fecha), '11:00 AM': null, '3:00 PM': null, '9:00 PM': null };
        if (d.sorteo.includes('11')) diasD[d.fecha]['11:00 AM'] = d; else if (d.sorteo.includes('3')) diasD[d.fecha]['3:00 PM'] = d; else if (d.sorteo.includes('9')) diasD[d.fecha]['9:00 PM'] = d;
    });
    Object.keys(diasD).forEach(fecha => {
        htmlD += `<div class="day-col"><div class="day-header">${diasD[fecha].nombre}<br>${fecha.slice(5)}</div>`;
        const rS = (t, s, fArr, cC, tC) => {
            if(!s) return `<div class="draw-slot"><span class="slot-empty">-</span></div>`;
            let myElo = window.currentElos ? window.currentElos[s.numero] : 1000;
            return `<div class="draw-slot ${fArr[s.numero]>1?cC:'bg-slate-800'} highlightable cursor-pointer hover:opacity-80" data-num="${s.numero}" onclick="toggleHighlight(${s.numero})" title="${s.sorteo}"><div class="slot-time">${t}</div><div class="slot-num ${fArr[s.numero]>1?tC+' font-bold':'text-slate-300'}">${s.numero.toString().padStart(2,'0')}</div><div class="text-[0.55rem] text-slate-400 mt-1 leading-none opacity-70">E:${myElo}</div></div>`;
        };
        htmlD += rS('11a',diasD[fecha]['11:00 AM'],f11,'bg-blue-900/60 border border-blue-500/50','text-blue-300') + rS('3p',diasD[fecha]['3:00 PM'],f15,'bg-emerald-900/60 border border-emerald-500/50','text-emerald-300') + rS('9p',diasD[fecha]['9:00 PM'],f21,'bg-purple-900/60 border border-purple-500/50','text-purple-300') + `</div>`;
    });
    safeSet('grid-100-days', htmlD || '<span class="text-slate-500">Sin datos.</span>');
    safeSet('ausentes-100-days', aus100D.length ? aus100D.map(n=>`<span class="bg-fuchsia-900/60 border border-fuchsia-400 text-fuchsia-300 px-2 py-0.5 rounded shadow highlightable cursor-pointer hover:scale-110" data-num="${n}" onclick="toggleHighlight(${n})">${n.toString().padStart(2,'0')}</span>`).join('') : '<span class="text-green-500">¡Ninguno!</span>');
    safeSet('norepetidos-100-days', noRep100D.length ? noRep100D.map(n=>`<span class="bg-indigo-900/60 border border-indigo-400 text-indigo-300 px-2 py-0.5 rounded shadow highlightable cursor-pointer hover:scale-110" data-num="${n}" onclick="toggleHighlight(${n})">${n.toString().padStart(2,'0')}</span>`).join('') : '<span class="text-slate-500">Ninguno</span>');

    // Cargar el pool de Cisnes separando Tiers
    poolCisneRef.ausentes = [...new Set([...aus100S, ...aus100D])];
    poolCisneRef.unicos = [...new Set([...noRep100S, ...noRep100D])];
}

window.renderCobertura = function(numEnEmbudo, poolCisne, blacklist) {
    let maxNums = parseInt(document.getElementById('risk-max-nums')?.innerText || 28);
    let margen = maxNums - numEnEmbudo;
    let container = document.getElementById('cobertura-container');
    if (!container) return;
    safeSet('cobertura-margen', Math.max(0, margen));

    let ausentesSet = new Set(poolCisne.ausentes);
    let unicosSet = new Set(poolCisne.unicos);
    let allValid = [...new Set([...ausentesSet, ...unicosSet])].filter(n => !blacklist.has(n));

    // PRIORIDAD ABSOLUTA V7.1
    allValid.sort((a, b) => {
        let aIsAus = ausentesSet.has(a);
        let bIsAus = ausentesSet.has(b);
        if (aIsAus && !bIsAus) return -1;
        if (!aIsAus && bIsAus) return 1;
        return (window.currentElos[b] || 1000) - (window.currentElos[a] || 1000);
    });

    let html = '';
    if (allValid.length === 0) {
        html = '<p class="text-slate-500 text-sm col-span-full">No hay Cisnes Negros viables que cumplan los filtros.</p>';
    } else {
        html = allValid.slice(0, Math.max(14, margen + 7)).map((n, i) => {
            let inBudget = i < Math.max(0, margen);
            let myElo = window.currentElos[n] || 1000;
            let isAbs = ausentesSet.has(n);
            
            let bg = inBudget ? 'bg-slate-900 border-slate-500 hover:bg-slate-800 shadow' : 'bg-slate-950 border-slate-800 opacity-50 grayscale hover:grayscale-0 hover:opacity-100';
            let txt = inBudget ? (isAbs ? 'text-fuchsia-400' : 'text-slate-300') : 'text-slate-600';
            let badge = inBudget ? (isAbs ? '🧊 ABS' : '⏳ ÚNICO') : 'Fuera de Ppto.';

            return `
            <div class="${bg} border p-2 rounded-lg text-center highlightable cursor-pointer transition-all" data-num="${n}" onclick="toggleHighlight(${n})">
                <div class="text-[0.55rem] text-slate-400 font-bold mb-1">${badge}</div>
                <div class="text-2xl font-black ${txt}">${n.toString().padStart(2,'0')}</div>
                <div class="text-[0.65rem] text-amber-500/70 mt-1 font-mono tracking-widest">E:${myElo}</div>
            </div>
            `;
        }).join('');
    }
    container.innerHTML = html;
};

// ====================================================
// 7. MOTOR ALGORITMICO CENTRAL (V7.1 - NUEVAS REGLAS)
// ====================================================
const getTop21ForIndex = (anchorIdx) => {
    if(anchorIdx >= allDataCache.length) return [];
    let tRow = allDataCache[anchorIdx];
    
    // 100 Sorteos anteriores para base estadística
    let arr100S = allDataCache.slice(Math.max(0, anchorIdx - 99), anchorIdx + 1); 
    let freq100S = new Array(100).fill(0); arr100S.forEach(d => freq100S[d.numero]++);
    
    // Gaps precisos hasta el ancla
    let lastIdx = new Array(100).fill(-1);
    let gapsArrays = new Array(100).fill().map(()=>[]);
    for(let i=0; i<=anchorIdx; i++) {
        let n = allDataCache[i].numero;
        if(lastIdx[n] !== -1) gapsArrays[n].push(i - lastIdx[n]);
        lastIdx[n] = i;
    }
    let cGap = new Array(100).fill(0);
    for(let i=0; i<100; i++) cGap[i] = lastIdx[i] !== -1 ? anchorIdx - lastIdx[i] : 999;

    // Jaladores históricos
    let jH = new Array(100).fill(0);
    for(let i=0; i < anchorIdx; i++) {
        if(allDataCache[i].numero === tRow.numero) {
            for(let j=1; j<=3 && (i+j) <= anchorIdx; j++) jH[allDataCache[i+j].numero]++;
        }
    }
    
    let trd = [(tRow.numero+25)%100, (tRow.numero+50)%100, (tRow.numero+75)%100];
    let fP = tRow.fecha.split('-');
    let cc = ((fP[2].split('').reduce((a,b)=>a+parseInt(b),0)%9||9) + (fP[1].split('').reduce((a,b)=>a+parseInt(b),0)%9||9) + (fP[0].split('').reduce((a,b)=>a+parseInt(b),0)%9||9))%9||9;

    let scores = [];
    for(let num=0; num<100; num++) {
        let pts=0, tags=[];

        // A. REGLA 1: Ausentes Totales (Cisnes)
        if (freq100S[num] === 0) {
            pts += 40; tags.push('🧊');
        }

        // B. REGLA 2: Frecuencia 1 y Maduros (> 7 días = aprox 21 sorteos)
        if (freq100S[num] === 1) {
            if (cGap[num] >= 21) { pts += 35; tags.push('⏳'); } 
            else { pts += 10; }
        }

        // C. REGLA 3: Calientes en su punto de mediana
        if (freq100S[num] >= 2) {
            let myGaps = [...gapsArrays[num]].sort((a,b)=>a-b);
            let median = myGaps.length > 0 ? myGaps[Math.floor(myGaps.length/2)] : 999;
            if (cGap[num] >= median && cGap[num] < median * 2) { pts += 25; tags.push('🔥'); }
            else if (cGap[num] < Math.max(3, median/2)) { pts -= 10; } // Salió hace muy poco
        }

        // D. Jaladores
        if (jH[num] > 0) { pts += (jH[num] * 8); if(jH[num] >= 2) tags.push('🧲'); }

        // E. Base (Geometrica y Cruz)
        if (trd.includes(num)) { pts+=5; }
        if (num.toString().includes(cc.toString())) { pts+=2; }
        
        // F. Penalizaciones Estrictas
        if (cGap[num] === 0) pts -= 40; // No repetir el número que acabamos de usar como ancla
        if (cGap[num] === 1) pts -= 20; // Salió en el sorteo anterior

        // G. Desempate con Elo
        let myElo = window.currentElos ? window.currentElos[num] : 1000;
        pts += (myElo / 1000); 

        scores.push({n:num, score:pts, tags:tags.slice(0,3).join('')});
    }
    return scores.sort((a,b)=>b.score-a.score).slice(0,21);
};


// ====================================================
// 8. AUDITORÍA MAESTRA (UI Y SINCRONIZACIÓN)
// ====================================================
window.verAnalisis = function(globalIndex) {
    showView('analisis');
    window.toggleHighlight(null);

    // SISTEMA ELO
    window.currentElos = new Array(100).fill(1000);
    let arr100E = allDataCache.slice(Math.max(0, globalIndex - 100), globalIndex);
    arr100E.forEach(d => window.currentElos[d.numero] += 15);
    for(let n=0; n<100; n++) {
        let lastFound = -1;
        for(let i=globalIndex-1; i>=0; i--) { if(allDataCache[i].numero === n) { lastFound = i; break; } }
        if(lastFound !== -1) { let gap = (globalIndex - 1) - lastFound; window.currentElos[n] -= (gap * 2); } 
        else { window.currentElos[n] -= 300; }
        window.currentElos[n] = Math.round(window.currentElos[n]);
    }

    const row = allDataCache[globalIndex];
    const targetNum = row.numero;
    safeSet('focus-number', targetNum.toString().padStart(2, '0'));
    safeSet('focus-meta', `🗓️ ${row.fecha} | ⏰ ${row.sorteo}`);

    window.lastTargetNum = targetNum;

    let btnPrev = document.getElementById('btn-prev-draw'), btnNext = document.getElementById('btn-next-draw');
    if(btnPrev) { btnPrev.onclick = () => { if(globalIndex > 0) verAnalisis(globalIndex - 1); }; btnPrev.style.opacity = globalIndex === 0 ? '0.3' : '1'; btnPrev.disabled = globalIndex === 0; }
    if(btnNext) { btnNext.onclick = () => { if(globalIndex < allDataCache.length - 1) verAnalisis(globalIndex + 1); }; btnNext.style.opacity = globalIndex === allDataCache.length - 1 ? '0.3' : '1'; btnNext.disabled = globalIndex === allDataCache.length - 1; }

    let arrAntes = allDataCache.slice(Math.max(0, globalIndex - 21), globalIndex);
    let arrDespues = allDataCache.slice(globalIndex + 1, globalIndex + 22);
    construirGrid(arrAntes, 'grid-antes', targetNum);
    construirGrid(arrDespues, 'grid-despues', targetNum);

    let poolCisne = { ausentes: [], unicos: [] };
    renderMacroMapas(globalIndex, poolCisne);
    window.lastPoolCisne = poolCisne; 

    let gaps = [], lIdx = -1;
    for (let i = 0; i <= globalIndex; i++) { if (allDataCache[i].numero === targetNum) { if (lIdx !== -1) gaps.push(i - lIdx); lIdx = i; } }
    if (gaps.length > 2) {
        let s = [...gaps].sort((a,b) => a - b);
        safeSet('an-gap-q1', s[Math.floor(s.length * 0.25)]); safeSet('an-dia-q1', `~ ${(s[Math.floor(s.length * 0.25)]/3).toFixed(1)} días`);
        safeSet('an-gap-q2', s[Math.floor(s.length * 0.50)]); safeSet('an-dia-q2', `~ ${(s[Math.floor(s.length * 0.50)]/3).toFixed(1)} días`);
        safeSet('an-gap-q3', s[Math.floor(s.length * 0.75)]); safeSet('an-dia-q3', `~ ${(s[Math.floor(s.length * 0.75)]/3).toFixed(1)} días`);
        safeSet('an-gap-max', s[s.length - 1]); safeSet('an-dia-max', `~ ${(s[s.length - 1]/3).toFixed(1)} días`);
    }

    let sc = [];
    for(let n=0; n<100; n++) {
        let ng=[], li=-1;
        for(let i=0; i<=globalIndex; i++) { if(allDataCache[i].numero===n) { if(li!==-1) ng.push(i-li); li=i; } }
        if(ng.length>2) { let q1=[...ng].sort((a,b)=>a-b)[Math.floor(ng.length*0.25)]; if(q1<21) sc.push({n, q1, f:ng.length}); }
    }
    sc.sort((a,b)=>a.q1-b.q1 || b.f-a.f);
    let top6SC = sc.slice(0,6);
    safeSet('an-short-cycle', top6SC.map(i => `<div class="bg-sky-900/40 border border-sky-500/50 p-2 rounded text-center w-16 shadow highlightable cursor-pointer hover:scale-105" data-num="${i.n}" onclick="toggleHighlight(${i.n})"><div class="text-xl font-black text-white">${i.n.toString().padStart(2,'0')}</div><div class="text-[0.6rem] text-sky-300 mt-1 leading-tight">Q1: ${i.q1}<br>${(i.q1/3).toFixed(1)}d</div></div>`).join(''));

    let fParts = row.fecha.split('-'), A = fParts[2].split('').reduce((a,b)=>a+parseInt(b),0)%9||9, B = fParts[1].split('').reduce((a,b)=>a+parseInt(b),0)%9||9, C = fParts[0].split('').reduce((a,b)=>a+parseInt(b),0)%9||9, Center = (A+B+C)%9||9, Right = (Center+A)%9||9; 
    safeSet('cruz-top', A); safeSet('cruz-left', B); safeSet('cruz-bot', C); safeSet('cruz-right', Right); safeSet('cruz-center', Center);

    const rB = (nums) => nums.map(n => `<span class="bg-pink-900 text-white font-bold px-2 py-1 rounded text-sm shadow highlightable cursor-pointer hover:scale-110" data-num="${n}" onclick="toggleHighlight(${n})">${n.toString().padStart(2,'0')}</span>`).join('');
    const rBBlue = (nums) => nums.map(n => `<span class="bg-blue-800 border border-blue-400 text-white font-bold px-2 py-1 rounded text-sm shadow highlightable cursor-pointer hover:scale-110" data-num="${n}" onclick="toggleHighlight(${n})">${n.toString().padStart(2,'0')}</span>`).join('');
    
    let trad = [ (targetNum+25)%100, (targetNum+50)%100, (targetNum+75)%100 ];
    safeSet('an-jaladores-trad', rB(trad));
    let despuesArr = []; let antesArr = [];
    for(let i=0; i<globalIndex; i++) if(allDataCache[i].numero===targetNum) despuesArr.push(allDataCache[i+1].numero);
    for(let i=1; i<=globalIndex; i++) if(allDataCache[i].numero===targetNum) antesArr.push(allDataCache[i-1].numero);
    
    let sJ={}, sA={}; despuesArr.forEach(n=>sJ[n]=(sJ[n]||0)+1); antesArr.forEach(n=>sA[n]=(sA[n]||0)+1);
    let tj = Object.entries(sJ).sort((a,b)=>b[1]-a[1]).slice(0,3).map(x=>parseInt(x[0]));
    safeSet('an-jaladores-stat', rB(tj.length?tj:[0]));

    let tmA = Object.entries(sA).sort((a,b)=>b[1]-a[1]).slice(0,5).map(x=>parseInt(x[0]));
    let tmD = Object.entries(sJ).sort((a,b)=>b[1]-a[1]).slice(0,5).map(x=>parseInt(x[0]));
    safeSet('an-markov-antes', rBBlue(tmA.length?tmA:[0])); safeSet('an-markov-despues', rBBlue(tmD.length?tmD:[0]));

    safeSet('sp-3', (globalIndex<3)?'--':(allDataCache.slice(globalIndex-3,globalIndex).reduce((a,v)=>a+v.numero,0)%100).toString().padStart(2,'0'));
    safeSet('sp-5', (globalIndex<5)?'--':(allDataCache.slice(globalIndex-5,globalIndex).reduce((a,v)=>a+v.numero,0)%100).toString().padStart(2,'0'));

    let l100 = (gaps.length/globalIndex)*100||1;
    safeSet('an-poi-1', (poisson(1,l100)*100).toFixed(1)+'%'); safeSet('an-poi-2', (poisson(2,l100)*100).toFixed(1)+'%'); safeSet('an-poi-3', ((1-(poisson(0,l100)+poisson(1,l100)+poisson(2,l100)))*100).toFixed(1)+'%');

    safeSet('an-rep-next', (arrDespues.length>0&&arrDespues[0].numero===targetNum)?'SÍ 🔥':'No');
    safeSet('an-rep-day', arrDespues.slice(0,3).some(d=>d.numero===targetNum)?'SÍ 🔥':'No');
    safeSet('an-rep-week', arrDespues.some(d=>d.numero===targetNum)?'SÍ 🔥':'No');

    let nS = targetNum.toString().padStart(2, '0');
    safeSet('an-desc-d', nS[0]); safeSet('an-desc-u', nS[1]); safeSet('an-desc-suma', parseInt(nS[0])+parseInt(nS[1])); safeSet('an-desc-reves', nS[1]+nS[0]);
    safeSet('an-patron-par', targetNum%2===0?'Par':'Impar'); safeSet('an-patron-alto', targetNum>=50?'Alto (50-99)':'Bajo (00-49)');

    let sldr = document.getElementById('risk-slider'); if(sldr) { sldr.value=60; window.updateRisk(); }

    // RENDER EMBUDOS
    let top21Base = getTop21ForIndex(globalIndex);
    safeSet('lbl-current-seed', `Semilla: ${allDataCache[globalIndex].numero.toString().padStart(2,'0')}`);
    renderEmbudoUnificado(top21Base, arrDespues, 'embudo-container-1', 'embudo-stats-1', 'embudo-hits-1', 'embudo-rate-1');
    
    let top21Futuro = getTop21ForIndex(globalIndex + 1);
    if (top21Futuro.length > 0) {
        let nxt = allDataCache[globalIndex + 1];
        safeSet('lbl-next-draw', `${nxt.numero.toString().padStart(2,'0')} (${nxt.fecha})`);
        safeSet('lbl-next-seed', `Semilla: ${nxt.numero.toString().padStart(2,'0')}`);
        let arrDespuesFuturo = allDataCache.slice(globalIndex + 2, globalIndex + 23);
        renderEmbudoUnificado(top21Futuro, arrDespuesFuturo, 'embudo-container-2', 'embudo-stats-2', 'embudo-hits-2', 'embudo-rate-2');
    } else {
        safeSet('lbl-next-draw', '--'); safeSet('lbl-next-seed', 'Semilla: --');
        safeSet('embudo-container-2', '<div class="col-span-full text-slate-500 italic">No hay datos del siguiente sorteo.</div>');
        document.getElementById('embudo-stats-2')?.classList.add('hidden');
    }

    // LISTA NEGRA: Evita que el Hedger compre números que ya te sugirió el sistema
    let blacklist = new Set([
        targetNum,
        ...top21Base.map(x=>x.n),
        ...top21Futuro.map(x=>x.n),
        ...top6SC.map(x=>x.n),
        ...trad, ...tj, ...tmA, ...tmD
    ]);
    window.lastBlacklist = blacklist;
    window.renderCobertura(21, poolCisne, blacklist);
    
    if (activeDataset === 'both') {
        renderCompPanel(row);
    }
};

function renderCompPanel(currentDraw) {
    let panel = document.getElementById('comparison-embudo-panel');
    if (!panel) return;
    
    let idx1 = cacheCSV1.findIndex(d => d.fecha === currentDraw.fecha && d.sorteo === currentDraw.sorteo);
    let idx2 = cacheCSV2.findIndex(d => d.fecha === currentDraw.fecha && d.sorteo === currentDraw.sorteo);
    
    let top21_1 = [];
    let top21_2 = [];
    let origCache = allDataCache;
    
    if (idx1 !== -1) {
        allDataCache = cacheCSV1;
        top21_1 = getTop21ForIndex(idx1);
    }
    if (idx2 !== -1) {
        allDataCache = cacheCSV2;
        top21_2 = getTop21ForIndex(idx2);
    }
    
    allDataCache = origCache;
    
    let container1 = document.getElementById('comp-embudo-csv1');
    if (container1) {
        if (top21_1.length === 0) {
            container1.innerHTML = '<span class="text-slate-500 italic text-xs">No hay datos para esta fecha en Archivo 1.</span>';
        } else {
            container1.innerHTML = top21_1.map((item, idx) => {
                return `<div class="bg-indigo-900/50 border border-indigo-500/30 p-2 rounded-lg text-center highlightable cursor-pointer transition-all" data-num="${item.n}" onclick="toggleHighlight(${item.n})">
                    <div class="text-[0.65rem] font-bold mb-1 text-blue-300">#${idx+1}</div>
                    <div class="text-xl font-black text-white">${item.n.toString().padStart(2,'0')}</div>
                </div>`;
            }).join('');
        }
    }
    
    let container2 = document.getElementById('comp-embudo-csv2');
    if (container2) {
        if (top21_2.length === 0) {
            container2.innerHTML = '<span class="text-slate-500 italic text-xs">No hay datos para esta fecha en Archivo 2.</span>';
        } else {
            container2.innerHTML = top21_2.map((item, idx) => {
                return `<div class="bg-indigo-900/50 border border-indigo-500/30 p-2 rounded-lg text-center highlightable cursor-pointer transition-all" data-num="${item.n}" onclick="toggleHighlight(${item.n})">
                    <div class="text-[0.65rem] font-bold mb-1 text-purple-300">#${idx+1}</div>
                    <div class="text-xl font-black text-white">${item.n.toString().padStart(2,'0')}</div>
                </div>`;
            }).join('');
        }
    }
    
    let set1 = new Set(top21_1.map(x => x.n));
    let matches = top21_2.filter(x => set1.has(x.n)).map(x => x.n);
    let matchEl = document.getElementById('comp-matches');
    if (matchEl) {
        if (matches.length === 0) {
            matchEl.className = "font-black text-red-400 text-sm";
            matchEl.innerText = "Ninguno";
        } else {
            matchEl.className = "font-black text-green-400 text-sm";
            matchEl.innerHTML = matches.map(n => `<span class="bg-green-900 border border-green-500/50 text-green-300 px-2 py-1 rounded mx-1 text-base font-black inline-block">${n.toString().padStart(2,'0')}</span>`).join('');
            
            matches.forEach(n => {
                document.querySelectorAll(`#comp-embudo-csv1 [data-num="${n}"], #comp-embudo-csv2 [data-num="${n}"]`).forEach(el => {
                    el.className = "bg-green-950/80 border-green-400 shadow-[0_0_15px_rgba(74,222,128,0.5)] border p-2 rounded-lg text-center highlightable cursor-pointer hover:scale-105 transition-all";
                });
            });
        }
    }
}

initDB().then(() => { loadDataFromDB().then(attemptAutoLoad); }).catch(console.error);