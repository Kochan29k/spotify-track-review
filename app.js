(()  =>  {
    'use  strict';

    const  STORAGE_KEY  =  'spotify-track-review:v1';
    const  statuses  =  [
        ['all',  'Все'],  ['unchecked',  'Не  проверено'],  ['confirmed',  'Подтверждено'],
        ['rejected',  'Отклонено'],  ['ambiguous',  'Спорно'],  ['no_spotify_match',  'Нет  в  Spotify'],  ['legacy',  'Прежние  решения']
    ];
    const  statusNames  =  Object.fromEntries(statuses);
    // Подписи решений, сохранённых прежними версиями интерфейса.
    const legacyStatusLabels = {
        confirmed: 'Подтверждено', mismatch: 'Не совпадает', version: 'Другая версия',
        uncertain: 'Спорно', manual_match: 'Кандидат не подходит',
        region_unavailable: 'Недоступен в регионе', skipped: 'Пропущен'
    };
    // Контракт обмена AntiCensor ↔ Spotify Track Review v1 (docs/integration-plan-v1.md).
    const CONTRACT = {
        queueSchema: 'spotify-track-review-queue',
        decisionsSchema: 'spotify-track-review-decisions',
        schemaVersion: 1,
        queueRecordType: 'queue_item',
        decisionRecordType: 'decision',
        statuses: ['confirmed', 'rejected', 'ambiguous', 'no_spotify_match'],
        scopes: ['candidate', 'source'],
        availability: ['available', 'region_unavailable', 'unknown'],
        spotifyIdPattern: /^[A-Za-z0-9]{22}$/,
        marketPattern: /^[A-Z]{2}$/
    };
    const  state  =  {  tracks:  [],  decisions:  {},  selectedId:  null,  lastSelectedId:  null,  filter:  'all',  search:  ''  };
    const  selection  =  {};  // выбранный Spotify ID по карточке (только в памяти)
    let activeTab = 'review';
    let databaseIndexPromise = null;
    const  $  =  (selector)  =>  document.querySelector(selector);

    function  first(value,  fallback  =  '')  {  return  value  ===  undefined  ||  value  ===  null  ?  fallback  :  String(value);  }
    function  pick(object,  keys,  fallback  =  '')  {
        for  (const  key  of  keys)  if  (object  &&  object[key]  !==  undefined  &&  object[key]  !==  null  &&  object[key]  !==  '')  return  object[key];
        return  fallback;
    }
    function  asArray(value)  {  return  Array.isArray(value)  ?  value  :  value  ?  [value]  :  [];  }
    function  safeHttpUrl(value)  {
        try  {
            const  url  =  new  URL(first(value));
            return  url.protocol  ===  'https:'  ?  url.href  :  '';
        }  catch  {
            return  '';
        }
    }
    function  idFor(item,  index)  {  return  first(pick(item,  ['id',  'track_id',  'key',  'uri']),  `track-${index  +  1}`);  }
    function  normalizeCandidate(item)  {
        if  (typeof  item  ===  'string')  return  {  title:  item,  url:  item,  scoreText:  ''  };
        const  rawUrl  =  first(pick(item,  ['url',  'spotify_url',  'spotifyUrl',  'link',  'uri']));
        const  candidateId  =  spotifyId(rawUrl)  ||  first(item.spotify_id);
        const  score  =  pick(item,  ['score',  'similarity',  'confidence']);
        return  {
            title:  first(pick(item,  ['title',  'name',  'track_name']),  'Без  названия'),
            artist:  first(pick(item,  ['artist',  'artists',  'artist_name',  'performer'])),
            album:  first(pick(item,  ['album',  'album_name'])),
            url:  rawUrl  ||  (/^[A-Za-z0-9]{22}$/.test(candidateId)  ?  `https://open.spotify.com/track/${candidateId}`  :  ''),
            spotify_id:  candidateId,
            score:  score,
            scoreText:  score === '' ? '' : first(score),
            duration_ms:  item.duration_ms,
            title_match:  item.title_match,
            artist_match:  item.artist_match,
            source_artist_match:  item.source_artist_match,
            isrc:  item.isrc,
            availability:  '',
            matchSignals:  null
        };
    }
    function  normalizeTrack(item,  index)  {
        const  candidates  =  pick(item,  ['candidates',  'spotify_candidates',  'matches',  'results'],  []);
        const  trackId  =  idFor(item,  index);
        const  artists  =  asArray(pick(item,  ['artists',  'artist',  'artist_name',  'performer',  'source_artist'])).filter((value) => typeof value === 'string' && value.trim());
        return  {
            id:  trackId,
            queueId:  null,
            sourceId:  first(pick(item,  ['source_id',  'yandex_id']),  trackId),
            schemaVersion:  null,
            generatedAt:  '',
            queueRunId:  '',
            sourceArtists:  artists,
            durationMs:  Number.isFinite(Number(item.duration_ms))  &&  Number(item.duration_ms)  >  0  ?  Number(item.duration_ms)  :  null,
            title:  first(pick(item,  ['title',  'name',  'track',  'track_name',  'source_title']),  'Без  названия'),
            artist:  first(pick(item,  ['artist',  'artists',  'artist_name',  'performer',  'source_artist'])),
            album:  first(pick(item,  ['album',  'album_name'])),
            audioUrl:  safeHttpUrl(pick(item,  ['audio_url',  'audioUrl',  'replacement_url',  'replacementUrl',  'url',  'source_url',  'preview_url'])),
            sourceUrl:  safeHttpUrl(pick(item,  ['source_url',  'sourceUrl',  'replacement_url',  'url'])),
            candidates:  asArray(candidates).map(normalizeCandidate),
            raw:  item
        };
    }
    function normalizeContractCandidate(candidate) {
        const artists = asArray(candidate.artists).filter((value) => typeof value === 'string' && value.trim());
        const spotifyTrackId = first(candidate.spotify_id);
        const automated = typeof candidate.automated_score === 'number' ? candidate.automated_score : null;
        return {
            title: first(candidate.title, 'Без названия'),
            artist: artists.join(', '),
            artistList: artists,
            album: first(candidate.album),
            url: safeHttpUrl(candidate.spotify_url) || (isSpotifyTrackId(spotifyTrackId) ? `https://open.spotify.com/track/${spotifyTrackId}` : ''),
            spotify_id: spotifyTrackId,
            score: automated === null ? '' : automated,
            scoreText: automated === null ? '' : `авто ${automated}`,
            duration_ms: candidate.duration_ms,
            title_match: '',
            artist_match: '',
            source_artist_match: null,
            isrc: first(candidate.isrc),
            availability: first(candidate.availability),
            matchSignals: Array.isArray(candidate.match_signals)
                ? candidate.match_signals.slice()
                : (isPlainObject(candidate.match_signals) ? { ...candidate.match_signals } : null),
            automatedScore: automated
        };
    }
    function normalizeContractTrack(item) {
        const artists = asArray(item.source_artists).filter((value) => typeof value === 'string' && value.trim());
        return {
            id: item.queue_id,
            queueId: item.queue_id,
            sourceId: item.source_id,
            schemaVersion: item.schema_version,
            generatedAt: first(item.generated_at),
            queueRunId: first(item.queue_run_id),
            sourceArtists: artists,
            durationMs: isFiniteNonNegative(item.source_duration_ms) && item.source_duration_ms > 0 ? item.source_duration_ms : null,
            title: first(item.source_title, 'Без названия'),
            artist: artists.join(', '),
            album: first(item.source_album),
            audioUrl: safeHttpUrl(item.replacement_url),
            sourceUrl: safeHttpUrl(item.replacement_url),
            candidates: asArray(item.candidates).map(normalizeContractCandidate),
            raw: item
        };
    }
    function  extractItems(parsed)  {
        if  (Array.isArray(parsed))  return  parsed;
        return  pick(parsed,  ['tracks',  'items',  'results',  'audit',  'records'],  []);
    }
    function  loadSaved()  {
        try  {
            const  saved  =  JSON.parse(localStorage.getItem(STORAGE_KEY)  ||  '{}');
            if  (saved.decisions)  state.decisions  =  saved.decisions;
            if  (saved.lastSelectedId)  state.lastSelectedId  =  saved.lastSelectedId;
            backfillDecisionIds();
        }  catch  {  /*  повреждённые  локальные  данные  не  мешают  новому  импорту  */  }
    }
    function backfillDecisionIds() {
        Object.values(state.decisions).forEach((entry) => {
            if (!entry || typeof entry !== 'object') return;
            const reviewStamp = new Date().toISOString();
            Object.values(entry.candidate_decisions || {}).forEach((value) => {
                if (!value || value.decision_id) return;
                value.decision_id = newDecisionId();
                if (!value.reviewed_at) value.reviewed_at = reviewStamp;
            });
            if (entry.source_decision && !entry.source_decision.decision_id) {
                entry.source_decision.decision_id = newDecisionId();
                if (!entry.source_decision.reviewed_at) entry.source_decision.reviewed_at = reviewStamp;
            }
        });
    }
    function  save()  {
        try  {
            localStorage.setItem(STORAGE_KEY,  JSON.stringify({  decisions:  state.decisions,  lastSelectedId:  state.selectedId  ||  state.lastSelectedId  }));
            return  true;
        }  catch  {
            showToast('Не удалось сохранить прогресс. Экспортируйте решения вручную.');
            return  false;
        }
    }
    function  decision(id)  {  return  state.decisions[id]  ||  {};  }
    function  currentTrack()  {  return  state.tracks.find((track)  =>  track.id  ===  state.selectedId);  }
    function  candidateId(candidate)  {
        return  spotifyId(candidate.url)  ||  (/^[A-Za-z0-9]{22}$/.test(first(candidate.spotify_id))  ?  first(candidate.spotify_id)  :  '');
    }
    function manualCandidates(saved) {
        return Array.isArray(saved.manual_candidates) ? saved.manual_candidates : [];
    }
    function newDecisionId() {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return `decision-${crypto.randomUUID()}`;
        return `decision-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }
    function effectiveCandidates(track, saved = decision(track.id)) {
        const base = track.candidates.slice();
        const known = new Set(base.map(candidateId).filter(Boolean));
        const extra = manualCandidates(saved)
            .filter((candidate) => { const id = candidateId(candidate); return id && !known.has(id); })
            .map((candidate) => { const id = candidateId(candidate); known.add(id); return { ...candidate, manual: true }; });
        const synthetic = Object.entries(saved.candidate_decisions || {})
            .filter(([id, value]) => value && value.status && CONTRACT.spotifyIdPattern.test(id) && !known.has(id))
            .map(([id, value]) => {
                known.add(id);
                return {
                    spotify_id: id,
                    title: 'Spotify-трек из решения',
                    artist: '',
                    artistList: [],
                    album: '',
                    url: `https://open.spotify.com/track/${id}`,
                    availability: value.availability || 'unknown',
                    isrc: '',
                    score: '',
                    scoreText: '',
                    duration_ms: null,
                    matchSignals: null,
                    synthetic: true
                };
            });
        return [...base, ...extra, ...synthetic];
    }
    function selectedCandidate(track, saved = decision(track.id)) {
        const candidates = effectiveCandidates(track, saved);
        const savedId = selection[track.id];
        return candidates.find((candidate) => candidateId(candidate) === savedId) || candidates[0] || null;
    }
    function candidateDecision(saved, spotifyTrackId) {
        const decisions = saved.candidate_decisions || {};
        return spotifyTrackId && decisions[spotifyTrackId] ? decisions[spotifyTrackId] : null;
    }
    function confirmedSpotifyIds(saved) {
        const decisions = saved.candidate_decisions || {};
        return Object.entries(decisions)
            .filter(([, value]) => value && value.status === 'confirmed')
            .map(([id]) => id)
            .filter((id) => CONTRACT.spotifyIdPattern.test(id));
    }
    function sourceDecision(saved) {
        return saved.source_decision && saved.source_decision.status === 'no_spotify_match' ? saved.source_decision : null;
    }
    function trackReplacementUrl(track) {
        return safeHttpUrl(track ? track.audioUrl || track.sourceUrl : '');
    }
    function isDecisionStale(entry, track) {
        const recorded = safeHttpUrl(entry && entry.replacement_url);
        const current = trackReplacementUrl(track);
        return !!recorded && !!current && recorded !== current;
    }
    function decisionPayload(entry) {
        return JSON.stringify({
            status: entry.status,
            availability: entry.availability || 'unknown',
            reason: entry.reason || '',
            markets: Array.isArray(entry.checked_markets) ? entry.checked_markets.slice().sort() : [],
            replacement_url: entry.replacement_url || ''
        });
    }
    function collectConfirmedConflicts() {
        const bySpotifyId = new Map();
        const conflicts = [];
        const register = (spotifyTrackId, sourceId) => {
            if (!spotifyTrackId || !sourceId) return;
            const known = bySpotifyId.get(spotifyTrackId);
            if (!known) { bySpotifyId.set(spotifyTrackId, sourceId); return; }
            if (known !== sourceId) conflicts.push({ spotify_id: spotifyTrackId, source_ids: [known, sourceId] });
        };
        state.tracks.forEach((track) => {
            const sourceId = track.sourceId || track.id;
            confirmedSpotifyIds(decision(track.id)).forEach((id) => register(id, sourceId));
        });
        Object.entries(state.decisions).forEach(([cardId, saved]) => {
            if (!saved || state.tracks.some((track) => track.id === cardId)) return;
            confirmedSpotifyIds(saved).forEach((id) => register(id, saved.source_id || ''));
        });
        return conflicts;
    }
    let confirmedConflicts = [];
    function cardStatus(track) {
        const saved = decision(track.id);
        if (confirmedSpotifyIds(saved).length) return 'confirmed';
        if (sourceDecision(saved)) return 'no_spotify_match';
        const values = Object.values(saved.candidate_decisions || {}).map((value) => value && value.status);
        if (values.includes('ambiguous')) return 'ambiguous';
        if (values.includes('rejected')) return 'rejected';
        if (saved.status) return 'legacy';
        return 'unchecked';
    }
    function derivedStatus(saved) {
        const confirmed = confirmedSpotifyIds(saved);
        if (confirmed.length) return 'confirmed';
        if (sourceDecision(saved)) return 'no_spotify_match';
        const values = Object.values(saved.candidate_decisions || {}).map((value) => value && value.status);
        if (values.includes('ambiguous')) return 'ambiguous';
        if (values.includes('rejected')) return 'rejected';
        return saved.status || null;
    }
    function  escapeHtml(value)  {  return  first(value).replace(/[&<>'"]/g,  (char)  =>  ({  '&':  '&amp;',  '<':  '&lt;',  '>':  '&gt;',  "'":  '&#39;',  '"':  '&quot;'  }[char]));  }
    function  link(url,  label  =  url)  {
        const  safeUrl  =  safeHttpUrl(url);
        return  safeUrl  ?  `<a  class="source-link"  href="${escapeHtml(safeUrl)}"  target="_blank"  rel="noopener  noreferrer">${escapeHtml(label)}</a>`  :  '';
    }
    function formatDuration(ms) {
        const value = Number(ms);
        if (!Number.isFinite(value) || value <= 0) return '';
        return `${Math.floor(value / 60000)}:${String(Math.floor(value / 1000) % 60).padStart(2, '0')}`;
    }
    function availabilityLabel(value) {
        const labels = { available: 'доступен в Spotify', region_unavailable: 'недоступен в регионе', unknown: 'доступность не проверена' };
        return labels[first(value)] || '';
    }
    const DIAGNOSTIC_SIGNALS = ['diagnostics', 'diagnostics_fallback', 'recheck_required'];
    function signalParts(signals, exclude = []) {
        if (Array.isArray(signals)) {
            return signals
                .filter((value) => typeof value === 'string' && !exclude.includes(value))
                .map((value) => first(value));
        }
        if (isPlainObject(signals)) {
            const renderValue = (value) => {
                if (typeof value === 'boolean') return value ? 'да' : 'нет';
                if (typeof value === 'object' && value !== null) return JSON.stringify(value);
                return first(value);
            };
            return Object.entries(signals)
                .filter(([key]) => !exclude.includes(key))
                .map(([key, value]) => `${key}: ${renderValue(value)}`);
        }
        return [];
    }
    function hasSignal(signals, name) {
        if (Array.isArray(signals)) return signals.includes(name);
        if (isPlainObject(signals)) return signals[name] === true || (typeof signals[name] === 'string' && !!signals[name]) || (typeof signals[name] === 'number' && signals[name] > 0);
        return false;
    }
    function signalValue(signals, name) {
        return isPlainObject(signals) ? signals[name] : undefined;
    }
    function trackIdsMarkup(track) {
        const parts = [];
        if (track.queueId) parts.push(`очередь ${track.queueId}`);
        if (track.sourceId) parts.push(`запись ${track.sourceId}`);
        return parts.length ? `<div class="track-ids">${escapeHtml(parts.join(' · '))}</div>` : '';
    }
    function diagnosticsBannerMarkup(candidates) {
        const lines = [];
        if (candidates.some((candidate) => hasSignal(candidate.matchSignals, 'diagnostics'))) {
            lines.push('Диагностическая карточка AntiCensor: расширение не смогло безопасно применить замену — проверьте пару вручную.');
        }
        if (candidates.some((candidate) => hasSignal(candidate.matchSignals, 'diagnostics_fallback'))) {
            lines.push('Кандидат получен через fallback на ожидаемую замену — сверяйте особенно внимательно.');
        }
        if (candidates.some((candidate) => hasSignal(candidate.matchSignals, 'recheck_required'))) {
            lines.push('Карточка требует повторной проверки: замена изменилась или появился новый кандидат.');
        }
        return lines.length ? `<div class="diagnostic-banner">${escapeHtml(lines.join(' '))}</div>` : '';
    }
    function previousReviewEntries(track) {
        const sourceId = track.sourceId || track.id;
        const currentUrl = trackReplacementUrl(track);
        return Object.entries(state.decisions).reduce((list, [cardId, saved]) => {
            if (!saved || cardId === track.id) return list;
            const otherTrack = state.tracks.find((item) => item.id === cardId);
            const source = sourceDecision(saved);
            const confirmed = confirmedSpotifyIds(saved);
            const entrySourceId = saved.source_id
                || (source && source.source_id)
                || (confirmed.length && saved.candidate_decisions[confirmed[0]] ? saved.candidate_decisions[confirmed[0]].source_id : '')
                || (otherTrack ? (otherTrack.sourceId || otherTrack.id) : '');
            if (entrySourceId !== sourceId) return list;
            if (!source && !confirmed.length) return list;
            const recordedUrl = safeHttpUrl((source && source.replacement_url) || (confirmed.length && saved.candidate_decisions[confirmed[0]] ? saved.candidate_decisions[confirmed[0]].replacement_url : ''));
            list.push({ cardId, hasSource: !!source, confirmed, recordedUrl, sameUrl: !!recordedUrl && !!currentUrl && recordedUrl === currentUrl });
            return list;
        }, []);
    }
    function previousDecisionMarkup(track) {
        const entries = previousReviewEntries(track);
        if (!entries.length) return '';
        const labels = entries.map((entry) => (entry.hasSource ? '«нет трека в Spotify»' : 'подтверждённый Spotify ID')).join(', ');
        const notes = [];
        if (entries.some((entry) => entry.sameUrl)) notes.push('новый кандидат требует перепроверки; прежнее решение сохранено до явного пересмотра');
        if (entries.some((entry) => entry.recordedUrl && !entry.sameUrl)) notes.push('прежнее решение относится к другой замене (URL изменился) и не отменяется автоматически');
        if (entries.some((entry) => !entry.recordedUrl)) notes.push('у прежнего решения нет записанного URL замены — сверьте вручную');
        return `<div class="previous-decision">Найдено прежнее решение по этой записи: ${escapeHtml(labels)}. ${escapeHtml(notes.join('; '))}.</div>`;
    }
    function loadDatabaseIndex() {
        if (!databaseIndexPromise) {
            databaseIndexPromise = fetch('https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json')
                .then((response) => {
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    return response.json();
                })
                .then((data) => {
                    const tracks = new Map();
                    for (const source of data.sources || []) {
                        const metadata = source.tracks || {};
                        for (const storage of source.tracksStorages || []) {
                            if (!storage.urlTemplate) continue;
                            for (const value of storage.trackIds || []) {
                                const id = String(typeof value === 'object' ? value.id : value);
                                if (!id || id === 'undefined' || tracks.has(id)) continue;
                                const info = metadata[id] || {};
                                const artists = asArray(info.artists || info.artist).map((artist) => typeof artist === 'string' ? artist : artist?.name).filter(Boolean);
                                const template = storage.urlTemplate.replace(/^https?:\/\//, '');
                                tracks.set(id, {
                                    id,
                                    title: first(info.title, 'Трек из базы'),
                                    artist: artists.join(', '),
                                    album: '',
                                    audioUrl: `https://${template.replaceAll('%%', encodeURIComponent(id))}`
                                });
                            }
                        }
                    }
                    if (!tracks.size) throw new Error('В индексе базы не найдены аудиофайлы');
                    return tracks;
                })
                .catch((error) => {
                    databaseIndexPromise = null;
                    throw error;
                });
        }
        return databaseIndexPromise;
    }
    async function renderReplacementPlayer(id) {
        const result = $('#replacement-result');
        const trackId = String(id || '').trim();
        if (!trackId) {
            result.innerHTML = '<p class="no-data">Введите ID трека.</p>';
            return;
        }
        if (!/^[0-9]+$/.test(trackId)) {
            result.innerHTML = '<p class="no-data">ID трека должен состоять из цифр.</p>';
            return;
        }
        result.innerHTML = '<p class="no-data">Загружаю индекс общей базы…</p>';
        try {
            const tracks = await loadDatabaseIndex();
            const track = tracks.get(trackId);
            if (!track) {
                result.innerHTML = '<p class="no-data">Трек с таким ID не найден в общей базе замен.</p>';
                return;
            }
            result.innerHTML = `<div class="player-track"><div class="card-label">ID записи: ${escapeHtml(track.id)}</div><div class="track-title">${escapeHtml(track.title)}</div><div class="track-artist">${escapeHtml(track.artist || 'Исполнитель не указан')}</div>${track.album ? `<div class="track-album">${escapeHtml(track.album)}</div>` : ''}<audio controls preload="metadata"><source src="${escapeHtml(track.audioUrl)}" type="audio/mp4">Браузер не поддерживает воспроизведение аудио.</audio><p class="field-hint player-status" aria-live="polite">Загружаю аудиофайл…</p>${link(track.audioUrl, 'Открыть аудио')}</div>`;
            const audio = result.querySelector('audio');
            const playerStatus = result.querySelector('.player-status');
            audio.addEventListener('loadedmetadata', () => { playerStatus.textContent = 'Аудио готово'; });
            audio.addEventListener('waiting', () => { playerStatus.textContent = 'Буферизую аудио…'; });
            audio.addEventListener('playing', () => { playerStatus.textContent = 'Воспроизводится'; });
            audio.addEventListener('error', () => { playerStatus.textContent = 'Не удалось загрузить или воспроизвести аудио. Попробуйте открыть файл напрямую.'; });
        } catch (error) {
            result.innerHTML = `<p class="no-data">Не удалось загрузить индекс общей базы. Проверьте подключение к интернету и повторите поиск. ${escapeHtml(error.message)}</p>`;
        }
    }
    function  googleSpotifySearch(track)  {  return  `https://www.google.com/search?q=${encodeURIComponent(`${track.title}  ${track.artist  ||  ''}  Spotify`)}`;  }
    function  spotifyId(value)  {
        const  text  =  first(value).trim();
        const  uriMatch  =  text.match(/^spotify:track:([A-Za-z0-9]{22})$/i);
        const  urlMatch  =  text.match(/^https:\/\/open\.spotify\.com\/track\/([A-Za-z0-9]{22})\/?(?:[?#].*)?$/i);
        return  uriMatch  ?  uriMatch[1]  :  (urlMatch  ?  urlMatch[1]  :  '');
    }

    /* Проверка контрактных JSONL. Ошибки блокируют импорт, предупреждения только сообщаются. */
    function isPlainObject(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
    function isFilledString(value) { return typeof value === 'string' && value.trim() !== ''; }
    function isSpotifyTrackId(value) { return typeof value === 'string' && CONTRACT.spotifyIdPattern.test(value); }
    function isSpotifyIdList(value) { return Array.isArray(value) && value.every(isSpotifyTrackId); }
    function isHttpsUrl(value) { return isFilledString(value) && safeHttpUrl(value) !== ''; }
    function isIsoTimestamp(value) { return isFilledString(value) && !Number.isNaN(Date.parse(value)); }
    function isStringList(value) { return Array.isArray(value) && value.every((item) => typeof item === 'string'); }
    function isFiniteNonNegative(value) { return typeof value === 'number' && Number.isFinite(value) && value >= 0; }
    function createIssueCollector() {
        const issues = [];
        return {
            issues,
            error(line, field, message) { issues.push({ line, severity: 'error', field, message }); },
            warn(line, field, message) { issues.push({ line, severity: 'warning', field, message }); }
        };
    }
    function formatIssue(issue) {
        const location = issue.line ? `Строка ${issue.line}` : 'Файл';
        return issue.field ? `${location} · ${issue.field}: ${issue.message}` : `${location} · ${issue.message}`;
    }
    function validateSchemaHeader(item, line, schema, recordType, report) {
        if (item.schema !== schema) report.error(line, 'schema', `ожидается «${schema}», получено «${first(item.schema, '—')}»`);
        if (item.schema_version !== CONTRACT.schemaVersion) {
            report.error(line, 'schema_version', `поддержана версия ${CONTRACT.schemaVersion}, получено «${first(item.schema_version, '—')}»; неизвестную версию обрабатывать нельзя`);
        }
        if (item.record_type !== recordType) report.error(line, 'record_type', `ожидается «${recordType}», получено «${first(item.record_type, '—')}»`);
    }
    function validateQueueCandidate(candidate, line, index, report) {
        const field = (name) => `candidates[${index}].${name}`;
        if (!isPlainObject(candidate)) { report.error(line, `candidates[${index}]`, 'кандидат должен быть JSON-объектом'); return; }
        if (!isSpotifyTrackId(candidate.spotify_id)) report.error(line, field('spotify_id'), 'обязательный Spotify ID должен состоять из 22 букв или цифр');
        if (candidate.spotify_url !== undefined && !isHttpsUrl(candidate.spotify_url)) report.warn(line, field('spotify_url'), 'ссылка должна быть полной HTTPS-ссылкой');
        ['title', 'album', 'isrc'].forEach((name) => {
            if (candidate[name] !== undefined && typeof candidate[name] !== 'string') report.warn(line, field(name), 'ожидается строка');
        });
        if (candidate.artists !== undefined && !isStringList(candidate.artists)) report.warn(line, field('artists'), 'ожидается массив строк');
        if (candidate.duration_ms !== undefined && !isFiniteNonNegative(candidate.duration_ms)) report.warn(line, field('duration_ms'), 'ожидается неотрицательное число миллисекунд');
        if (candidate.availability !== undefined && !CONTRACT.availability.includes(candidate.availability)) {
            report.warn(line, field('availability'), `ожидается одно из: ${CONTRACT.availability.join(', ')}`);
        }
        if (candidate.match_signals !== undefined && !isPlainObject(candidate.match_signals) && !isStringList(candidate.match_signals)) {
            report.warn(line, field('match_signals'), 'ожидается JSON-объект или массив строк');
        }
        if (candidate.automated_score !== undefined && typeof candidate.automated_score !== 'number') report.warn(line, field('automated_score'), 'ожидается число; оценка остаётся подсказкой');
    }
    function validateQueueItem(item, line, report) {
        if (!isPlainObject(item)) { report.error(line, '', 'запись очереди должна быть JSON-объектом'); return; }
        validateSchemaHeader(item, line, CONTRACT.queueSchema, CONTRACT.queueRecordType, report);
        if (!isFilledString(item.queue_id)) report.error(line, 'queue_id', 'обязательный строковый ID карточки отсутствует или пуст');
        if (!isFilledString(item.source_id)) {
            report.error(line, 'source_id', typeof item.source_id === 'number' ? 'source_id должен быть строкой, числовое значение запрещено' : 'обязательный строковый source_id отсутствует или пуст');
        }
        if (typeof item.source_title !== 'string') report.error(line, 'source_title', 'обязательное название исходной записи должно быть строкой');
        else if (!item.source_title.trim()) report.warn(line, 'source_title', 'название исходной записи пустое');
        if (!isStringList(item.source_artists)) report.error(line, 'source_artists', 'ожидается массив строк (может быть пустым)');
        if (!isHttpsUrl(item.replacement_url)) report.error(line, 'replacement_url', 'обязательный URL замены должен быть полной HTTPS-ссылкой');
        if (!Array.isArray(item.candidates)) report.error(line, 'candidates', 'ожидается массив кандидатов (может быть пустым)');
        else item.candidates.forEach((candidate, index) => validateQueueCandidate(candidate, line, index, report));
        if (item.generated_at !== undefined && !isIsoTimestamp(item.generated_at)) report.warn(line, 'generated_at', 'ожидается дата в формате ISO 8601');
        if (item.source_album !== undefined && typeof item.source_album !== 'string') report.warn(line, 'source_album', 'ожидается строка');
        if (item.source_duration_ms !== undefined && !isFiniteNonNegative(item.source_duration_ms)) report.warn(line, 'source_duration_ms', 'ожидается неотрицательное число миллисекунд');
        if (item.queue_run_id !== undefined && !isFilledString(item.queue_run_id)) report.warn(line, 'queue_run_id', 'ожидается непустая строка');
    }
    function validateDecisionRecord(item, line, report) {
        if (!isPlainObject(item)) { report.error(line, '', 'запись решения должна быть JSON-объектом'); return; }
        validateSchemaHeader(item, line, CONTRACT.decisionsSchema, CONTRACT.decisionRecordType, report);
        if (!isFilledString(item.decision_id)) report.error(line, 'decision_id', 'обязательный стабильный ID решения отсутствует или пуст');
        if (item.queue_id === undefined || item.queue_id === '') report.warn(line, 'queue_id', 'решение не связано с карточкой очереди');
        else if (!isFilledString(item.queue_id)) report.error(line, 'queue_id', 'queue_id должен быть непустой строкой');
        if (!isFilledString(item.source_id)) report.error(line, 'source_id', 'обязательный строковый source_id отсутствует или пуст');
        if (!isHttpsUrl(item.replacement_url)) report.error(line, 'replacement_url', 'обязательный URL замены должен быть полной HTTPS-ссылкой');
        if (!isIsoTimestamp(item.reviewed_at)) report.error(line, 'reviewed_at', 'обязательное время решения должно быть датой ISO 8601');
        const statusKnown = CONTRACT.statuses.includes(item.status);
        if (!statusKnown) report.error(line, 'status', `ожидается одно из: ${CONTRACT.statuses.join(', ')}`);
        const scopeKnown = CONTRACT.scopes.includes(item.scope);
        if (!scopeKnown) report.error(line, 'scope', `ожидается одно из: ${CONTRACT.scopes.join(', ')}`);
        const idsKnown = isSpotifyIdList(item.spotify_ids);
        if (!idsKnown) report.error(line, 'spotify_ids', 'ожидается массив Spotify ID по 22 буквы или цифры');
        if (statusKnown && scopeKnown && idsKnown) {
            if (item.scope === 'candidate') {
                if (item.status === 'no_spotify_match') report.error(line, 'scope', 'no_spotify_match допустим только со scope: source');
                if (item.spotify_ids.length !== 1) report.error(line, 'spotify_ids', 'решение по кандидату содержит ровно один Spotify ID');
            } else {
                if (item.status !== 'no_spotify_match') report.error(line, 'status', `${item.status} со scope: source не предусмотрен контрактом; используйте no_spotify_match`);
                if (item.spotify_ids.length !== 0) report.error(line, 'spotify_ids', 'решение уровня source содержит пустой spotify_ids');
            }
        }
        if (item.reason !== undefined && !isFilledString(item.reason)) report.warn(line, 'reason', 'ожидается непустая строка');
        if (item.availability !== undefined && !CONTRACT.availability.includes(item.availability)) {
            report.warn(line, 'availability', `ожидается одно из: ${CONTRACT.availability.join(', ')}`);
        }
        if (item.reviewer_note !== undefined && typeof item.reviewer_note !== 'string') report.warn(line, 'reviewer_note', 'ожидается строка');
        if (item.supersedes_decision_id !== undefined && !isFilledString(item.supersedes_decision_id)) report.warn(line, 'supersedes_decision_id', 'ожидается непустая строка');
        if (item.checked_markets !== undefined) {
            const marketsValid = Array.isArray(item.checked_markets) && item.checked_markets.every((market) => typeof market === 'string' && CONTRACT.marketPattern.test(market));
            if (!marketsValid) report.warn(line, 'checked_markets', 'ожидается массив кодов стран ISO 3166-1 alpha-2');
            else if (item.status !== 'no_spotify_match') report.warn(line, 'checked_markets', 'указывается только для no_spotify_match');
        }
        if (item.context_spotify_ids !== undefined && !isSpotifyIdList(item.context_spotify_ids)) report.warn(line, 'context_spotify_ids', 'ожидается массив Spotify ID');
    }
    function checkQueueDuplicates(records, report) {
        const seen = new Map();
        records.forEach((record) => {
            const queueId = isPlainObject(record.value) ? record.value.queue_id : '';
            if (!isFilledString(queueId)) return;
            if (seen.has(queueId)) report.error(record.line, 'queue_id', `queue_id «${queueId}» уже встречался в строке ${seen.get(queueId)}`);
            else seen.set(queueId, record.line);
        });
    }
    function checkDecisionConsistency(records, report) {
        const byDecisionId = new Map();
        const confirmedSources = new Map();
        records.forEach((record) => {
            const item = record.value;
            if (!isPlainObject(item)) return;
            if (isFilledString(item.decision_id)) {
                const previous = byDecisionId.get(item.decision_id);
                if (!previous) byDecisionId.set(item.decision_id, { line: record.line, value: item });
                else if (JSON.stringify(previous.value) === JSON.stringify(item)) report.warn(record.line, 'decision_id', `идемпотентный повтор строки ${previous.line}`);
                else report.error(record.line, 'decision_id', `decision_id «${item.decision_id}» повторён с другим содержимым (строка ${previous.line})`);
            }
            if (item.status === 'confirmed' && isSpotifyIdList(item.spotify_ids)) {
                item.spotify_ids.forEach((id) => {
                    const known = confirmedSources.get(id);
                    if (!known) confirmedSources.set(id, { line: record.line, source_id: first(item.source_id) });
                    else if (known.source_id !== first(item.source_id)) {
                        report.warn(record.line, 'spotify_ids', `Spotify ID ${id} подтверждён для разных source_id: ${known.source_id} (строка ${known.line}) и ${first(item.source_id)}; конфликт требует ручного разрешения`);
                    }
                });
            }
        });
    }
    function validateContractFile(schema, records) {
        const report = createIssueCollector();
        const validate = schema === CONTRACT.queueSchema ? validateQueueItem : validateDecisionRecord;
        records.forEach((record) => validate(record.value, record.line, report));
        if (schema === CONTRACT.queueSchema) checkQueueDuplicates(records, report);
        else checkDecisionConsistency(records, report);
        return report.issues;
    }
    function parseImportRecords(text, isJsonl) {
        const records = [];
        const issues = [];
        const pushIssue = (line, message) => issues.push({ line, severity: 'error', field: '', message });
        if (isJsonl) {
            text.split(/\r?\n/).forEach((rawLine, index) => {
                if (!rawLine.trim()) return;
                try { records.push({ value: JSON.parse(rawLine), line: index + 1 }); }
                catch (error) { pushIssue(index + 1, `строка не является корректным JSON: ${error.message}`); }
            });
            return { records, issues };
        }
        const parsed = JSON.parse(text);
        if (isPlainObject(parsed) && typeof parsed.schema === 'string') {
            records.push({ value: parsed, line: 1 });
            pushIssue(1, 'контрактный обмен использует JSONL: сохраните файл с расширением .jsonl, по одной записи на строку');
            return { records, issues };
        }
        const items = extractItems(parsed);
        if (Array.isArray(items)) items.forEach((value, index) => records.push({ value, line: index + 1 }));
        return { records, issues };
    }
    function detectContractSchema(records, issues) {
        const hasSchema = (record) => isPlainObject(record.value) && typeof record.value.schema === 'string';
        const schemaRecords = records.filter(hasSchema);
        if (!schemaRecords.length) return { schema: null, blocked: false };
        const legacy = records.find((record) => !hasSchema(record));
        if (legacy) {
            issues.push({ line: legacy.line, severity: 'error', field: 'schema', message: 'файл смешивает контрактные записи (с полем schema) и записи прежнего формата' });
            return { schema: null, blocked: true };
        }
        const schemas = Array.from(new Set(schemaRecords.map((record) => record.value.schema)));
        if (schemas.length > 1) {
            issues.push({ line: records[0].line, severity: 'error', field: 'schema', message: `в одном файле несколько схем: ${schemas.join(', ')}` });
            return { schema: null, blocked: true };
        }
        if (![CONTRACT.queueSchema, CONTRACT.decisionsSchema].includes(schemas[0])) {
            issues.push({ line: records[0].line, severity: 'error', field: 'schema', message: `неизвестная схема «${schemas[0]}»; поддержаны ${CONTRACT.queueSchema} и ${CONTRACT.decisionsSchema} версии ${CONTRACT.schemaVersion}` });
            return { schema: null, blocked: true };
        }
        return { schema: schemas[0], blocked: false };
    }
    function reportImportIssues(issues) {
        const errors = issues.filter((issue) => issue.severity === 'error');
        const warnings = issues.filter((issue) => issue.severity === 'warning');
        console.warn('[TrackReview] Диагностика импорта:', issues.map(formatIssue));
        const summary = `Ошибок: ${errors.length}, предупреждений: ${warnings.length}`;
        const preview = issues.slice(0, 2).map(formatIssue).join(' • ');
        const tail = issues.length > 2 ? ` • ещё ${issues.length - 2} — см. консоль` : '';
        showToast(`Импорт остановлен. ${summary}. ${preview}${tail}`, 9000);
    }
    function activateQueue() {
        state.filter = 'all';
        render();
        $('#export-button').disabled = false;
        $('#contract-export-button').disabled = false;
        $('#partner-export-button').disabled = false;
        $('#clear-button').disabled = false;
    }
    function importContractQueue(records, warningCount) {
        const tracks = records.map((record) => normalizeContractTrack(record.value));
        state.tracks = tracks;
        const savedTrack = tracks.find((track) => track.id === state.lastSelectedId);
        state.selectedId = savedTrack ? savedTrack.id : tracks[0].id;
        state.lastSelectedId = state.selectedId;
        if (!save()) return;
        activateQueue();
        const warningNote = warningCount ? `, предупреждений: ${warningCount}` : '';
        showToast(`Импортировано карточек очереди v1: ${tracks.length}${warningNote}`);
    }
    function importContractFile(schema, records, parseIssues) {
        const issues = [...parseIssues, ...validateContractFile(schema, records)];
        const errors = issues.filter((issue) => issue.severity === 'error');
        const warnings = issues.filter((issue) => issue.severity === 'warning');
        if (errors.length) { reportImportIssues(issues); return; }
        if (warnings.length) console.warn('[TrackReview] Предупреждения импорта:', warnings.map(formatIssue));
        if (schema === CONTRACT.queueSchema) { importContractQueue(records, warnings.length); return; }
        const warningNote = warnings.length ? `, предупреждений: ${warnings.length}` : '';
        showToast(`Проверка v1 пройдена: решения, записей ${records.length}${warningNote}. Импорт решений v1 подключается на следующем этапе; данные не изменены.`, 9000);
    }

    function  render()  {
        const  hasTracks  =  state.tracks.length  >  0;
        $('#empty-state').classList.toggle('hidden', hasTracks || activeTab !== 'review');
        $('#app-tabs').classList.remove('hidden');
        $('#review-layout').classList.toggle('hidden', !hasTracks || activeTab !== 'review');
        $('#player-panel').classList.toggle('hidden', activeTab !== 'player');
        if  (!hasTracks)  return;
        const counts = { confirmed: 0, rejected: 0, ambiguous: 0, no_spotify_match: 0 };
        let done = 0;
        state.tracks.forEach((track) => {
            const status = cardStatus(track);
            if (status !== 'unchecked') done += 1;
            if (counts[status] !== undefined) counts[status] += 1;
        });
        $('#queue-title').textContent  =  'Треки';
        $('#track-count').textContent  =  state.tracks.length;
        $('#progress-text').textContent  =  `${Math.round(done  /  state.tracks.length  *  100)}%`;
        $('#progress-bar-fill').style.width  =  `${done  /  state.tracks.length  *  100}%`;
        $('#checked-count').textContent  =  done;
        $('#total-count').textContent  =  state.tracks.length;
        $('#confirmed-count').textContent  =  counts.confirmed;
        $('#rejected-count').textContent  =  counts.rejected;
        $('#ambiguous-count').textContent  =  counts.ambiguous;
        $('#no-match-count').textContent  =  counts.no_spotify_match;
        confirmedConflicts = collectConfirmedConflicts();
        renderFilters();  renderList();  renderReview();
        if (activeTab === 'player' && state.selectedId) {
            const track = state.tracks.find((item) => item.id === state.selectedId);
            const numericId = track && /^[0-9]+$/.test(first(track.sourceId)) ? first(track.sourceId) : '';
            if (numericId) {
                $('#replacement-id').value = numericId;
                renderReplacementPlayer(numericId);
            }
        }
    }
    function  renderFilters()  {
        $('#status-filters').innerHTML  =  statuses.map(([key,  label])  =>  {
            const  count  =  key  ===  'all'  ?  state.tracks.length  :  state.tracks.filter((track)  =>  cardStatus(track)  ===  key).length;
            return  `<button  class="filter  ${state.filter  ===  key  ?  'active'  :  ''}"  data-filter="${key}"  type="button">${label}  ${count}</button>`;
        }).join('');
        document.querySelectorAll('[data-filter]').forEach((button)  =>  button.addEventListener('click',  ()  =>  {  state.filter  =  button.dataset.filter;  render();  }));
    }
    function  renderList()  {
        const query = state.search.trim().toLocaleLowerCase();
        const tracks = state.tracks.filter((track) => {
            const status = cardStatus(track);
            const matchesStatus = state.filter === 'all' || status === state.filter;
            const candidateText = track.candidates.map((candidate) => [candidate.title, candidate.artist, candidate.album, candidate.isrc, candidate.availability].join(' '));
            const searchable = [track.id, track.queueId, track.sourceId, track.title, track.artist, track.album, ...track.sourceArtists, ...candidateText].join(' ').toLocaleLowerCase();
            return matchesStatus && (!query || searchable.includes(query));
        });
        $('#track-list').innerHTML  =  tracks.length  ?  tracks.map((track)  =>  {
            const  status  =  cardStatus(track);
            return  `<button  class="track-item  ${track.id  ===  state.selectedId  ?  'selected'  :  ''}"  data-track="${escapeHtml(track.id)}"  type="button"><div  class="track-item-title"><span  class="status-dot  ${status}"></span>${escapeHtml(track.title)}</div><div  class="track-item-meta">${escapeHtml(track.artist  ||  'Исполнитель  не  указан')}  ·  ${statusNames[status]  ||  'Не  проверено'}</div></button>`;
        }).join('')  :  '<div  class="no-data">В  этом  фильтре  пока  нет  треков.</div>';
        document.querySelectorAll('[data-track]').forEach((button)  =>  button.addEventListener('click',  ()  =>  {  state.selectedId  =  button.dataset.track;  state.lastSelectedId  =  state.selectedId;  save();  render();  }));
    }
    function candidateRowMarkup(track, candidate, saved, selectedId) {
        const id = candidateId(candidate);
        const candidateUrl = safeHttpUrl(candidate.url) || (id ? `https://open.spotify.com/track/${id}` : '');
        const duration = formatDuration(candidate.duration_ms);
        const decisionValue = candidateDecision(saved, id);
        const decisionLabels = { confirmed: 'Подтверждён', rejected: 'Отклонён', ambiguous: 'Спорно' };
        const decisionChip = decisionValue && decisionLabels[decisionValue.status]
            ? `<span class="candidate-status status-${decisionValue.status}">${decisionLabels[decisionValue.status]}</span>` : '';
        const staleChip = decisionValue && isDecisionStale(decisionValue, track)
            ? '<span class="candidate-status status-stale" title="Замена изменилась после проверки">URL замены изменился</span>' : '';
        const diagnosticChips = [
            hasSignal(candidate.matchSignals, 'diagnostics') ? '<span class="candidate-status status-diagnostic" title="Карточка диагностики AntiCensor">Диагностика</span>' : '',
            hasSignal(candidate.matchSignals, 'diagnostics_fallback') ? '<span class="candidate-status status-fallback" title="Кандидат найден через fallback на ожидаемую замену">Fallback</span>' : '',
            hasSignal(candidate.matchSignals, 'recheck_required') ? '<span class="candidate-status status-recheck" title="Карточка требует повторной проверки">Перепроверить</span>' : ''
        ].join('');
        const artistSignal = signalValue(candidate.matchSignals, 'artist');
        const sourceArtistMatch = typeof artistSignal === 'boolean'
            ? (artistSignal ? 'артист совпал' : '')
            : (candidate.source_artist_match === true ? 'артист совпал' : '');
        const signals = [
            sourceArtistMatch,
            candidate.title_match ? `название: ${candidate.title_match}` : '',
            duration,
            candidate.isrc ? `ISRC: ${candidate.isrc}` : '',
            availabilityLabel(candidate.availability),
            ...signalParts(candidate.matchSignals, ['artist', ...DIAGNOSTIC_SIGNALS]).slice(0, 4)
        ].filter(Boolean);
        const scoreMarkup = candidate.scoreText ? `<span class="candidate-score" title="Автоматическая оценка — подсказка, не подтверждение">${escapeHtml(candidate.scoreText)}</span>` : '';
        const selected = !!id && id === selectedId;
        const manualNote = candidate.synthetic ? ' · из импортированного решения' : (candidate.manual ? ' · добавлен вручную' : '');
        return `<label class="candidate ${selected ? 'selected' : ''}"><input type="radio" name="candidate" value="${escapeHtml(id)}" ${selected ? 'checked' : ''} ${id ? '' : 'disabled'}><span class="candidate-main"><span class="candidate-title">${escapeHtml(candidate.title)}</span><span class="candidate-meta">${escapeHtml([candidate.artist, candidate.album, ...signals].filter(Boolean).join('  ·  ') || 'Данные исполнителя не указаны')}${manualNote}</span></span>${diagnosticChips}${decisionChip}${staleChip}${scoreMarkup}<span class="candidate-actions">${candidateUrl ? `<a class="candidate-link" href="${escapeHtml(candidateUrl)}" target="_blank" rel="noopener noreferrer">Веб</a>` : ''}${id ? `<a class="candidate-play" href="spotify:track:${escapeHtml(id)}" title="Открыть в приложении Spotify">▶ В приложении</a>` : ''}</span></label>`;
    }
    function decisionMarkup(track, saved, selected) {
        const selectedId = selected ? candidateId(selected) : '';
        const target = selected
            ? `Решение для: <b>${escapeHtml(selected.title)}</b>${selected.artist ? ' · ' + escapeHtml(selected.artist) : ''}${selectedId ? ` · <code>${escapeHtml(selectedId)}</code>` : ''}`
            : 'Кандидат не выбран: выберите Spotify-трек в списке, чтобы принять решение.';
        const decisionValue = candidateDecision(saved, selectedId);
        const button = (key, label, className) => `<button class="decision ${className} ${decisionValue && decisionValue.status === key ? 'active' : ''}" data-candidate-decision="${key}" type="button" ${selectedId ? '' : 'disabled'}>${label}</button>`;
        const source = sourceDecision(saved);
        const trackSourceId = track.sourceId || track.id;
        const crossConflicts = confirmedConflicts.filter((conflict) => conflict.source_ids.includes(trackSourceId));
        const staleCount = Object.values(saved.candidate_decisions || {}).filter((value) => isDecisionStale(value, track)).length
            + (source && isDecisionStale(source, track) ? 1 : 0);
        const conflicts = [];
        if (source && confirmedSpotifyIds(saved).length) conflicts.push('Решение «нет трека в Spotify» конфликтует с подтверждённым кандидатом: нужна повторная проверка.');
        if (crossConflicts.length) conflicts.push('Один Spotify ID подтверждён для разных записей — конфликт требует ручного разрешения.');
        if (staleCount) conflicts.push('Замена изменилась после проверки: решение помечено для повторной проверки и не подтверждает новую замену автоматически.');
        const conflictMarkup = conflicts.length ? `<div class="conflict-banner">${escapeHtml(conflicts.join(' '))}</div>` : '';
        const legacy = saved.status && !source && !Object.keys(saved.candidate_decisions || {}).length
            ? `<div class="legacy-note">Прежнее решение старой версии: <b>${escapeHtml(legacyStatusLabels[saved.status] || saved.status)}</b>. Оно сохранено в данных, но не участвует в новом формате — при необходимости примите решение заново.</div>`
            : '';
        return `<div class="decision-box"><div class="section-heading"><h3>Решение по выбранному кандидату</h3><span>${escapeHtml(statusNames[cardStatus(track)] || 'Не проверено')}</span></div><div class="decision-target">${target}</div>${conflictMarkup}${legacy}<div class="decision-buttons">${button('confirmed', 'Подтвердить', 'decision-confirmed')}${button('rejected', 'Отклонить кандидата', 'decision-mismatch')}${button('ambiguous', 'Спорно', 'decision-uncertain')}<button class="decision decision-skip" data-skip="1" type="button">Пропустить</button></div><div class="source-decision"><div class="section-heading"><h3>Проверка записи</h3><span>Решение уровня источника</span></div><div class="decision-buttons"><button class="decision decision-source ${source ? 'active' : ''}" data-source-decision="no_spotify_match" type="button">Нет трека в Spotify</button>${source ? '<button class="button button-quiet" data-source-decision="clear" type="button">Снять это решение</button>' : ''}</div><p class="field-hint">Только если проверка завершена и Spotify-соответствия не найдено. Пустая очередь сама по себе такого решения не даёт, а аудиозамена при этом может быть верной.</p></div><ul class="decision-help"><li><strong>Подтвердить:</strong> выбранный Spotify-трек подходит именно этой аудиозамене.</li><li><strong>Отклонить кандидата:</strong> этот Spotify-трек не является нужным оригиналом; остальные кандидаты остаются на проверке.</li><li><strong>Спорно:</strong> по выбранному кандидату пока нельзя принять решение.</li><li><strong>Нет трека в Spotify:</strong> проверка завершена, соответствия нет; это не означает, что аудиозамена неверна.</li><li><strong>Пропустить:</strong> перейти к другой непроверенной карточке без сохранения решения.</li></ul><textarea id="notes" class="notes" placeholder="Заметка (необязательно)">${escapeHtml(saved.notes || '')}</textarea></div>`;
    }
    function  renderReview()  {
        const  track  =  currentTrack()  ||  state.tracks[0];
        if  (!track)  return;
        state.selectedId  =  track.id;
        state.lastSelectedId  =  track.id;
        const  saved  =  decision(track.id);
        const candidates = effectiveCandidates(track, saved);
        const selected = selectedCandidate(track, saved);
        const selectedId = selected ? candidateId(selected) : '';
        if (selectedId) selection[track.id] = selectedId;
        const candidateMarkup = candidates.length
            ? candidates.map((candidate) => candidateRowMarkup(track, candidate, saved, selectedId)).join('')
            : '<div class="no-data">Кандидаты не найдены в импортированных данных.</div>';
        const sourceDuration = formatDuration(track.durationMs);
        $('#review-content').innerHTML = `<div class="review-header"><div><p class="eyebrow">Проверка соответствия</p><h2>${escapeHtml(track.title)}</h2>${trackIdsMarkup(track)}</div><span class="review-index">${state.tracks.indexOf(track) + 1} / ${state.tracks.length}</span></div>${diagnosticsBannerMarkup(candidates)}${previousDecisionMarkup(track)}<div class="source-grid"><div class="source-card"><div class="card-label">Исходный трек</div><div class="track-title">${escapeHtml(track.title)}</div><div class="track-artist">${escapeHtml(track.artist || 'Исполнитель не указан')}</div>${track.album ? `<div class="track-album">${escapeHtml(track.album)}</div>` : ''}${sourceDuration ? `<div class="track-meta">Длительность источника: ${sourceDuration}</div>` : ''}<div class="source-actions">${link(track.sourceUrl, 'Открыть исходную ссылку')}<a class="button search-button" href="${escapeHtml(googleSpotifySearch(track))}" target="_blank" rel="noreferrer">Искать в Google: Spotify</a></div></div><div class="source-card"><div class="card-label">Ссылка замены / аудио</div><div class="track-title">Прослушивание</div>${track.audioUrl ? `<audio controls preload="metadata" src="${escapeHtml(track.audioUrl)}"></audio>${link(track.audioUrl, 'Открыть URL')}` : '<p class="track-album">URL аудио не указан</p>'}</div></div><div class="section-heading"><h3>Spotify-кандидаты</h3><span>Выберите кандидата, затем решение</span></div><div class="candidates">${candidateMarkup}</div><div class="manual-match"><div class="section-heading"><h3>Добавить Spotify-трек вручную</h3><span>Если нужного кандидата нет в списке</span></div><div class="manual-row"><input id="spotify-id" class="spotify-input" type="text" value="" placeholder="Spotify URI или ссылка"><button id="open-manual" class="button" type="button">Открыть в Spotify</button><button id="add-manual" class="button" type="button">Добавить в кандидаты</button></div><p class="field-hint">Добавленный трек появится в списке кандидатов; решение по нему принимается теми же кнопками.</p></div>${decisionMarkup(track, saved, selected)}`;
        document.querySelectorAll('input[name="candidate"]').forEach((input) => input.addEventListener('change', () => {
            selection[track.id] = input.value;
            renderReview();
        }));
        document.querySelectorAll('[data-candidate-decision]').forEach((button) => button.addEventListener('click', () => setCandidateDecision(button.dataset.candidateDecision)));
        document.querySelectorAll('[data-source-decision]').forEach((button) => button.addEventListener('click', () => {
            if (button.dataset.sourceDecision === 'clear') clearSourceDecision();
            else setSourceDecision();
        }));
        document.querySelector('[data-skip]').addEventListener('click', skipToNextUnchecked);
        $('#add-manual').addEventListener('click', addManualCandidate);
        $('#open-manual').addEventListener('click', openManualSpotify);
        $('#notes').addEventListener('change',  (event)  =>  {  state.decisions[track.id]  =  {  ...decision(track.id),  notes:  event.target.value  };  save();  });
    }
    function setCandidateDecision(status) {
        if (!['confirmed', 'rejected', 'ambiguous'].includes(status)) return;
        const track = currentTrack();
        const candidate = selectedCandidate(track);
        const spotifyTrackId = candidate ? candidateId(candidate) : '';
        if (!spotifyTrackId) { showToast('Выберите Spotify-кандидата с корректным ID'); return; }
        const saved = decision(track.id);
        const decisions = saved.candidate_decisions || {};
        const existing = decisions[spotifyTrackId];
        if (existing && existing.status === status) {
            showToast(`Решение уже сохранено: ${statusNames[status] || status}`);
            return;
        }
        const availability = CONTRACT.availability.includes(candidate.availability) ? candidate.availability : 'unknown';
        const entry = {
            status,
            availability,
            reviewed_at: new Date().toISOString(),
            decision_id: newDecisionId(),
            source_id: track.sourceId || track.id,
            replacement_url: trackReplacementUrl(track),
            ...(existing && existing.decision_id ? { supersedes_decision_id: existing.decision_id } : {})
        };
        state.decisions[track.id] = {
            ...saved,
            candidate_decisions: { ...decisions, [spotifyTrackId]: entry }
        };
        if (save()) { render(); showToast(`Сохранено для ${spotifyTrackId}: ${statusNames[status] || status}`); }
    }
    function setSourceDecision() {
        const track = currentTrack();
        if (!track) return;
        const saved = decision(track.id);
        if (sourceDecision(saved)) { showToast('Решение «нет трека в Spotify» уже сохранено'); return; }
        if (!confirm('Отметить, что трека нет в Spotify по итогам проверки? Это решение уровня записи и не отменяет проверку аудиозамены.')) return;
        if (confirmedSpotifyIds(saved).length && !confirm('Для этой записи уже есть подтверждённый Spotify ID. Сохранить противоречащее решение «нет в Spotify»?')) return;
        state.decisions[track.id] = {
            ...saved,
            source_decision: {
                status: 'no_spotify_match',
                reason: 'not_found_after_search',
                reviewed_at: new Date().toISOString(),
                decision_id: newDecisionId(),
                source_id: track.sourceId || track.id,
                replacement_url: trackReplacementUrl(track)
            }
        };
        if (save()) { render(); showToast('Сохранено: нет трека в Spotify'); }
    }
    function clearSourceDecision() {
        const track = currentTrack();
        if (!track || !sourceDecision(decision(track.id))) return;
        const saved = { ...decision(track.id) };
        delete saved.source_decision;
        state.decisions[track.id] = saved;
        if (save()) { render(); showToast('Решение уровня источника снято'); }
    }
    function addManualCandidate() {
        const track = currentTrack();
        const value = $('#spotify-id').value.trim();
        const spotifyTrackId = spotifyId(value);
        if (!spotifyTrackId) { showToast('Введите корректную Spotify-ссылку или URI трека'); return; }
        const saved = decision(track.id);
        const known = effectiveCandidates(track, saved).map(candidateId);
        const manualList = manualCandidates(saved);
        const next = known.includes(spotifyTrackId) ? manualList : [...manualList, {
            spotify_id: spotifyTrackId,
            title: 'Добавлен вручную',
            artist: '',
            album: '',
            url: `https://open.spotify.com/track/${spotifyTrackId}`,
            availability: 'unknown',
            isrc: '',
            score: '',
            scoreText: '',
            duration_ms: null,
            matchSignals: null,
            manual: true
        }];
        if (!known.includes(spotifyTrackId)) state.decisions[track.id] = { ...saved, manual_candidates: next };
        selection[track.id] = spotifyTrackId;
        if (!save()) return;
        render();
        showToast(known.includes(spotifyTrackId) ? 'Этот Spotify ID уже есть в кандидатах' : 'Spotify-трек добавлен в кандидаты');
    }
    function openManualSpotify() {
        const spotifyTrackId = spotifyId($('#spotify-id').value.trim());
        if (!spotifyTrackId) { showToast('Введите корректную Spotify-ссылку или URI трека'); return; }
        window.open(`https://open.spotify.com/track/${spotifyTrackId}`, '_blank', 'noopener');
    }
    function skipToNextUnchecked() {
        const currentId = state.selectedId;
        const unchecked = state.tracks.filter((track) => track.id !== currentId && cardStatus(track) === 'unchecked');
        if (!unchecked.length) { showToast('Других непроверенных карточек не осталось'); return; }
        const currentIndex = state.tracks.findIndex((track) => track.id === currentId);
        const next = unchecked.find((track) => state.tracks.indexOf(track) > currentIndex) || unchecked[0];
        state.selectedId = next.id;
        state.lastSelectedId = next.id;
        if (save()) { render(); showToast('Пропущено без решения: открыта следующая непроверенная карточка'); }
    }
    function  showToast(message,  duration  =  2200)  {  const  toast  =  $('#toast');  toast.textContent  =  message;  toast.classList.add('show');  clearTimeout(showToast.timer);  showToast.timer  =  setTimeout(()  =>  toast.classList.remove('show'),  duration);  }
    function importLegacyRecords(items) {
        if (!Array.isArray(items) || !items.length) throw new Error('В файле не найден список треков.');
        if (items.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) throw new Error('Каждая запись должна быть JSON-объектом.');
        const normalizedTracks = items.map(normalizeTrack);
        const trackIds = normalizedTracks.map((track) => track.id);
        if (new Set(trackIds).size !== trackIds.length) throw new Error('В файле есть повторяющиеся ID. Сделайте их уникальными перед импортом.');
        if (normalizedTracks.some((track) => !track.id || track.id.startsWith('track-'))) throw new Error('Не удалось определить постоянный ID для одной или нескольких записей. Добавьте поле id и импортируйте файл снова.');
        state.tracks = normalizedTracks;
        const savedTrack = state.tracks.find((track) => track.id === state.lastSelectedId);
        state.selectedId = savedTrack ? savedTrack.id : state.tracks[0].id;
        state.lastSelectedId = state.selectedId;
        if (!save()) return;
        activateQueue();
        showToast(`Импортировано треков: ${state.tracks.length}`);
    }
    function resolveDecisionTarget(line) {
        if (line.queue_id) {
            const track = state.tracks.find((item) => item.queueId === line.queue_id);
            return track ? { track } : { pendingId: line.queue_id };
        }
        const matches = state.tracks.filter((item) => (item.sourceId || item.id) === line.source_id);
        return matches.length === 1 ? { track: matches[0] } : null;
    }
    function classifyDecisionChange(slot, incoming) {
        if (!slot) return 'add';
        if (slot.decision_id === incoming.decision_id) {
            return decisionPayload(slot) === decisionPayload(incoming) ? 'unchanged' : 'conflict';
        }
        if (incoming.supersedes_decision_id && incoming.supersedes_decision_id === slot.decision_id) return 'update';
        return decisionPayload(slot) === decisionPayload(incoming) ? 'unchanged' : 'conflict';
    }
    function planDecisionImport(records) {
        const plan = { added: 0, updated: 0, unchanged: 0, stale: 0, changes: [], conflicts: [] };
        const incomingConfirmed = new Map();
        records.forEach((record) => {
            const line = record.value;
            const target = resolveDecisionTarget(line);
            if (!target) {
                plan.conflicts.push({ line: record.line, message: 'не удалось связать с карточкой: нет queue_id и source_id не совпал однозначно' });
                return;
            }
            const track = target.track || null;
            const cardId = track ? track.id : target.pendingId;
            const cardSourceId = track ? (track.sourceId || track.id) : first(line.source_id);
            if (line.source_id !== cardSourceId) {
                plan.conflicts.push({ line: record.line, message: `source_id «${line.source_id}» не совпадает с карточкой «${cardSourceId}»` });
                return;
            }
            const saved = state.decisions[cardId] || {};
            const slot = line.scope === 'source'
                ? (saved.source_decision || null)
                : ((saved.candidate_decisions || {})[line.spotify_ids[0]] || null);
            const incoming = {
                status: line.status,
                availability: line.availability,
                reason: line.reason,
                checked_markets: line.checked_markets,
                reviewed_at: line.reviewed_at,
                decision_id: line.decision_id,
                supersedes_decision_id: line.supersedes_decision_id,
                replacement_url: safeHttpUrl(line.replacement_url),
                source_id: line.source_id,
                reviewer_note: line.reviewer_note
            };
            if (track && isDecisionStale(incoming, track)) plan.stale += 1;
            const change = classifyDecisionChange(slot, incoming);
            if (change === 'conflict') {
                const reason = slot && slot.decision_id === incoming.decision_id
                    ? 'тот же decision_id с другим содержимым'
                    : 'противоречит сохранённому решению без supersedes_decision_id';
                plan.conflicts.push({ line: record.line, message: reason });
                return;
            }
            if (change === 'unchanged') { plan.unchanged += 1; return; }
            if (line.status === 'confirmed' && line.scope === 'candidate') {
                const spotifyKey = line.spotify_ids[0];
                const knownIncoming = incomingConfirmed.get(spotifyKey);
                if (knownIncoming && knownIncoming !== line.source_id) {
                    plan.conflicts.push({ line: record.line, message: `Spotify ID ${spotifyKey} подтверждён в файле для разных source_id` });
                    return;
                }
                incomingConfirmed.set(spotifyKey, line.source_id);
                const other = state.tracks.find((item) => item.id !== cardId
                    && confirmedSpotifyIds(decision(item.id)).includes(spotifyKey)
                    && (item.sourceId || item.id) !== line.source_id);
                if (other) {
                    plan.conflicts.push({ line: record.line, message: `Spotify ID ${spotifyKey} уже подтверждён для другой записи (${other.sourceId || other.id})` });
                    return;
                }
            }
            plan.changes.push({ line: record.line, cardId, incoming, isSource: line.scope === 'source', spotifyId: line.spotify_ids[0] });
            if (change === 'add') plan.added += 1;
            else plan.updated += 1;
        });
        return plan;
    }
    function applyDecisionPlan(plan) {
        plan.changes.forEach((change) => {
            const saved = { ...(state.decisions[change.cardId] || {}) };
            const entry = {
                status: change.incoming.status,
                reviewed_at: change.incoming.reviewed_at,
                decision_id: change.incoming.decision_id,
                source_id: change.incoming.source_id,
                replacement_url: change.incoming.replacement_url
            };
            if (change.incoming.supersedes_decision_id) entry.supersedes_decision_id = change.incoming.supersedes_decision_id;
            if (change.isSource) {
                entry.reason = change.incoming.reason || 'not_found_after_search';
                if (Array.isArray(change.incoming.checked_markets) && change.incoming.checked_markets.length) entry.checked_markets = change.incoming.checked_markets;
                saved.source_decision = entry;
            } else {
                entry.availability = CONTRACT.availability.includes(change.incoming.availability) ? change.incoming.availability : 'unknown';
                if (change.incoming.reason) entry.reason = change.incoming.reason;
                saved.candidate_decisions = { ...(saved.candidate_decisions || {}), [change.spotifyId]: entry };
            }
            if (change.incoming.reviewer_note) saved.notes = change.incoming.reviewer_note;
            state.decisions[change.cardId] = saved;
        });
    }
    function importDecisionsFile(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsedFile = parseImportRecords(reader.result, file.name.toLowerCase().endsWith('.jsonl'));
                const detection = detectContractSchema(parsedFile.records, parsedFile.issues);
                if (detection.blocked) { reportImportIssues(parsedFile.issues); return; }
                if (detection.schema !== CONTRACT.decisionsSchema) {
                    showToast('Ожидается файл решений JSONL со схемой spotify-track-review-decisions', 7000);
                    return;
                }
                const issues = [...parsedFile.issues, ...validateContractFile(detection.schema, parsedFile.records)];
                if (issues.some((issue) => issue.severity === 'error')) { reportImportIssues(issues); return; }
                const plan = planDecisionImport(parsedFile.records);
                if (plan.conflicts.length) {
                    console.warn('[TrackReview] Конфликты импорта решений:', plan.conflicts);
                    const preview = plan.conflicts.slice(0, 2).map((item) => `Строка ${item.line}: ${item.message}`).join(' • ');
                    const tail = plan.conflicts.length > 2 ? ` • ещё ${plan.conflicts.length - 2} — см. консоль` : '';
                    showToast(`Импорт решений остановлен: конфликтов ${plan.conflicts.length}. ${preview}${tail}`, 9000);
                    return;
                }
                if (!plan.changes.length) {
                    showToast(`Новых решений нет: без изменений ${plan.unchanged}${plan.stale ? `, требуют повторной проверки: ${plan.stale}` : ''}`, 6000);
                    return;
                }
                const staleNote = plan.stale ? `\nТребуют повторной проверки из-за изменившейся замены: ${plan.stale}.` : '';
                if (!confirm(`Применить решения?\nНовых: ${plan.added}, обновлённых: ${plan.updated}, без изменений: ${plan.unchanged}.${staleNote}`)) return;
                applyDecisionPlan(plan);
                if (save()) { render(); showToast(`Решения применены: новых ${plan.added}, обновлённых ${plan.updated}, без изменений ${plan.unchanged}`, 6000); }
            } catch (error) { showToast(`Ошибка импорта решений: ${error.message}`, 9000); }
        };
        reader.readAsText(file);
    }
    function importFile(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsedFile = parseImportRecords(reader.result, file.name.toLowerCase().endsWith('.jsonl'));
                const detection = detectContractSchema(parsedFile.records, parsedFile.issues);
                if (detection.schema) { importContractFile(detection.schema, parsedFile.records, parsedFile.issues); return; }
                if (detection.blocked || parsedFile.issues.some((issue) => issue.severity === 'error')) { reportImportIssues(parsedFile.issues); return; }
                importLegacyRecords(parsedFile.records.map((record) => record.value));
            } catch (error) { showToast(`Ошибка импорта: ${error.message}`, 9000); }
        };
        reader.readAsText(file);
    }
    function  alternativeSpotifyIds(saved)  {
        return (Array.isArray(saved.alternative_spotify_urls) ? saved.alternative_spotify_urls : [])
            .map(spotifyId).filter(Boolean);
    }
    function  downloadJson(filename, value)  {
        const  blob  =  new  Blob([JSON.stringify(value, null, 2)],  {  type:  'application/json'  });
        const  url  =  URL.createObjectURL(blob);  const  anchor  =  document.createElement('a');
        anchor.href  =  url;  anchor.download  =  filename;  anchor.click();  URL.revokeObjectURL(url);
    }
    function downloadText(filename, text, mime) {
        const blob = new Blob([text], { type: mime || 'application/x-ndjson' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        URL.revokeObjectURL(url);
    }
    function buildContractDecisions() {
        const lines = [];
        const skipped = { withoutDecisions: 0, legacy: 0, withoutUrl: 0 };
        state.tracks.forEach((track) => {
            const saved = decision(track.id);
            const candidateEntries = Object.entries(saved.candidate_decisions || {}).filter(([, value]) => value && value.status);
            const source = sourceDecision(saved);
            if (!candidateEntries.length && !source) {
                if (saved.status) skipped.legacy += 1;
                else skipped.withoutDecisions += 1;
                return;
            }
            const replacementUrl = trackReplacementUrl(track);
            if (!replacementUrl) { skipped.withoutUrl += 1; return; }
            const base = {
                schema: CONTRACT.decisionsSchema,
                schema_version: CONTRACT.schemaVersion,
                record_type: CONTRACT.decisionRecordType,
                source_id: track.sourceId || track.id,
                replacement_url: replacementUrl
            };
            if (track.queueId) base.queue_id = track.queueId;
            if (saved.notes) base.reviewer_note = saved.notes;
            candidateEntries.forEach(([spotifyTrackId, value]) => {
                lines.push({
                    schema: base.schema,
                    schema_version: base.schema_version,
                    record_type: base.record_type,
                    decision_id: value.decision_id,
                    ...(base.queue_id ? { queue_id: base.queue_id } : {}),
                    source_id: base.source_id,
                    replacement_url: safeHttpUrl(value.replacement_url) || base.replacement_url,
                    status: value.status,
                    scope: 'candidate',
                    spotify_ids: [spotifyTrackId],
                    reviewed_at: value.reviewed_at,
                    ...(value.availability ? { availability: value.availability } : {}),
                    ...(value.reason ? { reason: value.reason } : {}),
                    ...(base.reviewer_note ? { reviewer_note: base.reviewer_note } : {}),
                    ...(value.supersedes_decision_id ? { supersedes_decision_id: value.supersedes_decision_id } : {})
                });
            });
            if (source) {
                lines.push({
                    schema: base.schema,
                    schema_version: base.schema_version,
                    record_type: base.record_type,
                    decision_id: source.decision_id,
                    ...(base.queue_id ? { queue_id: base.queue_id } : {}),
                    source_id: base.source_id,
                    replacement_url: safeHttpUrl(source.replacement_url) || base.replacement_url,
                    status: 'no_spotify_match',
                    scope: 'source',
                    spotify_ids: [],
                    reviewed_at: source.reviewed_at,
                    reason: source.reason || 'not_found_after_search',
                    ...(Array.isArray(source.checked_markets) && source.checked_markets.length ? { checked_markets: source.checked_markets } : {}),
                    ...(base.reviewer_note ? { reviewer_note: base.reviewer_note } : {}),
                    ...(source.supersedes_decision_id ? { supersedes_decision_id: source.supersedes_decision_id } : {})
                });
            }
        });
        return { lines, skipped };
    }
    function exportContractDecisions() {
        const { lines, skipped } = buildContractDecisions();
        if (!lines.length) {
            showToast('Нет явных решений для экспорта: пропуски и прежние решения не выгружаются.', 6000);
            return;
        }
        const report = createIssueCollector();
        lines.forEach((line, index) => validateDecisionRecord(line, index + 1, report));
        if (report.issues.some((issue) => issue.severity === 'error')) { reportImportIssues(report.issues); return; }
        const text = `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
        downloadText('spotify-track-review-decisions.jsonl', text);
        const notes = [];
        if (skipped.legacy) notes.push(`прежних решений не выгружено: ${skipped.legacy}`);
        if (skipped.withoutUrl) notes.push(`без HTTPS-URL замены: ${skipped.withoutUrl}`);
        showToast(`Экспортировано решений: ${lines.length}${notes.length ? ` (${notes.join('; ')})` : ''}`, 6000);
    }
    function  buildExportData()  {
        const decisions = state.tracks.map((track) => {
            const saved = decision(track.id);
            const legacyIds = [spotifyId(saved.spotify_id), ...alternativeSpotifyIds(saved)].filter(Boolean);
            const spotifyIds = [...new Set([...confirmedSpotifyIds(saved), ...legacyIds])];
            const availabilities = {};
            Object.entries(saved.candidate_decisions || {}).forEach(([id, value]) => {
                if (value && value.availability) availabilities[id] = value.availability;
            });
            return {
                source_id: track.sourceId || track.id,
                queue_id: track.queueId || null,
                title: track.title,
                artists: track.sourceArtists && track.sourceArtists.length ? track.sourceArtists : asArray(pick(track.raw, ['artists', 'artist', 'artist_name', 'performer', 'source_artist'])),
                replacement_url: track.audioUrl || track.sourceUrl || null,
                status: derivedStatus(saved),
                spotify_id: spotifyId(saved.spotify_id) || null,
                spotify_ids: spotifyIds.filter((id) => /^[A-Za-z0-9]{22}$/.test(id)),
                availabilities,
                candidate_decisions: saved.candidate_decisions || {},
                source_decision: saved.source_decision || null,
                alternative_spotify_urls: Array.isArray(saved.alternative_spotify_urls) ? saved.alternative_spotify_urls.map(safeHttpUrl).filter(Boolean) : [],
                notes: saved.notes || ''
            };
        });
        const reviewedMatches = [];
        const sourceBySpotifyId = new Map();
        const conflicts = new Set();
        for (const item of decisions) {
            if (!['confirmed', 'manual_match', 'region_unavailable'].includes(item.status)) continue;
            for (const spotifyIdValue of item.spotify_ids) {
                if (sourceBySpotifyId.has(spotifyIdValue) && sourceBySpotifyId.get(spotifyIdValue) !== item.source_id) conflicts.add(spotifyIdValue);
                else sourceBySpotifyId.set(spotifyIdValue, item.source_id);
                reviewedMatches.push({
                    spotify_id: spotifyIdValue,
                    source_id: item.source_id,
                    replacement_url: item.replacement_url,
                    match_status: item.status === 'region_unavailable' ? 'confirmed' : item.status,
                    availability: item.availabilities[spotifyIdValue] || (item.status === 'region_unavailable' && spotifyIdValue === item.spotify_ids[0] ? 'region_unavailable' : 'available'),
                    title: item.title,
                    artists: item.artists,
                    notes: item.notes
                });
            }
        }
        const seen = new Set();
        const matches = reviewedMatches.filter((match) => {
            if (conflicts.has(match.spotify_id) || seen.has(match.spotify_id)) return false;
            seen.add(match.spotify_id);
            return true;
        });
        return { exportedAt: new Date().toISOString(), decisions, matches, conflicting_spotify_ids: [...conflicts] };
    }
    function exportDecisions() {
        const data = buildExportData();
        downloadJson('spotify-track-decisions.json', data);
        showToast(`Экспортировано решений: ${data.decisions.length}, ID: ${data.matches.length}, конфликтов: ${data.conflicting_spotify_ids.length}`);
    }
    function exportPartnerImport() {
        const data = buildExportData();
        const bySource = new Map();
        for (const match of data.matches) {
            if (!bySource.has(match.source_id)) {
                bySource.set(match.source_id, {
                    source_id: match.source_id,
                    replacement_url: match.replacement_url,
                    title: match.title,
                    artists: match.artists,
                    verification_status: match.match_status,
                    spotify_tracks: []
                });
            }
            bySource.get(match.source_id).spotify_tracks.push({
                id: match.spotify_id,
                url: `https://open.spotify.com/track/${match.spotify_id}`,
                availability: match.availability
            });
        }
        downloadJson('spotify-partner-extension.json', {
            format: 'spotify-track-extension-v1',
            generatedAt: data.exportedAt,
            joinCandidates: ['source_id', 'replacement_url'],
            integrationNote: 'Выберите поле, которое однозначно связывает запись чеккера с существующей записью базы партнёров.',
            records: [...bySource.values()],
            conflicting_spotify_ids: data.conflicting_spotify_ids
        });
        showToast(`Подготовлено записей для базы: ${bySource.size}; конфликтов: ${data.conflicting_spotify_ids.length}`);
    }
    loadSaved();
    document.querySelectorAll('[data-app-tab]').forEach((button) => button.addEventListener('click', () => {
        activeTab = button.dataset.appTab;
        document.querySelectorAll('[data-app-tab]').forEach((tab) => tab.classList.toggle('active', tab === button));
        render();
    }));
    $('#replacement-lookup').addEventListener('submit', (event) => {
        event.preventDefault();
        void renderReplacementPlayer($('#replacement-id').value);
    });
    $('#queue-search').addEventListener('input', (event) => {
        state.search = event.target.value;
        renderList();
    });
    $('#import-file').addEventListener('change',  (event)  =>  importFile(event.target.files[0]));
    $('#empty-import-file').addEventListener('change',  (event)  =>  importFile(event.target.files[0]));
    $('#import-decisions-file').addEventListener('change', (event) => {
        importDecisionsFile(event.target.files[0]);
        event.target.value = '';
    });
    $('#export-button').addEventListener('click',  exportDecisions);
    $('#contract-export-button').addEventListener('click', exportContractDecisions);
    $('#partner-export-button').addEventListener('click', exportPartnerImport);
    $('#clear-button').addEventListener('click',  ()  =>  {  if  (confirm('Удалить  все  сохранённые  решения?'))  {  const  previous  =  state.decisions;  state.decisions  =  {};  if  (save())  {  render();  showToast('Прогресс  очищен');  }  else  {  state.decisions  =  previous;  }  }  });
    render();
})();
