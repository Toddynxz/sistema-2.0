/* Editor de mapas do Arquivo Paranormal. Carregado depois do script principal. */
const MAP_TERRAIN_BY_CODE = Object.fromEntries(MAP_TERRAINS.map(terrain => [terrain.code, terrain]));

function mapRef(id = activeMapId) {
  return firebaseStore.collection('maps').doc(firebaseDocId(id));
}
function mapMemberRef(id = activeMapId, uidValue = cloudUser?.uid) {
  return mapRef(id).collection('members').doc(uidValue);
}
function userMapRef(id) {
  return firebaseStore.collection('users').doc(cloudUser.uid).collection('maps').doc(firebaseDocId(id));
}
function mapIsOwner() { return !!mapData && mapData.ownerUid === cloudUser?.uid; }
function mapCanEdit() { return mapIsOwner() || !!(mapData && mapJoined && mapData.playersCanEdit); }
function mapSnapshot() {
  if (!mapData) return {};
  return {
    title: mapData.title, description: mapData.description, width: mapData.width,
    height: mapData.height, tiles: mapData.tiles, objects: jsonCopy(mapData.objects || []),
    fog: mapData.fog, grid: !!mapData.grid, metersPerTile: Number(mapData.metersPerTile) || 1.5,
    playersCanEdit: !!mapData.playersCanEdit
  };
}
function mapDraftStorageKey(id = activeMapId) { return `arquivo-paranormal-map-draft:${cloudUser?.uid || 'local'}:${id}`; }
function mapKeepConflictDraft(state, baseRevision = mapBaseRevision) {
  mapConflictDraft = { ...jsonCopy(state), baseRevision, savedAt: new Date().toISOString() };
  try { localStorage.setItem(mapDraftStorageKey(), JSON.stringify(mapConflictDraft)); } catch (error) { console.warn('Não foi possível guardar o rascunho local', error); }
}
function mapRestoreConflictDraft(id, currentRevision) {
  try {
    const draft = JSON.parse(localStorage.getItem(mapDraftStorageKey(id)) || 'null');
    mapConflictDraft = draft;
    if (!draft || Number(draft.baseRevision) === Number(currentRevision) || draft.width !== mapData?.width || draft.height !== mapData?.height) {
      localStorage.removeItem(mapDraftStorageKey(id)); mapConflictDraft = null;
    }
  } catch { mapConflictDraft = null; }
}
function mapDiscardConflictDraft() {
  try { localStorage.removeItem(mapDraftStorageKey()); } catch {}
  mapConflictDraft = null; renderMapEditor();
}
function mapDownloadConflictDraft() {
  if (!mapConflictDraft) return;
  const { baseRevision, savedAt, ...state } = mapConflictDraft;
  const payload = { format: 'arquivo-paranormal-map-v1', ...state };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = 'rascunho-conflito-mapa.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function mapApplyConflictDraft() {
  if (!mapConflictDraft || !mapData || !mapCanEdit()) return;
  if (!confirm('Aplicar seu rascunho por cima da versão atual do mapa? As alterações atuais nessas áreas podem ser substituídas.')) return;
  const { title, description, width, height, tiles, objects, fog, grid, metersPerTile } = mapConflictDraft;
  if (width !== mapData.width || height !== mapData.height) { toast('O tamanho do mapa mudou. Baixe o rascunho JSON para recuperá-lo em outro mapa.'); return; }
  try { localStorage.removeItem(mapDraftStorageKey()); } catch {}
  mapConflictDraft = null; mapCommit({ title, description, width, height, tiles, objects, fog, grid, metersPerTile }); renderMapEditor();
  toast('Rascunho aplicado; salvando no mapa compartilhado.');
}
function stopMapListeners() {
  if (mapDocUnsub) mapDocUnsub();
  if (mapMembersUnsub) mapMembersUnsub();
  mapDocUnsub = mapMembersUnsub = null;
  mapMembers = [];
}
function mapSetUrl(id = '') {
  const url = new URL(location.href);
  if (id) url.searchParams.set('map', id); else url.searchParams.delete('map');
  history.replaceState({}, document.title, url.toString());
}
function closeActiveMapView() {
  if (mapStroke) mapFinishStroke();
  if (mapDirty && mapCanEdit()) void saveMapCloud();
  if (mapSaveTimer) clearTimeout(mapSaveTimer);
  stopMapListeners(); activeMapId = ''; mapData = null; mapJoined = false;
  mapLoading = false; mapError = ''; mapDirty = false; mapSaving = false; mapEditVersion = 0; mapConflictDraft = null;
  mapHistory = []; mapFuture = []; mapViewReady = false; mapSetUrl('');
}
function openMap(value) {
  let id = String(value || '').trim();
  try { const url = new URL(id); id = url.searchParams.get('map') || ''; } catch {}
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(id)) { toast('Link do mapa inválido. Confira o convite.'); return; }
  stopMapListeners(); activeMapId = id; mapData = null; mapJoined = false; mapLoading = false; mapEditVersion = 0; mapConflictDraft = null;
  mapError = ''; mapDirty = false; mapHistory = []; mapFuture = []; mapViewReady = false;
  db.activeAgent = null; db.activeCampaignId = null; db.activePage = 'maps'; mapSetUrl(id);
  save(); syncNav(); renderMaps();
}
async function loadMap(id) {
  if (mapLoading || !cloudUser || !firebaseStore) return;
  mapLoading = true; mapError = ''; renderMaps();
  try {
    const snap = await mapRef(id).get();
    if (activeMapId !== id) return;
    if (!snap.exists) { mapError = 'Este mapa foi apagado ou o link está incorreto.'; mapData = null; mapJoined = false; return; }
    mapData = { id: snap.id, ...snap.data() };
    mapData.objects = Array.isArray(mapData.objects) ? mapData.objects : [];
    const cells = Math.max(1, Number(mapData.width) || 1) * Math.max(1, Number(mapData.height) || 1);
    if (typeof mapData.tiles !== 'string' || mapData.tiles.length !== cells) mapData.tiles = 'g'.repeat(cells);
    if (typeof mapData.fog !== 'string' || mapData.fog.length !== cells) mapData.fog = '0'.repeat(cells);
    mapBaseRevision = Number(mapData.revision) || 0; mapEditVersion = 0; mapRestoreConflictDraft(id, mapBaseRevision);
    mapJoined = mapIsOwner();
    if (!mapJoined) mapJoined = (await mapMemberRef(id).get()).exists;
    if (mapJoined) attachMapListeners(id); else stopMapListeners();
    mapViewReady = false;
  } catch (error) {
    console.error('Falha ao abrir mapa', error);
    mapError = error?.code === 'permission-denied'
      ? 'O Firebase bloqueou este mapa. Publique as regras atualizadas de firestore.rules.'
      : (error?.message || 'Não foi possível carregar o mapa.');
  } finally {
    if (activeMapId === id) { mapLoading = false; renderMaps(); }
  }
}
function attachMapListeners(id) {
  stopMapListeners();
  const ref = mapRef(id);
  mapDocUnsub = ref.onSnapshot(snap => {
    if (activeMapId !== id) return;
    if (!snap.exists) {
      mapError = 'O mestre apagou este mapa.'; mapData = null; mapJoined = false;
      stopMapListeners(); renderMaps(); return;
    }
    const incoming = { id: snap.id, ...snap.data() };
    if (mapDirty && !mapSaving && Number(incoming.revision || 0) !== mapBaseRevision) {
      if (mapPointerDown) return;
      if (mapSaveTimer) clearTimeout(mapSaveTimer);
      mapKeepConflictDraft(mapCloudState(), mapBaseRevision);
      mapDirty = false; mapData = incoming; mapBaseRevision = Number(incoming.revision) || 0;
      toast('Outra edição foi salva primeiro. Seu rascunho ficou guardado neste navegador.');
      renderMaps(); return;
    }
    if (mapDirty || mapSaving) return;
    const titleChanged = mapData?.title !== incoming.title;
    mapData = incoming; mapData.objects = Array.isArray(mapData.objects) ? mapData.objects : [];
    mapBaseRevision = Number(mapData.revision) || 0;
    if (titleChanged) void userMapRef(id).set({ mapId: id, title: mapData.title || 'Mapa sem nome', ownerUid: mapData.ownerUid, access: mapIsOwner() ? 'mestre' : 'convidado', updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
    if (db.activePage === 'maps') renderMapEditor();
  }, error => {
    console.error('Falha ao sincronizar mapa', error);
    mapError = error?.code === 'permission-denied' ? 'Sem permissão para acompanhar este mapa. Publique firestore.rules.' : (error?.message || 'Falha na conexão do mapa.');
    renderMaps();
  });
  mapMembersUnsub = ref.collection('members').onSnapshot(snap => {
    mapMembers = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    if (db.activePage === 'maps' && mapData) renderMapEditor();
  }, error => console.warn('Não foi possível carregar os participantes do mapa', error));
}
function renderMaps() {
  const root = document.querySelector('#app');
  if (!activeMapId) { renderMapDashboard(); return; }
  if (mapLoading) { root.innerHTML = '<div class="map-shell"><section class="map-panel"><h1>Abrindo mapa…</h1><p class="map-hint">Carregando o mapa e verificando o convite.</p></section></div>'; return; }
  if (!mapData && !mapError) { void loadMap(activeMapId); return; }
  if (!mapData) {
    root.innerHTML = `<div class="map-shell"><button class="btn ghost" onclick="closeActiveMapView();renderMaps()">← Meus mapas</button><section class="map-panel"><h1>Mapa indisponível</h1><p class="map-hint">${esc(mapError || 'Não foi possível abrir este mapa.')}</p><button class="btn ghost" onclick="mapError='';void loadMap(activeMapId)">Tentar novamente</button></section></div>`;
    return;
  }
  if (!mapJoined) {
    root.innerHTML = `<div class="map-shell"><button class="btn ghost" onclick="closeActiveMapView();renderMaps()">← Meus mapas</button><section class="map-panel"><div class="eyebrow">Convite de mapa</div><h1>${esc(mapData.title || 'Mapa sem nome')}</h1><p class="map-hint">Criado por ${esc(mapData.ownerName || 'alguém da mesa')} · ${esc(mapData.width)} × ${esc(mapData.height)} células</p><p class="map-hint">Ao entrar, seu nome aparece na lista. Você poderá editar se o mestre liberar a construção compartilhada.</p><button class="btn" onclick="joinMap()">Entrar no mapa</button></section></div>`;
    return;
  }
  renderMapEditor();
}
function renderMapDashboard() {
  const root = document.querySelector('#app'), seq = ++mapIndexLoad;
  root.innerHTML = `<div class="map-shell"><div class="section-head"><div><div class="eyebrow">Mesa virtual · Mapas</div><h1>Construtor de mapas</h1><p class="hint">Pinte terrenos, monte cenários com dezenas de objetos, compartilhe por link e acompanhe mudanças ao vivo.</p></div></div><div class="map-intro-grid"><section class="map-panel"><div class="eyebrow">Novo projeto</div><h2>Comece um mapa do zero</h2><form class="map-create-form" onsubmit="event.preventDefault();createMap()"><label>Nome do mapa<input id="map-create-name" maxlength="80" placeholder="Ex.: Delegacia abandonada"></label><label>Largura em células<input id="map-create-width" type="number" min="10" max="100" value="32"></label><label>Altura em células<input id="map-create-height" type="number" min="10" max="80" value="24"></label><button class="btn" type="submit">＋ Criar mapa</button></form><p class="map-hint" style="margin-top:10px">12 terrenos, mais de 50 carimbos, névoa de guerra, desenho, desfazer/refazer e exportação PNG/JSON.</p></section><section class="map-panel"><div class="eyebrow">Convite</div><h2>Abrir mapa compartilhado</h2><form class="map-invite-form" onsubmit="event.preventDefault();openMap(document.querySelector('#map-invite-input').value)"><input id="map-invite-input" placeholder="Cole o link ou ID do mapa"><button class="btn ghost" type="submit">Abrir mapa</button></form><p class="map-hint" style="margin-top:10px">Entre com sua conta Google para participar. Mapas e fichas permanecem separados.</p></section></div><section class="map-panel"><div class="panel-title"><div><div class="eyebrow">Sua biblioteca</div><h2>Mapas salvos</h2></div><label class="btn ghost small" for="map-import-file">Importar backup JSON</label><input id="map-import-file" type="file" accept=".json,application/json" hidden onchange="importMapBackup(event)"></div><div class="map-library" id="map-library"><div class="map-empty">Carregando mapas…</div></div></section></div>`;
  if (!cloudUser || !firebaseStore) { const list = document.querySelector('#map-library'); if (list) list.innerHTML = '<div class="map-empty">Entre com Google para salvar seus mapas e participar dos convites.</div>'; return; }
  firebaseStore.collection('users').doc(cloudUser.uid).collection('maps').orderBy('updatedAt', 'desc').limit(60).get().then(async snap => {
    if (seq !== mapIndexLoad || activeMapId || db.activePage !== 'maps') return;
    const entries = await Promise.all(snap.docs.map(async doc => {
      try { const map = await mapRef(doc.id).get(); if (!map.exists) { void doc.ref.delete(); return null; } return { id: map.id, ...map.data(), access: doc.data().access || 'convidado' }; }
      catch { return { id: doc.id, title: doc.data().title || 'Mapa compartilhado', ownerUid: doc.data().ownerUid, access: doc.data().access || 'convidado' }; }
    }));
    if (seq !== mapIndexLoad || activeMapId || db.activePage !== 'maps') return;
    const html = entries.filter(Boolean).map(map => `<article class="map-card"><div class="map-card-preview">🗺️</div><div class="map-card-body"><h3>${esc(map.title || 'Mapa sem nome')}</h3><p>${map.ownerUid === cloudUser.uid ? 'Seu mapa' : 'Compartilhado com você'} · ${esc(map.width || 0)} × ${esc(map.height || 0)} células</p><div class="map-card-actions"><button class="btn small" data-id="${esc(map.id)}" onclick="openMap(this.dataset.id)">Abrir editor</button>${map.ownerUid === cloudUser.uid ? `<button class="btn small ghost" data-id="${esc(map.id)}" onclick="deleteMapById(this.dataset.id)">Excluir</button>` : `<button class="btn small ghost" data-id="${esc(map.id)}" onclick="leaveMapById(this.dataset.id)">Sair</button>`}</div></div></article>`).join('');
    const list = document.querySelector('#map-library'); if (list) list.innerHTML = html || '<div class="map-empty">Ainda não há mapas. Crie um cenário ou abra um convite.</div>';
  }).catch(error => {
    console.error('Falha ao listar mapas', error); const list = document.querySelector('#map-library');
    if (list) list.innerHTML = '<div class="map-empty">Não foi possível carregar seus mapas. Confira o login e as regras de firestore.rules.</div>';
  });
}
async function createMap() {
  if (!cloudUser || !firebaseStore) { toast('Entre com Google para criar e salvar mapas.'); return; }
  const title = (document.querySelector('#map-create-name')?.value || '').trim() || 'Mapa sem nome';
  const width = Math.round(Math.min(100, Math.max(10, Number(document.querySelector('#map-create-width')?.value) || 32)));
  const height = Math.round(Math.min(80, Math.max(10, Number(document.querySelector('#map-create-height')?.value) || 24)));
  if (width * height > 8000) { toast('O mapa pode ter até 8.000 células.'); return; }
  try {
    const ref = firebaseStore.collection('maps').doc();
    const data = { ownerUid: cloudUser.uid, ownerName: (cloudUser.displayName || 'Mestre').slice(0, 80), title, description: 'Mapa de RPG', width, height, tiles: 'g'.repeat(width * height), objects: [], fog: '0'.repeat(width * height), grid: true, metersPerTile: 1.5, playersCanEdit: false, revision: 0, createdAt: firebase.firestore.FieldValue.serverTimestamp(), updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
    const batch = firebaseStore.batch();
    batch.set(ref, data);
    batch.set(firebaseStore.collection('users').doc(cloudUser.uid).collection('maps').doc(ref.id), { mapId: ref.id, title, ownerUid: cloudUser.uid, access: 'mestre', updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    await batch.commit();
    openMap(ref.id);
  } catch (error) { console.error('Falha ao criar mapa', error); toast(error?.code === 'permission-denied' ? 'O Firebase bloqueou a criação. Publique as regras atualizadas de firestore.rules.' : 'Não foi possível criar o mapa. Tente novamente.'); }
}
async function joinMap() {
  if (!mapData || !cloudUser) return;
  try {
    await mapMemberRef().set({ displayName: cloudUser.displayName || 'Jogador', role: mapData.playersCanEdit ? 'editor' : 'viewer', joinedAt: firebase.firestore.FieldValue.serverTimestamp() });
    await userMapRef(activeMapId).set({ mapId: activeMapId, title: mapData.title || 'Mapa compartilhado', ownerUid: mapData.ownerUid, access: 'convidado', updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    mapJoined = true; attachMapListeners(activeMapId); renderMaps();
  } catch (error) { console.error('Falha ao entrar no mapa', error); toast('Não foi possível entrar. Confira as regras e tente novamente.'); }
}
function mapInviteLink(id = activeMapId) { const url = new URL(location.href); url.search = ''; url.hash = ''; url.searchParams.set('map', id); return url.toString(); }
async function copyMapInvite() { if (!activeMapId) return; const link = mapInviteLink(); try { await navigator.clipboard.writeText(link); toast('Link do mapa copiado.'); } catch { prompt('Copie o link para convidar:', link); } }
async function leaveMapById(id) {
  if (!confirm('Remover este mapa da sua lista?')) return;
  try { await mapMemberRef(id).delete(); await userMapRef(id).delete(); } catch (error) { console.warn('Falha ao sair do mapa', error); }
  if (activeMapId === id) closeActiveMapView(); renderMapDashboard();
}
async function deleteMapById(id) {
  if (!cloudUser || !confirm('Apagar este mapa para todos? Esta ação não pode ser desfeita.')) return;
  const ref = mapRef(id);
  try {
    const members = (await ref.collection('members').get()).docs;
    for (let offset = 0; offset < members.length; offset += 450) { const batch = firebaseStore.batch(); members.slice(offset, offset + 450).forEach(doc => batch.delete(doc.ref)); await batch.commit(); }
    await ref.delete(); await userMapRef(id).delete();
    if (activeMapId === id) { mapDirty = false; closeActiveMapView(); } renderMapDashboard(); toast('Mapa apagado.');
  } catch (error) { console.error('Falha ao apagar mapa', error); toast('Não foi possível apagar o mapa. Confira as regras do Firestore.'); }
}

function mapCloudState() {
  return { title: String(mapData.title || 'Mapa sem nome').slice(0, 80), description: String(mapData.description || '').slice(0, 300), width: Number(mapData.width), height: Number(mapData.height), tiles: mapData.tiles, objects: mapData.objects || [], fog: mapData.fog, grid: !!mapData.grid, metersPerTile: Number(mapData.metersPerTile) || 1.5, playersCanEdit: !!mapData.playersCanEdit };
}
function queueMapSave() {
  mapDirty = true; const status = document.querySelector('#map-save-status'); if (status) status.textContent = 'Salvando automaticamente…';
  if (mapSaveTimer) clearTimeout(mapSaveTimer); mapSaveTimer = setTimeout(() => void saveMapCloud(), 650);
}
async function saveMapCloud() {
  if (!mapDirty || !mapCanEdit() || !activeMapId || !firebaseStore) return;
  if (mapSaving) { clearTimeout(mapSaveTimer); mapSaveTimer = setTimeout(() => void saveMapCloud(), 400); return; }
  mapSaving = true; if (mapSaveTimer) clearTimeout(mapSaveTimer);
  const id = activeMapId, ref = mapRef(id), payload = mapCloudState(), expected = mapBaseRevision, savedVersion = mapEditVersion;
  try {
    const revision = await firebaseStore.runTransaction(async transaction => {
      const snap = await transaction.get(ref); if (!snap.exists) throw new Error('map-deleted');
      const current = Number(snap.data().revision) || 0; if (current !== expected) throw new Error('map-conflict');
      transaction.update(ref, { ...payload, revision: current + 1, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
      return current + 1;
    });
    if (activeMapId !== id) return;
    mapBaseRevision = revision; mapData.revision = revision; mapDirty = mapEditVersion !== savedVersion; mapSaving = false;
    const status = document.querySelector('#map-save-status'); if (status) status.textContent = mapDirty ? 'Salvando novas alterações…' : 'Salvo agora';
    await userMapRef(id).set({ mapId: id, title: mapData.title || 'Mapa sem nome', ownerUid: mapData.ownerUid, access: mapIsOwner() ? 'mestre' : 'convidado', updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
    if (mapDirty && activeMapId === id) queueMapSave();
  } catch (error) {
    mapSaving = false; console.error('Falha ao salvar mapa', error);
    if (error.message === 'map-conflict' || error.message === 'map-deleted') {
      if (error.message === 'map-conflict' && activeMapId === id) mapKeepConflictDraft(mapCloudState(), expected);
      mapDirty = false;
      try { const snap = await ref.get(); if (snap.exists) { mapData = { id: snap.id, ...snap.data() }; mapBaseRevision = Number(mapData.revision) || 0; renderMapEditor(); } } catch {}
      toast(error.message === 'map-conflict' ? 'Outra edição foi salva primeiro. Seu rascunho ficou guardado neste navegador.' : 'Este mapa foi apagado pelo mestre.');
    } else { const status = document.querySelector('#map-save-status'); if (status) status.textContent = 'Falha ao salvar'; toast('O mapa não foi salvo. Confira a conexão e as regras do Firestore.'); }
  }
}
function mapCommit(next) {
  if (!mapCanEdit() || !mapData) return;
  mapHistory.push(mapSnapshot()); if (mapHistory.length > 50) mapHistory.shift(); mapFuture = [];
  mapData = { ...mapData, ...next }; mapDirty = true; mapEditVersion++; mapDrawCanvas(); mapUpdateHistoryControls(); queueMapSave();
}
function mapUndo() {
  if (!mapCanEdit() || !mapHistory.length) return;
  mapFuture.push(mapSnapshot()); mapData = { ...mapData, ...mapHistory.pop() };
  mapDirty = true; mapEditVersion++; mapDrawCanvas(); mapUpdateHistoryControls(); queueMapSave();
}
function mapRedo() {
  if (!mapCanEdit() || !mapFuture.length) return;
  mapHistory.push(mapSnapshot()); mapData = { ...mapData, ...mapFuture.pop() };
  mapDirty = true; mapEditVersion++; mapDrawCanvas(); mapUpdateHistoryControls(); queueMapSave();
}
function mapUpdateHistoryControls() {
  const undo = document.querySelector('#mapUndoBtn'), redo = document.querySelector('#mapRedoBtn');
  if (undo) undo.disabled = !mapCanEdit() || !mapHistory.length;
  if (redo) redo.disabled = !mapCanEdit() || !mapFuture.length;
}
function mapSetTool(tool) {
  if (mapStroke) mapFinishStroke();
  mapTool = tool; mapPointerDown = false; mapStroke = null; mapShapeStart = mapShapeEnd = null; mapMeasure = null;
  document.querySelectorAll('[data-map-tool]').forEach(button => button.classList.toggle('active', button.dataset.mapTool === tool)); mapDrawCanvas();
}
function selectMapTerrain(id) {
  if (!MAP_TERRAINS.some(terrain => terrain.id === id)) return;
  mapTerrain = id; document.querySelectorAll('[data-map-terrain]').forEach(button => button.classList.toggle('active', button.dataset.mapTerrain === id)); mapSetTool('paint');
}
function selectMapObject(id) {
  if (!MAP_OBJECTS.some(object => object.id === id)) return;
  mapObject = id; document.querySelectorAll('[data-map-object]').forEach(button => button.classList.toggle('active', button.dataset.mapObject === id)); mapSetTool('object');
}
function filterMapObjects(value) {
  mapObjectSearch = String(value || '').toLocaleLowerCase('pt-BR');
  const panel = document.querySelector('#map-object-list'); if (panel) panel.innerHTML = renderMapObjectButtons();
}
function renderMapObjectButtons() {
  const rows = MAP_OBJECTS.filter(object => (object.name + ' ' + object.group).toLocaleLowerCase('pt-BR').includes(mapObjectSearch));
  const groups = [...new Set(rows.map(object => object.group))];
  return groups.map(group => `<div class="map-object-group">${esc(group)}</div>${rows.filter(object => object.group === group).map(object => `<button class="map-tool-btn ${mapObject === object.id ? 'active' : ''}" data-map-object="${esc(object.id)}" onclick="selectMapObject('${esc(object.id)}')"><span>${object.icon}</span>${esc(object.name)}</button>`).join('')}`).join('') || '<div class="map-hint">Nenhum objeto encontrado.</div>';
}
function setMapBrush(value) {
  mapBrushSize = Math.max(1, Math.min(9, Number(value) || 1)); const label = document.querySelector('#map-brush-value'); if (label) label.textContent = `${mapBrushSize} × ${mapBrushSize}`;
}
function mapSetGrid(value) { mapCommit({ grid: !!value }); }
function mapSetPermission(value) { if (!mapIsOwner()) return; mapCommit({ playersCanEdit: !!value }); toast(value ? 'Convidados podem construir neste mapa.' : 'Edição compartilhada desativada.'); }
function mapSetMeters(value) { mapCommit({ metersPerTile: Math.max(.25, Math.min(100, Number(value) || 1.5)) }); }
function mapSetTitle(value) { if (!mapIsOwner()) return; mapCommit({ title: String(value || '').trim().slice(0, 80) || 'Mapa sem nome' }); }
function mapFitView() { mapViewReady = false; mapDrawCanvas(); }
function mapZoomBy(delta, x, y) {
  const canvas = document.querySelector('#mapCanvas'); if (!canvas) return;
  const rect = canvas.getBoundingClientRect(), px = x ?? rect.width / 2, py = y ?? rect.height / 2, old = mapZoom;
  const worldX = (px - mapPanX) / old, worldY = (py - mapPanY) / old;
  mapZoom = Math.min(2.8, Math.max(.18, mapZoom * delta)); mapPanX = px - worldX * mapZoom; mapPanY = py - worldY * mapZoom; mapViewReady = true; mapDrawCanvas();
}
function mapCellFromEvent(event) {
  const rect = event.currentTarget.getBoundingClientRect(), x = (event.clientX - rect.left - mapPanX) / mapZoom, y = (event.clientY - rect.top - mapPanY) / mapZoom;
  return { x: Math.floor(x / MAP_CELL), y: Math.floor(y / MAP_CELL), px: x, py: y };
}
function mapInsideCell(x, y) { return !!mapData && x >= 0 && y >= 0 && x < mapData.width && y < mapData.height; }
function mapIndex(x, y) { return y * mapData.width + x; }
function mapBrushCells(cx, cy, size = mapBrushSize) {
  const cells = [], start = -Math.floor((size - 1) / 2), end = start + size - 1;
  for (let y = start; y <= end; y++) for (let x = start; x <= end; x++) { const tx = cx + x, ty = cy + y; if (mapInsideCell(tx, ty)) cells.push([tx, ty]); }
  return cells;
}
function mapApplyStrokePoint(cell) {
  if (!mapStroke || !mapInsideCell(cell.x, cell.y)) return;
  for (const [x, y] of mapBrushCells(cell.x, cell.y)) {
    const index = mapIndex(x, y); if (mapStroke.visited.has(index)) continue; mapStroke.visited.add(index);
    if (mapStroke.tool === 'paint') mapStroke.tiles[index] = MAP_TERRAINS.find(terrain => terrain.id === mapTerrain)?.code || 'g';
    if (mapStroke.tool === 'erase') { mapStroke.tiles[index] = 'g'; mapStroke.objects = mapStroke.objects.filter(object => object.x !== x || object.y !== y); }
    if (mapStroke.tool === 'fog-hide') mapStroke.fog[index] = '1';
    if (mapStroke.tool === 'fog-show') mapStroke.fog[index] = '0';
  }
}
function mapBeginStroke(cell, tool) {
  mapStroke = { tool, wasDirty: mapDirty, before: mapSnapshot(), tiles: (mapData.tiles || '').split(''), fog: (mapData.fog || '0'.repeat(mapData.width * mapData.height)).split(''), objects: (mapData.objects || []).slice(), visited: new Set() };
  mapApplyStrokePoint(cell); mapData = { ...mapData, tiles: mapStroke.tiles.join(''), fog: mapStroke.fog.join(''), objects: mapStroke.objects }; mapDrawCanvas();
}
function mapFinishStroke() {
  if (!mapStroke) return; const stroke = mapStroke; mapStroke = null; if (!stroke.visited.size) { mapData = { ...mapData, ...stroke.before }; mapDirty = stroke.wasDirty; mapDrawCanvas(); return; }
  mapData = { ...mapData, ...stroke.before };
  mapCommit({ tiles: stroke.tiles.join(''), fog: stroke.fog.join(''), objects: stroke.objects });
}
function mapObjectAt(x, y) {
  if (!mapData) return null;
  for (let index = (mapData.objects || []).length - 1; index >= 0; index--) { const object = mapData.objects[index], radius = Math.max(.65, Number(object.size) || 1) * .48; if (Math.abs(object.x - x) <= radius && Math.abs(object.y - y) <= radius) return object; }
  return null;
}
function mapBresenham(a, b) {
  const points = []; let x = a.x, y = a.y, dx = Math.abs(b.x - x), sx = x < b.x ? 1 : -1, dy = -Math.abs(b.y - y), sy = y < b.y ? 1 : -1, error = dx + dy;
  while (true) { points.push({ x, y }); if (x === b.x && y === b.y) break; const twice = 2 * error; if (twice >= dy) { error += dy; x += sx; } if (twice <= dx) { error += dx; y += sy; } }
  return points;
}
function mapShapeCells(a, b, shape) {
  if (shape === 'line') return mapBresenham(a, b);
  const cells = []; for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) cells.push({ x, y }); return cells;
}
function mapFill(x, y) {
  if (!mapCanEdit() || !mapInsideCell(x, y)) return;
  const tiles = (mapData.tiles || '').split(''), target = tiles[mapIndex(x, y)], replacement = MAP_TERRAINS.find(terrain => terrain.id === mapTerrain)?.code || 'g';
  if (target === replacement) return;
  const stack = [[x, y]], visited = new Set(), width = mapData.width;
  while (stack.length && visited.size < mapData.width * mapData.height) {
    const [cx, cy] = stack.pop(), index = cy * width + cx; if (visited.has(index) || tiles[index] !== target) continue; visited.add(index); tiles[index] = replacement;
    if (cx > 0) stack.push([cx - 1, cy]); if (cx < mapData.width - 1) stack.push([cx + 1, cy]); if (cy > 0) stack.push([cx, cy - 1]); if (cy < mapData.height - 1) stack.push([cx, cy + 1]);
  }
  mapCommit({ tiles: tiles.join('') });
}
function mapAddObject(x, y) {
  if (!mapCanEdit() || !mapInsideCell(x, y)) return;
  if ((mapData.objects || []).length >= 600) { toast('O mapa chegou ao limite de 600 objetos.'); return; }
  const object = { id: uid(), kind: mapObject, x, y, size: 1, rotation: 0 }; mapSelectedObjectId = object.id; mapCommit({ objects: [...(mapData.objects || []), object] }); mapRefreshSelectionPanel();
}
function mapAddLabel(x, y) {
  if (!mapCanEdit()) return; const label = prompt('Texto do marcador:', 'Ponto de interesse'); if (!label) return;
  if ((mapData.objects || []).length >= 600) { toast('O mapa chegou ao limite de 600 objetos.'); return; }
  const object = { id: uid(), kind: 'label', label: String(label).slice(0, 60), x, y, size: 1, rotation: 0 }; mapSelectedObjectId = object.id; mapCommit({ objects: [...(mapData.objects || []), object] }); mapRefreshSelectionPanel();
}
function mapUpdateSelected(patch) {
  if (!mapCanEdit() || !mapSelectedObjectId) return;
  mapCommit({ objects: (mapData.objects || []).map(object => object.id === mapSelectedObjectId ? { ...object, ...patch } : object) }); renderMapEditor();
}
function mapDeleteSelected() {
  if (!mapCanEdit() || !mapSelectedObjectId) return;
  mapCommit({ objects: (mapData.objects || []).filter(object => object.id !== mapSelectedObjectId) }); mapSelectedObjectId = ''; renderMapEditor();
}
function mapRotateSelected(delta) { const object = (mapData?.objects || []).find(item => item.id === mapSelectedObjectId); if (object) mapUpdateSelected({ rotation: (Number(object.rotation) || 0) + delta }); }
function mapResizeSelected(delta) { const object = (mapData?.objects || []).find(item => item.id === mapSelectedObjectId); if (object) mapUpdateSelected({ size: Math.max(.55, Math.min(2.4, (Number(object.size) || 1) + delta)) }); }
function mapRefreshSelectionPanel() {
  const note = document.querySelector('#map-selection-note'), actions = document.querySelector('#map-selection-actions'); if (!note || !actions) return;
  const selected = (mapData?.objects || []).find(object => object.id === mapSelectedObjectId), definition = MAP_OBJECTS.find(object => object.id === selected?.kind);
  note.textContent = selected ? `${selected.kind === 'label' ? selected.label : definition?.name || 'Objeto'} selecionado` : 'Selecione um objeto para mover, girar, redimensionar ou apagar.';
  actions.innerHTML = selected && mapCanEdit() ? '<button class="btn ghost small" onclick="mapRotateSelected(-15)">↶ Girar</button><button class="btn ghost small" onclick="mapRotateSelected(15)">↷ Girar</button><button class="btn ghost small" onclick="mapResizeSelected(-.15)">− Tamanho</button><button class="btn ghost small" onclick="mapResizeSelected(.15)">＋ Tamanho</button><button class="btn ghost small" onclick="mapDeleteSelected()">Excluir</button>' : '';
}

function mapDrawTerrain(ctx, code, x, y, size, index) {
  const terrain = MAP_TERRAIN_BY_CODE[code] || MAP_TERRAIN_BY_CODE.g;
  let seed = (index * 9301 + 49297) % 233280;
  const random = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  ctx.fillStyle = terrain.color; ctx.fillRect(x, y, size, size); ctx.save(); ctx.beginPath(); ctx.rect(x, y, size, size); ctx.clip();
  if (code === 'g' || code === 'f') {
    for (let k = 0; k < 16; k++) { const px = x + random() * size, py = y + random() * size, radius = 1 + random() * 2; ctx.fillStyle = code === 'f' ? ['#103d32', '#285842', '#376b48', '#678455'][k % 4] : ['#6d9b52', '#527f45', '#95a865', '#244f38'][k % 4]; ctx.globalAlpha = .28 + random() * .35; ctx.beginPath(); ctx.ellipse(px, py, radius * 1.5, radius, random() * 3.14, 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1;
    if (code === 'f') for (let k = 0; k < 3; k++) { const px = x + 8 + random() * (size - 16), py = y + 8 + random() * (size - 16); ctx.fillStyle = '#133d31'; ctx.beginPath(); ctx.moveTo(px, py - 8); ctx.lineTo(px - 7, py + 6); ctx.lineTo(px + 7, py + 6); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#624b35'; ctx.fillRect(px - 1, py + 5, 2, 5); }
  } else if (code === 'w' || code === 'd') {
    ctx.strokeStyle = code === 'd' ? '#5493b4' : '#83c1bd'; ctx.globalAlpha = .32;
    for (let k = 0; k < 4; k++) { const yy = y + 8 + k * 12 + random() * 3; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(x + random() * 8, yy); for (let px = x; px < x + size; px += 12) ctx.quadraticCurveTo(px + 5, yy - 4, px + 12, yy); ctx.stroke(); }
    ctx.globalAlpha = 1; for (let k = 0; k < 3; k++) { ctx.fillStyle = '#d3e9d0'; ctx.globalAlpha = .16; ctx.beginPath(); ctx.arc(x + random() * size, y + random() * size, 1 + random() * 2, 0, Math.PI * 2); ctx.fill(); } ctx.globalAlpha = 1;
  } else if (code === 's') {
    for (let k = 0; k < 20; k++) { ctx.fillStyle = k % 3 ? '#e2c37a' : '#836c42'; ctx.globalAlpha = .28; ctx.beginPath(); ctx.arc(x + random() * size, y + random() * size, .5 + random() * 1.2, 0, Math.PI * 2); ctx.fill(); } ctx.globalAlpha = 1;
  } else if (code === 't' || code === 'm') {
    for (let k = 0; k < 11; k++) { ctx.fillStyle = code === 'm' ? '#718061' : '#a5744d'; ctx.globalAlpha = .2; ctx.beginPath(); ctx.ellipse(x + random() * size, y + random() * size, 2 + random() * 6, 1 + random() * 3, random() * 3, 0, Math.PI * 2); ctx.fill(); } ctx.globalAlpha = 1;
    if (code === 'm') { ctx.strokeStyle = '#a8c2a3'; ctx.globalAlpha = .32; for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(x + 10 + random() * (size - 18), y + 10 + random() * (size - 18), 2 + random() * 4, 0, Math.PI * 2); ctx.stroke(); } ctx.globalAlpha = 1; }
  } else if (code === 'c' || code === 'y' || code === 'p') {
    ctx.strokeStyle = code === 'p' ? '#bd9a6c' : '#45494d'; ctx.globalAlpha = .5; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y + size * .55); ctx.lineTo(x + size, y + size * .55); ctx.moveTo(x + size * .48, y); ctx.lineTo(x + size * .48, y + size * .55); ctx.moveTo(x + size * .25, y + size * .55); ctx.lineTo(x + size * .25, y + size); ctx.moveTo(x + size * .78, y + size * .55); ctx.lineTo(x + size * .78, y + size); ctx.stroke(); ctx.globalAlpha = 1;
    if (code === 'c') { ctx.strokeStyle = '#98999a'; ctx.beginPath(); ctx.moveTo(x + 7, y + 8); ctx.lineTo(x + 17, y + 15); ctx.lineTo(x + 13, y + 25); ctx.stroke(); }
  } else if (code === 'r') {
    ctx.fillStyle = '#f3d87c'; ctx.globalAlpha = .78; const roads = mapData?.tiles || '', width = mapData?.width || 1, tx = Math.floor(x / size), ty = Math.floor(y / size), i = ty * width + tx, left = tx > 0 && roads[i - 1] === 'r', right = tx < width - 1 && roads[i + 1] === 'r', up = ty > 0 && roads[i - width] === 'r', down = ty < (mapData?.height || 1) - 1 && roads[i + width] === 'r';
    ctx.fillRect(x + (left ? 0 : size * .48), y + size * .48, size * (left && right ? 1 : .52), 1.5); ctx.fillRect(x + size * .48, y + (up ? 0 : size * .48), 1.5, size * (up && down ? 1 : .52)); ctx.globalAlpha = 1;
  } else if (code === 'n') {
    for (let k = 0; k < 8; k++) { ctx.fillStyle = '#fff'; ctx.globalAlpha = .48; ctx.beginPath(); ctx.arc(x + random() * size, y + random() * size, .6 + random() * 1.6, 0, Math.PI * 2); ctx.fill(); } ctx.globalAlpha = 1;
  }
  ctx.restore();
}
function mapDrawObject(ctx, object, highlight = false, preview = null) {
  const definition = MAP_OBJECTS.find(item => item.id === object.kind), cx = ((preview?.x ?? object.x) + .5) * MAP_CELL, cy = ((preview?.y ?? object.y) + .5) * MAP_CELL, size = Math.max(.55, Math.min(2.4, Number(object.size) || 1)), angle = (Number(object.rotation) || 0) * Math.PI / 180;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(angle); ctx.globalAlpha = .92; ctx.fillStyle = '#0b0d0dbb'; ctx.beginPath(); ctx.ellipse(0, 13 * size, 15 * size, 6 * size, 0, 0, Math.PI * 2); ctx.fill();
  if (object.kind === 'label') {
    const text = String(object.label || 'Marcador'), width = Math.max(70, Math.min(230, text.length * 7 + 18)); ctx.fillStyle = '#17121fe8'; ctx.strokeStyle = '#c68aff'; ctx.lineWidth = 1.5; ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-width / 2, -19, width, 38, 7); else ctx.rect(-width / 2, -19, width, 38); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#fff'; ctx.font = '600 13px Inter,Arial,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, 0, 0, width - 12);
  } else { ctx.shadowColor = '#000'; ctx.shadowBlur = 5; ctx.font = `${34 * size}px "Segoe UI Emoji","Apple Color Emoji",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(definition?.icon || '📍', 0, 0); }
  ctx.globalAlpha = 1; if (highlight) { ctx.strokeStyle = '#d4a1ff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 22 * size, 0, Math.PI * 2); ctx.stroke(); } ctx.restore();
}
function mapDrawContent(ctx, state, { showFog = true, showGrid = true } = {}) {
  const width = Number(state.width), height = Number(state.height), tiles = state.tiles || '', fog = state.fog || '0'.repeat(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) mapDrawTerrain(ctx, tiles[y * width + x] || 'g', x * MAP_CELL, y * MAP_CELL, MAP_CELL, y * width + x);
  for (const object of state.objects || []) mapDrawObject(ctx, object, object.id === mapSelectedObjectId, mapMoving?.id === object.id ? mapMoving : null);
  if (showFog) { ctx.fillStyle = '#080a12e8'; for (let i = 0; i < width * height; i++) if (fog[i] === '1') ctx.fillRect((i % width) * MAP_CELL, Math.floor(i / width) * MAP_CELL, MAP_CELL, MAP_CELL); }
  if (showGrid && state.grid) { ctx.strokeStyle = '#15171b99'; ctx.lineWidth = 1; ctx.beginPath(); for (let x = 0; x <= width; x++) { ctx.moveTo(x * MAP_CELL, 0); ctx.lineTo(x * MAP_CELL, height * MAP_CELL); } for (let y = 0; y <= height; y++) { ctx.moveTo(0, y * MAP_CELL); ctx.lineTo(width * MAP_CELL, y * MAP_CELL); } ctx.stroke(); }
}
function mapDrawCanvas() {
  const canvas = document.querySelector('#mapCanvas'); if (!canvas || !mapData) return;
  const rect = canvas.getBoundingClientRect(), dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1)); if (rect.width < 2 || rect.height < 2) return;
  canvas.width = Math.floor(rect.width * dpr); canvas.height = Math.floor(rect.height * dpr); const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, rect.width, rect.height);
  if (!mapViewReady) { mapZoom = Math.min(1.4, Math.max(.18, Math.min((rect.width - 35) / (mapData.width * MAP_CELL), (rect.height - 35) / (mapData.height * MAP_CELL)))); mapPanX = (rect.width - mapData.width * MAP_CELL * mapZoom) / 2; mapPanY = (rect.height - mapData.height * MAP_CELL * mapZoom) / 2; mapViewReady = true; }
  ctx.save(); ctx.translate(mapPanX, mapPanY); ctx.scale(mapZoom, mapZoom); mapDrawContent(ctx, mapData);
  if (mapShapeStart && mapShapeEnd) { ctx.strokeStyle = '#f2d4ff'; ctx.lineWidth = 2 / mapZoom; ctx.setLineDash([6 / mapZoom, 4 / mapZoom]); ctx.strokeRect(mapShapeStart.x * MAP_CELL, mapShapeStart.y * MAP_CELL, (mapShapeEnd.x - mapShapeStart.x + 1) * MAP_CELL, (mapShapeEnd.y - mapShapeStart.y + 1) * MAP_CELL); ctx.setLineDash([]); }
  if (mapMeasure) { ctx.strokeStyle = '#fff3a6'; ctx.lineWidth = 2 / mapZoom; ctx.setLineDash([8 / mapZoom, 5 / mapZoom]); ctx.beginPath(); ctx.moveTo((mapMeasure.x1 + .5) * MAP_CELL, (mapMeasure.y1 + .5) * MAP_CELL); ctx.lineTo((mapMeasure.x2 + .5) * MAP_CELL, (mapMeasure.y2 + .5) * MAP_CELL); ctx.stroke(); ctx.setLineDash([]); }
  if (mapMouseCell && mapInsideCell(mapMouseCell.x, mapMouseCell.y)) { ctx.strokeStyle = mapCanEdit() ? '#dcabff' : '#80c7ff'; ctx.lineWidth = 1.5 / mapZoom; ctx.strokeRect(mapMouseCell.x * MAP_CELL + 1, mapMouseCell.y * MAP_CELL + 1, MAP_CELL - 2, MAP_CELL - 2); }
  ctx.restore();
  const status = document.querySelector('#map-cursor-status');
  if (status) { let text = mapMouseCell && mapInsideCell(mapMouseCell.x, mapMouseCell.y) ? `Célula ${mapMouseCell.x + 1}, ${mapMouseCell.y + 1}` : 'Arraste para navegar · roda do mouse para zoom'; if (mapMeasure) { const cells = Math.hypot(mapMeasure.x2 - mapMeasure.x1, mapMeasure.y2 - mapMeasure.y1); text = `Distância: ${(cells * Number(mapData.metersPerTile || 1.5)).toFixed(1)} m (${cells.toFixed(1)} células)`; } status.textContent = text; }
  const zoom = document.querySelector('#map-zoom-label'); if (zoom) zoom.textContent = `${Math.round(mapZoom * 100)}%`;
}
function mapOnPointerDown(event) {
  const canvas = event.currentTarget, cell = mapCellFromEvent(event);
  if (event.button === 1 || mapSpaceDown || mapTool === 'hand') { mapPanGesture = { x: event.clientX, y: event.clientY, panX: mapPanX, panY: mapPanY }; canvas.setPointerCapture(event.pointerId); event.preventDefault(); return; }
  if (event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId); mapPointerDown = true; mapMouseCell = cell;
  if (mapTool === 'measure') { mapMeasure = { x1: cell.x, y1: cell.y, x2: cell.x, y2: cell.y }; mapDrawCanvas(); return; }
  if (!mapCanEdit()) return;
  if (['paint', 'erase', 'fog-hide', 'fog-show'].includes(mapTool)) { mapBeginStroke(cell, mapTool); return; }
  if (mapTool === 'fill') { mapFill(cell.x, cell.y); return; }
  if (mapTool === 'line' || mapTool === 'rect') { mapShapeStart = cell; mapShapeEnd = cell; mapDrawCanvas(); return; }
  if (mapTool === 'object') { mapAddObject(cell.x, cell.y); return; }
  if (mapTool === 'label') { mapAddLabel(cell.x, cell.y); return; }
  if (mapTool === 'select') { const object = mapObjectAt(cell.x, cell.y); mapSelectedObjectId = object?.id || ''; if (object) mapMoving = { id: object.id, x: object.x, y: object.y, fromX: object.x, fromY: object.y }; mapDrawCanvas(); mapRefreshSelectionPanel(); }
}
function mapOnPointerMove(event) {
  const cell = mapCellFromEvent(event); mapMouseCell = cell;
  if (mapPanGesture) { mapPanX = mapPanGesture.panX + (event.clientX - mapPanGesture.x); mapPanY = mapPanGesture.panY + (event.clientY - mapPanGesture.y); mapDrawCanvas(); return; }
  if (mapTool === 'measure' && mapPointerDown && mapMeasure) { mapMeasure.x2 = cell.x; mapMeasure.y2 = cell.y; mapDrawCanvas(); return; }
  if (mapStroke && mapPointerDown && mapCanEdit()) { mapApplyStrokePoint(cell); mapData = { ...mapData, tiles: mapStroke.tiles.join(''), fog: mapStroke.fog.join(''), objects: mapStroke.objects }; mapDrawCanvas(); return; }
  if (mapMoving && mapPointerDown && mapCanEdit()) { mapMoving.x = Math.max(0, Math.min(mapData.width - 1, cell.x)); mapMoving.y = Math.max(0, Math.min(mapData.height - 1, cell.y)); mapDrawCanvas(); return; }
  if (mapShapeStart && mapPointerDown) { mapShapeEnd = cell; mapDrawCanvas(); return; }
  mapDrawCanvas();
}
function mapOnPointerUp(event) {
  if (mapPanGesture) { mapPanGesture = null; return; }
  if (mapStroke) mapFinishStroke();
  else if (mapMoving && mapPointerDown) {
    const next = (mapData.objects || []).map(object => object.id === mapMoving.id ? { ...object, x: mapMoving.x, y: mapMoving.y } : object);
    if (mapMoving.x !== mapMoving.fromX || mapMoving.y !== mapMoving.fromY) mapCommit({ objects: next }); mapMoving = null; mapRefreshSelectionPanel();
  } else if (mapShapeStart && mapShapeEnd) {
    const points = mapShapeCells(mapShapeStart, mapShapeEnd, mapTool), tiles = (mapData.tiles || '').split(''), code = MAP_TERRAINS.find(terrain => terrain.id === mapTerrain)?.code || 'g';
    points.forEach(point => { if (mapInsideCell(point.x, point.y)) for (const [x, y] of mapBrushCells(point.x, point.y)) tiles[mapIndex(x, y)] = code; });
    mapCommit({ tiles: tiles.join('') }); mapShapeStart = mapShapeEnd = null;
  } else if (mapTool === 'measure' && mapMeasure) { const cell = mapCellFromEvent(event); mapMeasure.x2 = cell.x; mapMeasure.y2 = cell.y; }
  mapPointerDown = false; mapDrawCanvas();
}
function mapAttachCanvas() {
  const canvas = document.querySelector('#mapCanvas'); if (!canvas) return;
  canvas.onpointerdown = mapOnPointerDown; canvas.onpointermove = mapOnPointerMove; canvas.onpointerup = mapOnPointerUp; canvas.onpointercancel = mapOnPointerUp;
  canvas.oncontextmenu = event => event.preventDefault();
  canvas.onwheel = event => { event.preventDefault(); const rect = canvas.getBoundingClientRect(); mapZoomBy(event.deltaY < 0 ? 1.12 : .89, event.clientX - rect.left, event.clientY - rect.top); };
  requestAnimationFrame(mapDrawCanvas);
}
function mapExportPng() {
  if (!mapData) return; const canvas = document.createElement('canvas'); canvas.width = mapData.width * MAP_CELL; canvas.height = mapData.height * MAP_CELL;
  mapDrawContent(canvas.getContext('2d'), mapData, { showFog: true, showGrid: !!mapData.grid });
  canvas.toBlob(blob => {
    if (!blob) { toast('Não foi possível exportar a imagem.'); return; }
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url;
    link.download = (mapData.title || 'mapa').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9-]/gi, '-') + '.png'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}
function mapExportJson() {
  if (!mapData) return;
  const payload = { format: 'arquivo-paranormal-map-v1', title: mapData.title, width: mapData.width, height: mapData.height, tiles: mapData.tiles, objects: mapData.objects || [], fog: mapData.fog, grid: !!mapData.grid, metersPerTile: mapData.metersPerTile };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = (mapData.title || 'mapa').replace(/[^a-z0-9-]/gi, '-') + '.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function importMapBackup(event) {
  const file = event.target.files?.[0]; if (!file) return;
  try {
    if (!cloudUser || !firebaseStore) throw new Error('Entre com Google antes de importar um mapa.');
    if (file.size > 2_000_000) throw new Error('O arquivo de backup passou do limite de 2 MB.');
    const data = JSON.parse(await file.text());
    if (data.format !== 'arquivo-paranormal-map-v1' || !Number.isInteger(data.width) || !Number.isInteger(data.height) || data.width < 10 || data.width > 100 || data.height < 10 || data.height > 80 || data.width * data.height > 8000 || typeof data.tiles !== 'string' || data.tiles.length !== data.width * data.height || !Array.isArray(data.objects) || data.objects.length > 600) throw new Error('Esse arquivo não é um backup de mapa válido.');
    const validCodes = new Set(MAP_TERRAINS.map(terrain => terrain.code));
    const tiles = [...data.tiles].map(code => validCodes.has(code) ? code : 'g').join('');
    const fog = typeof data.fog === 'string' && data.fog.length === data.width * data.height ? [...data.fog].map(cell => cell === '1' ? '1' : '0').join('') : '0'.repeat(data.width * data.height);
    const objects = data.objects.flatMap(object => {
      if (!object || typeof object !== 'object' || !Number.isFinite(Number(object.x)) || !Number.isFinite(Number(object.y))) return [];
      const isLabel = object.kind === 'label' && String(object.label || '').trim();
      if (!isLabel && !MAP_OBJECTS.some(item => item.id === object.kind)) return [];
      return [{ id: uid(), kind: isLabel ? 'label' : object.kind, ...(isLabel ? { label: String(object.label).slice(0, 60) } : {}), x: Math.max(0, Math.min(data.width - 1, Math.round(Number(object.x)))), y: Math.max(0, Math.min(data.height - 1, Math.round(Number(object.y)))), size: Math.max(.55, Math.min(2.4, Number(object.size) || 1)), rotation: ((Math.round(Number(object.rotation) || 0) % 360) + 360) % 360 }];
    });
    const metersPerTile = Math.max(.25, Math.min(100, Number(data.metersPerTile) || 1.5));
    const ref = firebaseStore.collection('maps').doc(), map = { ownerUid: cloudUser.uid, ownerName: (cloudUser.displayName || 'Mestre').slice(0, 80), title: String(data.title || 'Mapa importado').slice(0, 80), description: 'Mapa importado', width: data.width, height: data.height, tiles, objects, fog, grid: data.grid !== false, metersPerTile, playersCanEdit: false, revision: 0, createdAt: firebase.firestore.FieldValue.serverTimestamp(), updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
    const batch = firebaseStore.batch();
    batch.set(ref, map);
    batch.set(firebaseStore.collection('users').doc(cloudUser.uid).collection('maps').doc(ref.id), { mapId: ref.id, title: map.title, ownerUid: cloudUser.uid, access: 'mestre', updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    await batch.commit(); openMap(ref.id);
  } catch (error) { console.error('Falha ao importar backup do mapa', error); toast(error.message || 'Não foi possível importar este mapa.'); }
  finally { event.target.value = ''; }
}
function renderMapEditor() {
  const root = document.querySelector('#app'); if (!mapData || !mapJoined) return;
  const editable = mapCanEdit(), terrains = MAP_TERRAINS.map(terrain => `<button class="map-choice-btn ${mapTerrain === terrain.id ? 'active' : ''}" data-map-terrain="${esc(terrain.id)}" onclick="selectMapTerrain('${esc(terrain.id)}')"><span>${terrain.icon}</span>${esc(terrain.name)}</button>`).join('');
  const selected = (mapData.objects || []).find(object => object.id === mapSelectedObjectId), selectedDefinition = MAP_OBJECTS.find(object => object.id === selected?.kind);
  const members = `<span class="map-member-chip">${esc(mapData.ownerName || 'Mestre')} · Mestre</span>` + mapMembers.filter(member => member.id !== mapData.ownerUid).map(member => `<span class="map-member-chip">${esc(member.displayName || 'Jogador')}</span>`).join('');
  const tools = [['hand', '✋ Mão'], ['select', '↖ Selecionar'], ['paint', '🖌️ Pincel'], ['fill', '🪣 Preencher'], ['line', '╱ Linha'], ['rect', '▣ Área'], ['erase', '⌫ Apagar'], ['fog-hide', '🌫️ Cobrir'], ['fog-show', '☀️ Revelar'], ['measure', '📏 Medir'], ['label', 'T Texto']];
  root.innerHTML = `<div class="map-shell"><div class="map-editor-head"><div><div class="eyebrow">Construtor de mapas · ${editable ? 'edição liberada' : 'somente leitura'}</div><input class="map-title-input" value="${esc(mapData.title || 'Mapa sem nome')}" maxlength="80" ${mapIsOwner() ? 'onchange="mapSetTitle(this.value)"' : 'readonly'} aria-label="Nome do mapa"></div><div class="map-head-actions"><button class="btn ghost" onclick="copyMapInvite()">Copiar convite</button><button class="btn ghost" onclick="mapExportJson()">Backup JSON</button><button class="btn" onclick="mapExportPng()">Exportar PNG</button><button class="btn ghost" onclick="closeActiveMapView();renderMaps()">Meus mapas</button></div></div><div class="map-workspace"><aside class="map-side-panel"><h3>Ferramentas</h3><div class="map-tool-grid">${tools.map(([id, label]) => `<button class="map-tool-btn ${mapTool === id ? 'active' : ''}" data-map-tool="${id}" onclick="mapSetTool('${id}')">${label}</button>`).join('')}</div><h3 style="margin-top:16px">Terreno</h3><div class="map-choice-grid">${terrains}</div><h3>Carimbos e objetos</h3><input type="search" placeholder="Buscar objeto…" value="${esc(mapObjectSearch)}" oninput="filterMapObjects(this.value)"><div class="map-object-list" id="map-object-list">${renderMapObjectButtons()}</div></aside><section class="map-stage"><div class="map-toolbar"><button class="btn ghost small" onclick="mapUndo()" ${!mapHistory.length || !editable ? 'disabled' : ''}>↶ Desfazer</button><button class="btn ghost small" onclick="mapRedo()" ${!mapFuture.length || !editable ? 'disabled' : ''}>↷ Refazer</button><button class="btn ghost small" onclick="mapZoomBy(.8)">−</button><span id="map-zoom-label" class="map-hint">100%</span><button class="btn ghost small" onclick="mapZoomBy(1.25)">＋</button><button class="btn ghost small" onclick="mapFitView()">Ajustar mapa</button><label class="btn ghost small"><input type="checkbox" ${mapData.grid ? 'checked' : ''} ${editable ? '' : 'disabled'} onchange="mapSetGrid(this.checked)"> Grade</label><span id="map-save-status" class="map-hint">${mapDirty ? 'Salvando…' : 'Sincronizado'}</span></div><div class="map-canvas-frame"><canvas id="mapCanvas" class="map-canvas" aria-label="Tela de construção do mapa"></canvas></div><div class="map-statusbar"><span id="map-cursor-status">Arraste para navegar · roda do mouse para zoom</span><span>${mapData.width} × ${mapData.height} células</span></div></section><aside class="map-side-panel map-side-right"><div class="map-side-section"><h3>Opções da ferramenta</h3><label>Tamanho do pincel <span id="map-brush-value">${mapBrushSize} × ${mapBrushSize}</span><input type="range" min="1" max="9" value="${mapBrushSize}" ${editable ? '' : 'disabled'} oninput="setMapBrush(this.value)"></label><div class="map-selection-note" style="margin-top:10px">${selected ? (selected.kind === 'label' ? esc(selected.label) : esc(selectedDefinition?.name || 'Objeto')) + ' selecionado' : 'Selecione um objeto para mover, girar, redimensionar ou apagar.'}</div>${selected && editable ? `<div class="map-actions" style="margin-top:8px"><button class="btn ghost small" onclick="mapRotateSelected(-15)">↶ Girar</button><button class="btn ghost small" onclick="mapRotateSelected(15)">↷ Girar</button><button class="btn ghost small" onclick="mapResizeSelected(-.15)">− Tamanho</button><button class="btn ghost small" onclick="mapResizeSelected(.15)">＋ Tamanho</button><button class="btn ghost small" onclick="mapDeleteSelected()">Excluir</button></div>` : ''}</div><div class="map-side-section"><h3>Escala e participantes</h3><label>Metros por célula<input type="number" min="0.25" max="100" step="0.25" value="${Number(mapData.metersPerTile || 1.5)}" ${editable ? '' : 'disabled'} onchange="mapSetMeters(this.value)"></label><div class="map-members-list" style="margin-top:10px">${members || '<span class="map-hint">Nenhum participante entrou ainda.</span>'}</div>${mapIsOwner() ? `<label class="map-permission" style="margin-top:12px"><input type="checkbox" ${mapData.playersCanEdit ? 'checked' : ''} onchange="mapSetPermission(this.checked)"><span>Permitir que convidados pintem e movam objetos. Alterações são sincronizadas em tempo real.</span></label><button class="btn ghost small" style="margin-top:12px" onclick="deleteMapById(activeMapId)">Apagar mapa</button>` : ''}</div><div class="map-side-section"><h3>Atalhos</h3><p class="map-hint">Roda: zoom · botão do meio ou Mão: navegar · Ctrl+Z: desfazer · Ctrl+Y: refazer.</p><p class="map-hint map-readonly" style="margin-top:8px">A névoa cobre áreas visualmente, mas não oculta os dados do mapa de quem tem o link.</p></div></aside></div></div>`;
  if (mapConflictDraft) {
    const banner = document.createElement('section'); banner.className = 'map-conflict-banner';
    banner.innerHTML = `<p>Há um rascunho local de uma edição simultânea, guardado neste navegador. Você pode baixá-lo, aplicar sobre o mapa atual ou descartar.</p><div class="map-conflict-actions"><button class="btn ghost small" onclick="mapDownloadConflictDraft()">Baixar rascunho</button><button class="btn small" onclick="mapApplyConflictDraft()" ${editable ? '' : 'disabled'}>Aplicar rascunho</button><button class="btn ghost small" onclick="mapDiscardConflictDraft()">Descartar</button></div>`;
    root.querySelector('.map-editor-head')?.after(banner);
  }
  const undoButton = root.querySelector('button[onclick="mapUndo()"]'), redoButton = root.querySelector('button[onclick="mapRedo()"]');
  if (undoButton) undoButton.id = 'mapUndoBtn'; if (redoButton) redoButton.id = 'mapRedoBtn';
  const selectionNote = root.querySelector('.map-selection-note');
  if (selectionNote) {
    selectionNote.id = 'map-selection-note';
    let actions = selectionNote.nextElementSibling;
    if (!actions || !actions.classList.contains('map-actions')) { actions = document.createElement('div'); selectionNote.after(actions); }
    actions.id = 'map-selection-actions';
  }
  mapUpdateHistoryControls(); mapAttachCanvas();
}
function initMapKeys() {
  if (window.__mapKeysInstalled) return; window.__mapKeysInstalled = true;
  window.addEventListener('keydown', event => {
    if (!activeMapId) return; const tag = document.activeElement?.tagName; if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (event.code === 'Space') { mapSpaceDown = true; event.preventDefault(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? mapRedo() : mapUndo(); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); mapRedo(); }
    else if (event.key === 'Escape') { closeActiveMapView(); renderMaps(); }
  });
  window.addEventListener('keyup', event => { if (event.code === 'Space') mapSpaceDown = false; });
  window.addEventListener('resize', () => { if (db.activePage === 'maps') mapDrawCanvas(); });
}
initMapKeys();
