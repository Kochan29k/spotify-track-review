(()  =>  {
    'use  strict';

    const  STORAGE_KEY  =  'spotify-track-review:v1';
    const  statuses  =  [
        ['all',  'Все'],  ['confirmed',  'Подтверждено'],  ['mismatch',  'Не  совпадает'],
        ['version',  'Другая  версия'],  ['uncertain',  'Спорно'],  ['manual_match',  'Кандидат  не  подходит'],  ['region_unavailable',  'Недоступен  в  регионе'],  ['skipped',  'Пропустить']
    ];
    const  statusNames  =  Object.fromEntries(statuses);
    const  state  =  {  tracks:  [],  decisions:  {},  selectedId:  null,  lastSelectedId:  null,  filter:  'all',  search:  ''  };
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
        if  (typeof  item  ===  'string')  return  {  title:  item,  url:  item  };
        const  rawUrl  =  first(pick(item,  ['url',  'spotify_url',  'spotifyUrl',  'link',  'uri']));
        const  candidateId  =  spotifyId(rawUrl)  ||  first(item.spotify_id);
        return  {
            title:  first(pick(item,  ['title',  'name',  'track_name']),  'Без  названия'),
            artist:  first(pick(item,  ['artist',  'artists',  'artist_name',  'performer'])),
            album:  first(pick(item,  ['album',  'album_name'])),
            url:  rawUrl  ||  (/^[A-Za-z0-9]{22}$/.test(candidateId)  ?  `https://open.spotify.com/track/${candidateId}`  :  ''),
            spotify_id:  candidateId,
            score:  pick(item,  ['score',  'similarity',  'confidence']),
            duration_ms:  item.duration_ms,
            title_match:  item.title_match,
            artist_match:  item.artist_match,
            source_artist_match:  item.source_artist_match,
            isrc:  item.isrc
        };
    }
    function  normalizeTrack(item,  index)  {
        const  candidates  =  pick(item,  ['candidates',  'spotify_candidates',  'matches',  'results'],  []);
        return  {
            id:  idFor(item,  index),
            title:  first(pick(item,  ['title',  'name',  'track',  'track_name',  'source_title']),  'Без  названия'),
            artist:  first(pick(item,  ['artist',  'artists',  'artist_name',  'performer',  'source_artist'])),
            album:  first(pick(item,  ['album',  'album_name'])),
            audioUrl:  safeHttpUrl(pick(item,  ['audio_url',  'audioUrl',  'replacement_url',  'replacementUrl',  'url',  'source_url',  'preview_url'])),
            sourceUrl:  safeHttpUrl(pick(item,  ['source_url',  'sourceUrl',  'replacement_url',  'url'])),
            candidates:  asArray(candidates).map(normalizeCandidate),
            raw:  item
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
        }  catch  {  /*  повреждённые  локальные  данные  не  мешают  новому  импорту  */  }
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
    function  selectedCandidateIndex(track,  saved)  {
        if  (saved.candidate_spotify_id)  {
            const  savedCandidateIndex  =  track.candidates.findIndex((candidate)  =>  candidateId(candidate)  ===  saved.candidate_spotify_id);
            if  (savedCandidateIndex  >=  0)  return  savedCandidateIndex;
        }
        if  (Number.isInteger(saved.candidate)  &&  track.candidates[saved.candidate])  return  saved.candidate;
        const  automaticId  =  first(track.raw.auto_candidate);
        return  track.candidates.findIndex((candidate)  =>  candidateId(candidate)  ===  automaticId);
    }
    function  escapeHtml(value)  {  return  first(value).replace(/[&<>'"]/g,  (char)  =>  ({  '&':  '&amp;',  '<':  '&lt;',  '>':  '&gt;',  "'":  '&#39;',  '"':  '&quot;'  }[char]));  }
    function  link(url,  label  =  url)  {
        const  safeUrl  =  safeHttpUrl(url);
        return  safeUrl  ?  `<a  class="source-link"  href="${escapeHtml(safeUrl)}"  target="_blank"  rel="noopener  noreferrer">${escapeHtml(label)}</a>`  :  '';
    }
    function  googleSpotifySearch(track)  {  return  `https://www.google.com/search?q=${encodeURIComponent(`${track.title}  ${track.artist  ||  ''}  Spotify`)}`;  }
    function  spotifyId(value)  {
        const  text  =  first(value).trim();
        const  uriMatch  =  text.match(/^spotify:track:([A-Za-z0-9]{22})$/i);
        const  urlMatch  =  text.match(/^https:\/\/open\.spotify\.com\/track\/([A-Za-z0-9]{22})\/?(?:[?#].*)?$/i);
        return  uriMatch  ?  uriMatch[1]  :  (urlMatch  ?  urlMatch[1]  :  '');
    }

    function  render()  {
        const  hasTracks  =  state.tracks.length  >  0;
        $('#empty-state').classList.toggle('hidden',  hasTracks);
        $('#review-layout').classList.toggle('hidden',  !hasTracks);
        if  (!hasTracks)  return;
        const  done  =  state.tracks.filter((track)  =>  decision(track.id).status).length;
        const  confirmed  =  state.tracks.filter((track)  =>  decision(track.id).status  ===  'confirmed').length;
        const  mismatch  =  state.tracks.filter((track)  =>  decision(track.id).status  ===  'mismatch').length;
        const  manual  =  state.tracks.filter((track)  =>  decision(track.id).status  ===  'manual_match').length;
        const  region  =  state.tracks.filter((track)  =>  decision(track.id).status  ===  'region_unavailable').length;
        $('#queue-title').textContent  =  'Треки';
        $('#track-count').textContent  =  state.tracks.length;
        $('#progress-text').textContent  =  `${Math.round(done  /  state.tracks.length  *  100)}%`;
        $('#progress-bar-fill').style.width  =  `${done  /  state.tracks.length  *  100}%`;
        $('#checked-count').textContent  =  done;
        $('#total-count').textContent  =  state.tracks.length;
        $('#confirmed-count').textContent  =  confirmed;
        $('#mismatch-count').textContent  =  mismatch;
        $('#manual-count').textContent  =  manual;
        $('#region-count').textContent  =  region;
        renderFilters();  renderList();  renderReview();
    }
    function  renderFilters()  {
        $('#status-filters').innerHTML  =  statuses.map(([key,  label])  =>  {
            const  count  =  key  ===  'all'  ?  state.tracks.length  :  state.tracks.filter((track)  =>  decision(track.id).status  ===  key).length;
            return  `<button  class="filter  ${state.filter  ===  key  ?  'active'  :  ''}"  data-filter="${key}"  type="button">${label}  ${count}</button>`;
        }).join('');
        document.querySelectorAll('[data-filter]').forEach((button)  =>  button.addEventListener('click',  ()  =>  {  state.filter  =  button.dataset.filter;  render();  }));
    }
    function  renderList()  {
        const query = state.search.trim().toLocaleLowerCase();
        const tracks = state.tracks.filter((track) => {
            const matchesStatus = state.filter === 'all' || decision(track.id).status === state.filter;
            const candidateText = track.candidates.map((candidate) => `${candidate.title} ${candidate.artist} ${candidate.album}`);
            const searchable = [track.id, track.title, track.artist, track.album, ...candidateText].join(' ').toLocaleLowerCase();
            return matchesStatus && (!query || searchable.includes(query));
        });
        $('#track-list').innerHTML  =  tracks.length  ?  tracks.map((track)  =>  {
            const  status  =  decision(track.id).status  ||  '';
            return  `<button  class="track-item  ${track.id  ===  state.selectedId  ?  'selected'  :  ''}"  data-track="${escapeHtml(track.id)}"  type="button"><div  class="track-item-title"><span  class="status-dot  ${status}"></span>${escapeHtml(track.title)}</div><div  class="track-item-meta">${escapeHtml(track.artist  ||  'Исполнитель  не  указан')}  ·  ${statusNames[status]  ||  'Не  проверено'}</div></button>`;
        }).join('')  :  '<div  class="no-data">В  этом  фильтре  пока  нет  треков.</div>';
        document.querySelectorAll('[data-track]').forEach((button)  =>  button.addEventListener('click',  ()  =>  {  state.selectedId  =  button.dataset.track;  state.lastSelectedId  =  state.selectedId;  save();  render();  }));
    }
    function  renderReview()  {
        const  track  =  currentTrack()  ||  state.tracks[0];
        if  (!track)  return;
        state.selectedId  =  track.id;
        state.lastSelectedId  =  track.id;
        const  saved  =  decision(track.id);
        const  selectedIndex  =  selectedCandidateIndex(track,  saved);
        const  candidateMarkup  =  track.candidates.length  ?  track.candidates.map((candidate,  index)  =>  {  const  id  =  candidateId(candidate);  const  candidateUrl  =  safeHttpUrl(candidate.url)  ||  (id  ?  `https://open.spotify.com/track/${id}`  :  '');  const  duration  =  Number.isFinite(Number(candidate.duration_ms))  ?  `${Math.floor(Number(candidate.duration_ms)  /  60000)}:${String(Math.floor(Number(candidate.duration_ms)  /  1000)  %  60).padStart(2,  '0')}`  :  '';  const  signals  =  [candidate.source_artist_match  ===  true  ?  'артист совпал'  :  '',  candidate.title_match  ?  `название: ${candidate.title_match}`  :  '',  duration,  candidate.isrc  ?  `ISRC: ${candidate.isrc}`  :  ''].filter(Boolean);  return  `<label  class="candidate"><input  type="radio"  name="candidate"  value="${index}"  ${selectedIndex  ===  index  ?  'checked'  :  ''}><span  class="candidate-main"><span  class="candidate-title">${escapeHtml(candidate.title)}</span><span  class="candidate-meta">${escapeHtml([candidate.artist,  candidate.album,  ...signals].filter(Boolean).join('  ·  ')  ||  'Данные  исполнителя  не  указаны')}</span></span>${candidate.score  !==  ''  ?  `<span  class="candidate-score">${escapeHtml(candidate.score)}</span>`  :  ''}<span  class="candidate-actions">${candidateUrl  ?  `<a  class="candidate-link"  href="${escapeHtml(candidateUrl)}"  target="_blank"  rel="noopener  noreferrer">Веб</a>`  :  ''}${id  ?  `<a  class="candidate-play"  href="spotify:track:${escapeHtml(id)}"  title="Открыть  в  приложении  Spotify">▶  В  приложении</a>`  :  ''}</span></label>`;  }).join('')  :  '<div  class="no-data">Кандидаты  не  найдены  в  импортированных  данных.</div>';
        $('#review-content').innerHTML  =  `<div  class="review-header"><div><p  class="eyebrow">Проверка  соответствия</p><h2>${escapeHtml(track.title)}</h2></div><span  class="review-index">${state.tracks.indexOf(track)  +  1}  /  ${state.tracks.length}</span></div><div  class="source-grid"><div  class="source-card"><div  class="card-label">Исходный  трек</div><div  class="track-title">${escapeHtml(track.title)}</div><div  class="track-artist">${escapeHtml(track.artist  ||  'Исполнитель  не  указан')}</div>${track.album  ?  `<div  class="track-album">${escapeHtml(track.album)}</div>`  :  ''}<div  class="source-actions">${link(track.sourceUrl,  'Открыть  исходную  ссылку')}<a  class="button  search-button"  href="${escapeHtml(googleSpotifySearch(track))}"  target="_blank"  rel="noreferrer">Искать  в  Google:  Spotify</a></div></div><div  class="source-card"><div  class="card-label">Ссылка  замены  /  аудио</div><div  class="track-title">Прослушивание</div>${track.audioUrl  ?  `<audio  controls  preload="metadata"  src="${escapeHtml(track.audioUrl)}"></audio>${link(track.audioUrl,  'Открыть  URL')}`  :  '<p  class="track-album">URL  аудио  не  указан</p>'}</div></div><div  class="section-heading"><h3>Spotify-кандидаты</h3><span>Выберите  подходящий  вариант</span></div><div  class="candidates">${candidateMarkup}</div><div  class="manual-match"><div  class="section-heading"><h3>Ручной  Spotify-трек</h3><span>Для  статуса  «Кандидат  не  подходит»</span></div><div  class="manual-row"><input  id="spotify-id"  class="spotify-input"  type="text"  value="${escapeHtml(saved.spotify_id  ||  '')}"  placeholder="Spotify  URI  или  ссылка"><button  id="open-spotify"  class="button"  type="button">Открыть  в  Spotify</button><button  id="save-spotify"  class="button"  type="button">Использовать  этот  Spotify  ID</button></div><p  class="field-hint">Можно  вставить  spotify:track:...  или  https://open.spotify.com/track/...</p></div><div  class="decision-box"><div  class="section-heading"><h3>Решение</h3><span>${statusNames[saved.status]  ||  'Не  проверено'}</span></div><div  class="decision-buttons">${statuses.slice(1).map(([key,  label])  =>  `<button  class="decision  ${key  ===  'confirmed'  ?  'decision-confirmed'  :  ''}  ${key  ===  'mismatch'  ?  'decision-mismatch'  :  ''}  ${key  ===  'manual_match'  ?  'decision-manual'  :  ''}  ${saved.status  ===  key  ?  'active'  :  ''}"  data-decision="${key}"  type="button">${label}</button>`).join('')}</div><ul  class="decision-help"><li><strong>Подтверждено:</strong>  автоматический  кандидат  правильный,  аудиозамена  подходит.</li><li><strong>Не  совпадает:</strong>  аудиозамена  не  подходит  найденному  оригиналу.</li><li><strong>Другая  версия:</strong>  это  тот  же  трек,  но  live,  remix,  acoustic,  edit  или  remaster.</li><li><strong>Спорно:</strong>  недостаточно  уверенности,  проверить  позже.</li><li><strong>Кандидат не подходит:</strong> автоматический кандидат неверный или не найден, правильный Spotify-трек найден вручную, и аудиозамена ему подходит; сохраните его ID выше.</li><li><strong>Недоступен в регионе:</strong> правильный Spotify-трек найден, но Spotify не даёт его воспроизвести в текущем регионе или аккаунте. Это не означает, что трек неправильный.</li><li><strong>Пропустить:</strong> временно не принимать решение.</li></ul><div  class="decision-example"><strong>Если  кандидат  не  найден:</strong>  нашли  правильный  трек  вручную  и  аудиозамена  подходит  —  выберите  «Кандидат  не  подходит».  Если  аудиозамена  не  подходит  —  выберите  «Не  совпадает».</div><textarea  id="notes"  class="notes"  placeholder="Заметка  (необязательно)">${escapeHtml(saved.notes  ||  '')}</textarea></div>`;
        const alternatives = Array.isArray(saved.alternative_spotify_urls) ? saved.alternative_spotify_urls.map(safeHttpUrl).filter(Boolean) : [];
        const alternativeMarkup = alternatives.map((url, index) => `<div class="alternative-item">${link(url, url)}<button class="button" type="button" data-remove-alternative="${index}" aria-label="Удалить аналог ${index + 1}">Удалить</button></div>`).join('');
        document.querySelector('.decision-box').insertAdjacentHTML('beforebegin', `<div class="manual-match"><div class="section-heading"><h3>Доступные аналоги в Spotify</h3></div><p class="field-hint">Добавьте ссылки на найденные аналоги этого трека. Статус оригинала при этом не меняется.</p><div class="alternative-list">${alternativeMarkup}</div><div class="manual-row"><input id="alternative-url" class="spotify-input" type="text" placeholder="Ссылка на трек Spotify" aria-label="Ссылка на аналог в Spotify"><button id="add-alternative" class="button" type="button">Добавить ссылку</button></div></div>`);
        $('#add-alternative').addEventListener('click', () => {
            const value = $('#alternative-url').value.trim();
            const id = spotifyId(value);
            if (!id) { showToast('Введите Spotify URI или ссылку на трек Spotify'); return; }
            const url = `https://open.spotify.com/track/${id}`;
            if (alternatives.some((item) => spotifyId(item) === id)) { showToast('Эта ссылка уже добавлена'); return; }
            state.decisions[track.id] = { ...decision(track.id), alternative_spotify_urls: [...alternatives, url] };
            if (save()) { render(); showToast('Аналог добавлен'); }
        });
        document.querySelectorAll('[data-remove-alternative]').forEach((button) => button.addEventListener('click', () => {
            state.decisions[track.id] = { ...decision(track.id), alternative_spotify_urls: alternatives.filter((_, index) => index !== Number(button.dataset.removeAlternative)) };
            if (save()) { render(); showToast('Ссылка удалена'); }
        }));
        document.querySelectorAll('[data-decision]').forEach((button)  =>  button.addEventListener('click',  ()  =>  setDecision(button.dataset.decision)));
        $('#save-spotify').addEventListener('click',  ()  =>  saveSpotifyId(false));
        $('#open-spotify').addEventListener('click',  ()  =>  saveSpotifyId(true));
        $('#notes').addEventListener('change',  (event)  =>  {  state.decisions[track.id]  =  {  ...decision(track.id),  notes:  event.target.value  };  save();  });
    }
    function  setDecision(status)  {
        const  track  =  currentTrack();
        const  selected  =  document.querySelector('input[name="candidate"]:checked');
        const  candidate  =  selected  ?  Number(selected.value)  :  selectedCandidateIndex(track,  decision(track.id));
        if  (status  ===  'confirmed'  &&  !spotifyId(decision(track.id).spotify_id)  &&  (!track.candidates[candidate]  ||  !candidateId(track.candidates[candidate])))  {
            showToast('Для подтверждения выберите Spotify-кандидата или укажите ручной Spotify ID.');
            return;
        }
        if  (status  ===  'manual_match'  &&  !spotifyId(decision(track.id).spotify_id))  {
            showToast('Для ручного соответствия сначала сохраните корректный Spotify ID.');
            return;
        }
        const  selectedCandidate  =  track.candidates[candidate];
        state.decisions[track.id]  =  {
            ...decision(track.id),
            status,
            candidate,
            candidate_spotify_id:  selectedCandidate  ?  candidateId(selectedCandidate)  :  null
        };
        if (save()) { render(); showToast(`Сохранено:  ${statusNames[status]}`); }
    }
    function  saveSpotifyId(openAfterSave)  {
        const  track  =  currentTrack();
        const  value  =  $('#spotify-id').value.trim();
        const  spotifyTrackId  =  spotifyId(value);
        if  (!spotifyTrackId)  {  showToast('Введите корректную Spotify-ссылку или URI трека');  return;  }
        state.decisions[track.id]  =  {  ...decision(track.id),  spotify_id:  spotifyTrackId  };
        if (!save()) return;
        render();
        if  (openAfterSave)  window.open(`https://open.spotify.com/track/${spotifyTrackId}`,  '_blank',  'noopener');
        showToast('Spotify  ID  сохранён');
    }
    function  showToast(message)  {  const  toast  =  $('#toast');  toast.textContent  =  message;  toast.classList.add('show');  clearTimeout(showToast.timer);  showToast.timer  =  setTimeout(()  =>  toast.classList.remove('show'),  2200);  }
    function  importFile(file)  {
        if  (!file)  return;
        const  reader  =  new  FileReader();
        reader.onload  =  ()  =>  {
            try  {
                let  parsed;
                if  (file.name.toLowerCase().endsWith('.jsonl'))  parsed  =  reader.result.split(/\r?\n/).filter(Boolean).map((line)  =>  JSON.parse(line));
                else  parsed  =  JSON.parse(reader.result);
                const  items  =  extractItems(parsed);
                if  (!Array.isArray(items)  ||  !items.length)  throw  new  Error('В  файле  не  найден  список  треков.');
                if  (items.some((item)  =>  !item  ||  typeof  item  !==  'object'  ||  Array.isArray(item)))  throw  new  Error('Каждая  запись  должна  быть  JSON-объектом.');
                const  normalizedTracks  =  items.map(normalizeTrack);
                const  trackIds  =  normalizedTracks.map((track)  =>  track.id);
                if  (new  Set(trackIds).size  !==  trackIds.length)  throw  new  Error('В  файле  есть  повторяющиеся  ID.  Сделайте  их  уникальными  перед  импортом.');
                if  (normalizedTracks.some((track)  =>  !track.id  ||  track.id.startsWith('track-')))  throw  new  Error('Не удалось определить постоянный ID для одной или нескольких записей. Добавьте поле id и импортируйте файл снова.');
                state.tracks  =  normalizedTracks;
                const  savedTrack  =  state.tracks.find((track)  =>  track.id  ===  state.lastSelectedId);
                state.selectedId  =  savedTrack  ?  savedTrack.id  :  state.tracks[0].id;
                state.lastSelectedId  =  state.selectedId;
                if (!save()) return;
                state.filter  =  'all';  render();
                $('#export-button').disabled  =  false;  $('#partner-export-button').disabled = false;  $('#clear-button').disabled  =  false;  showToast(`Импортировано  треков:  ${state.tracks.length}`);
            }  catch  (error)  {  showToast(`Ошибка  импорта:  ${error.message}`);  }
        };
        reader.readAsText(file);
    }
    function  candidateSpotifyId(track, saved)  {
        if (saved.spotify_id) return /^[A-Za-z0-9]{22}$/.test(saved.spotify_id) ? saved.spotify_id : '';
        const selectedIndex = selectedCandidateIndex(track, saved);
        const selected = selectedIndex >= 0 ? track.candidates[selectedIndex] : null;
        return selected ? candidateId(selected) : '';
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
    function  buildExportData()  {
        const decisions = state.tracks.map((track) => {
            const saved = decision(track.id);
            const spotifyIds = [...new Set([candidateSpotifyId(track, saved), ...alternativeSpotifyIds(saved)].filter(Boolean))];
            return {
                source_id: track.id,
                title: track.title,
                artists: asArray(pick(track.raw, ['artists', 'artist', 'artist_name', 'performer', 'source_artist'])),
                replacement_url: track.audioUrl || track.sourceUrl || null,
                status: saved.status || null,
                spotify_id: spotifyId(saved.spotify_id) || null,
                spotify_ids: spotifyIds.filter((id) => /^[A-Za-z0-9]{22}$/.test(id)),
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
                    availability: item.status === 'region_unavailable' && spotifyIdValue === item.spotify_ids[0] ? 'region_unavailable' : 'available',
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
    $('#queue-search').addEventListener('input', (event) => {
        state.search = event.target.value;
        renderList();
    });
    $('#import-file').addEventListener('change',  (event)  =>  importFile(event.target.files[0]));
    $('#empty-import-file').addEventListener('change',  (event)  =>  importFile(event.target.files[0]));
    $('#export-button').addEventListener('click',  exportDecisions);
    $('#partner-export-button').addEventListener('click', exportPartnerImport);
    $('#clear-button').addEventListener('click',  ()  =>  {  if  (confirm('Удалить  все  сохранённые  решения?'))  {  const  previous  =  state.decisions;  state.decisions  =  {};  if  (save())  {  render();  showToast('Прогресс  очищен');  }  else  {  state.decisions  =  previous;  }  }  });
    render();
})();
