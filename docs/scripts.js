            // ═══════════════════════════════════════════════════════════
            //  sql.js bootstrap
            // ═══════════════════════════════════════════════════════════
            let SQL = null;
            let db = null;

            initSqlJs({
                // Point at the CDN for the companion WASM binary
                locateFile: f => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.2/${f}`
            }).then(sql => {
                SQL = sql;
            }).catch(() => {
                showError('Failed to load sql.js. Check your internet connection and refresh.');
            });

            // ═══════════════════════════════════════════════════════════
            //  Query helper — returns array of plain objects
            // ═══════════════════════════════════════════════════════════
            function query(sql, params = []) {
                const result = db.exec(sql, params);
                if (!result.length) return [];
                const { columns, values } = result[0];
                return values.map(row =>
                    Object.fromEntries(columns.map((col, i) => [col, row[i]]))
                );
            }

            // ═══════════════════════════════════════════════════════════
            //  Set championship scope
            // ═══════════════════════════════════════════════════════════
            // The whole dashboard reports on set championships only. Ad-hoc series
            // (prereleases, Card Con, …) are stored in the database but are excluded
            // from every query here, matching the ratings pipeline, which also skips
            // them. Any new query over competitions/matches/results must apply this
            // to the competitions table aliased as `c`.
            const SET_CHAMP_ONLY = 'c.set_championship_type_uuid IS NOT NULL';

            // ═══════════════════════════════════════════════════════════
            //  Loading animation
            // ═══════════════════════════════════════════════════════════
            // Queries block the page while they run, so the animation has to be on screen
            // before the work starts, and is CSS-only (opacity and transform) so it keeps
            // moving meanwhile. It fades in after a short delay, so quick work never shows it.
            const loadingWork = new Set();

            function startLoading(work) {
                loadingWork.add(work);
                document.getElementById('loading').classList.add('on');
            }

            function stopLoading(work) {
                loadingWork.delete(work);
                if (!loadingWork.size) document.getElementById('loading').classList.remove('on');
            }

            /** Runs work once the animation is up. Asking again before it has run does nothing. */
            function withLoading(work) {
                if (loadingWork.has(work)) return;
                startLoading(work);
                requestAnimationFrame(() => setTimeout(() => {
                    if (!loadingWork.has(work)) return; // cancelled: the database was closed
                    try { work(); } finally { stopLoading(work); }
                }));
            }

            // ═══════════════════════════════════════════════════════════
            //  Database loading
            // ═══════════════════════════════════════════════════════════
            // The PRAGMA user_version this page needs: SCHEMA_VERSION in the pipeline's db.py.
            // Raise both together, only when a change stops this page working with older
            // files. Files from before versioning report 0.
            const DB_SCHEMA_VERSION = 3;

            const DB_TOO_OLD_HTML = `
                This database is too old for this version of the site. Please download the latest one:
                <a href="https://github.com/5uperdan/playhub-db-latest/blob/main/playhub.db">full</a>,
                <a href="https://github.com/5uperdan/playhub-db-latest-partial-anon/blob/main/playhub.db">partial permission</a> or
                <a href="https://github.com/5uperdan/playhub-db-europe">European</a>.`;
            const DB_TOO_NEW_HTML = 'This database is newer than this version of the site. Refresh the page, then open it again.';

            function loadDatabase(file) {
                if (!file) return;
                if (!SQL) { showError('sql.js is still loading — please try again in a moment.'); return; }

                const reader = new FileReader();
                startLoading(reader);
                reader.onload = e => withLoading(() => openDatabase(new Uint8Array(e.target.result)));
                reader.onerror = () => rejectDatabase('Could not read this file. Please try again.');
                reader.onloadend = () => stopLoading(reader);
                reader.readAsArrayBuffer(file);
            }

            function openDatabase(bytes) {
                try {
                    if (db) db.close();
                    db = new SQL.Database(bytes);
                    // Sanity-check: must have a competitions table
                    const tables = query(
                        "SELECT name FROM sqlite_master WHERE type='table' AND name='competitions'"
                    );
                    if (!tables.length) throw new Error('Not a playhub.db file');
                    const version = query('PRAGMA user_version')[0].user_version;
                    if (version !== DB_SCHEMA_VERSION) {
                        rejectDatabase(version < DB_SCHEMA_VERSION ? DB_TOO_OLD_HTML : DB_TOO_NEW_HTML);
                        return;
                    }
                    showApp();
                } catch (err) {
                    rejectDatabase('Could not open this file. Make sure it is a valid playhub.db generated by the CLI.');
                }
            }

            function rejectDatabase(html) {
                if (db) { db.close(); db = null; }
                // Otherwise picking a replacement with the same name fires no change event
                document.getElementById('file-input').value = '';
                const el = document.getElementById('upload-error');
                el.innerHTML = html;
                el.style.display = '';
            }

            function showApp() {
                document.getElementById('upload-error').style.display = 'none';
                document.getElementById('upload-screen').style.display = 'none';
                document.getElementById('app').style.display = 'block';
                clearDatabaseContent();
                renderTab(document.querySelector('.tab-btn.active').dataset.tab);
            }

            /** Nothing from the previous database may stay on screen: its figures and players are its own. */
            function clearDatabaseContent() {
                for (const id of ['comp-tbody', 'comp-count', 'player-list', 'player-count', 'lb-tbody', 'lb-count',
                    'lb-drift', 'participation-content']) {
                    document.getElementById(id).innerHTML = '';
                }
                resetTournamentComparison();
                resetCompare();
                resetH2H();
            }

            function showUploadScreen() {
                [...loadingWork].forEach(stopLoading);
                if (db) { db.close(); db = null; }
                document.getElementById('file-input').value = '';
                document.getElementById('upload-error').style.display = 'none';
                document.getElementById('app').style.display = 'none';
                document.getElementById('upload-screen').style.display = '';
            }

            function showError(msg) {
                const el = document.getElementById('upload-error');
                el.textContent = msg;
                el.style.display = '';
            }

            // ═══════════════════════════════════════════════════════════
            //  File picker events (click + drag-and-drop)
            // ═══════════════════════════════════════════════════════════
            const dropZone = document.getElementById('drop-zone');
            const fileInput = document.getElementById('file-input');

            dropZone.addEventListener('click', () => fileInput.click());
            fileInput.addEventListener('change', e => loadDatabase(e.target.files[0]));

            dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
            dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
            dropZone.addEventListener('drop', e => {
                e.preventDefault();
                dropZone.classList.remove('drag-over');
                const file = e.dataTransfer.files[0];
                if (file) loadDatabase(file);
            });

            document.getElementById('change-db-btn').addEventListener('click', showUploadScreen);

            // ═══════════════════════════════════════════════════════════
            //  Tab switching
            // ═══════════════════════════════════════════════════════════
            function renderTab(tab) {
                if (tab === 'competitions') withLoading(renderCompetitions);
                if (tab === 'players') withLoading(renderPlayers);
                if (tab === 'leaderboard') withLoading(renderLeaderboard);
                if (tab === 'participation') withLoading(renderParticipation);
                if (tab === 'compare') withLoading(renderCompare);
                // Tournament Report and Head to Head render as things are picked, not on tab switch
            }

            document.querySelectorAll('.tab-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const tab = btn.dataset.tab;
                    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
                    document.querySelectorAll('.tab-content').forEach(c => {
                        c.classList.toggle('active', c.id === `tab-${tab}`);
                    });
                    renderTab(tab);
                });
            });

            function switchToTab(tabName, setupFn) {
                const btn = document.querySelector(`.tab-btn[data-tab="${tabName}"]`);
                if (!btn) return;
                btn.click();
                if (setupFn) setupFn();
            }

            // Adds the event to the Tournament Report comparison (and selects it).
            function goToTournamentReport(eventId) {
                switchToTab('tournament', () => withLoading(() => addTournament(eventId)));
            }

            function goToPlayer(name) {
                switchToTab('players', () => {
                    const input = document.getElementById('player-filter');
                    input.value = name;
                    playerFilter = name;
                    withLoading(renderPlayers);
                });
            }

            // ═══════════════════════════════════════════════════════════
            //  Competitions tab
            // ═══════════════════════════════════════════════════════════
            let compFilter = '';
            const compFilterInput = document.getElementById('comp-filter');

            compFilterInput.addEventListener('input', () => {
                compFilter = compFilterInput.value.trim();
                withLoading(renderCompetitions);
            });

            // Numbers sort highest first on the first click, text and dates A–Z / oldest first.
            const COMP_NUMERIC_COLS = new Set(['attended_player_count', 'best_8_mean_delo', 'field_median_delo']);
            let compSort = { col: 'start_date', dir: 'asc' };

            document.querySelectorAll('#comp-table th[data-sort]').forEach(th => {
                th.addEventListener('click', () => {
                    const col = th.dataset.sort;
                    const dir = compSort.col === col
                        ? (compSort.dir === 'asc' ? 'desc' : 'asc')
                        : (COMP_NUMERIC_COLS.has(col) ? 'desc' : 'asc');
                    compSort = { col, dir };
                    withLoading(renderCompetitions);
                });
            });

            /** Sorts in place. Blanks go last either way; ties keep the query's date order. */
            function sortCompetitions(rows) {
                const { col, dir } = compSort;
                const sign = dir === 'asc' ? 1 : -1;
                const isBlank = v => v == null || v === '';
                rows.sort((a, b) => {
                    const va = a[col], vb = b[col];
                    if (isBlank(va) || isBlank(vb)) return isBlank(va) - isBlank(vb);
                    return sign * (COMP_NUMERIC_COLS.has(col)
                        ? va - vb
                        : va.localeCompare(vb, undefined, { sensitivity: 'base', numeric: true }));
                });
            }

            function renderCompSortArrows() {
                document.querySelectorAll('#comp-table th[data-sort]').forEach(th => {
                    const active = th.dataset.sort === compSort.col;
                    th.querySelector('.sort-arrow')?.remove();
                    th.removeAttribute('aria-sort');
                    if (!active) return;
                    th.setAttribute('aria-sort', compSort.dir === 'asc' ? 'ascending' : 'descending');
                    th.insertAdjacentHTML('beforeend', `<span class="sort-arrow">${compSort.dir === 'asc' ? ' ▲' : ' ▼'}</span>`);
                });
            }

            function renderCompetitions() {
                renderCompSortArrows();
                const pattern = `%${compFilter.toLowerCase()}%`;

                // Subquery for winner avoids fan-out if multiple players share position 1
                const rows = query(`
    SELECT
      c.uuid,
      c.ph_event_id,
      c.name,
      c.start_date,
      c.attended_player_count,
      c.best_8_mean_delo, c.field_median_delo,
      v.name AS venue_name,
      p.name AS winner_name
    FROM competitions c
    LEFT JOIN venues v ON c.venue_uuid = v.ph_uuid
    LEFT JOIN players p ON p.uuid = c.winning_player_uuid
    WHERE ${SET_CHAMP_ONLY}
      AND (LOWER(c.name) LIKE ? OR LOWER(COALESCE(v.name, '')) LIKE ?)
    ORDER BY c.start_date ASC, c.name ASC
  `, [pattern, pattern]);
                sortCompetitions(rows);

                const tbody = document.getElementById('comp-tbody');
                const countEl = document.getElementById('comp-count');

                if (!rows.length) {
                    tbody.innerHTML = `<tr><td colspan="7" class="empty">No competitions found</td></tr>`;
                    countEl.textContent = '';
                    return;
                }

                countEl.textContent = `${rows.length} result${rows.length !== 1 ? 's' : ''}`;
                const el = document.getElementById('comp-tbody');
                el.innerHTML = rows.map(r => {
                    const nameCell = r.ph_event_id
                        ? `<a href="#" data-event-id="${r.ph_event_id}" class="tr-link">${esc(r.name)}</a>`
                        : esc(r.name);
                    return `
    <tr>
      <td class="muted" style="white-space:nowrap">${esc(r.start_date) || '—'}</td>
      <td>${nameCell}</td>
      <td>${esc(r.venue_name) || '<span class="muted">—</span>'}</td>
      <td style="text-align:right">${r.attended_player_count ?? '<span class="muted">—</span>'}</td>
      <td style="text-align:right">${r.best_8_mean_delo == null ? '<span class="muted">—</span>' : fmtDelo(r.best_8_mean_delo)}</td>
      <td style="text-align:right">${r.field_median_delo == null ? '<span class="muted">—</span>' : fmtDelo(r.field_median_delo)}</td>
      <td>${esc(r.winner_name) || '<span class="muted">—</span>'}</td>
    </tr>`;
                }).join('');
                el.querySelectorAll('a.tr-link').forEach(a => {
                    a.addEventListener('click', e => { e.preventDefault(); goToTournamentReport(a.dataset.eventId); });
                });
            }

            // ═══════════════════════════════════════════════════════════
            //  Shared player card helpers
            // ═══════════════════════════════════════════════════════════

            /** Fetch rating info for a player uuid. Returns null if no rating data. */
            function fetchRatingInfo(playerUuid) {
                if (!playerUuid || playerUuid === 'null') return null;
                const pr = query(`
                    SELECT pr.delo, pr.weighted_win_pc, pr.match_count, pr.cut_strength, pr.final_strength, pr.win_strength,
                      (SELECT COUNT(*) FROM player_ratings WHERE delo > pr.delo) + 1 AS rank,
                      (SELECT COUNT(*) FROM player_ratings) AS total
                    FROM player_ratings pr WHERE pr.player_uuid = ?`, [playerUuid]);
                if (!pr.length) return null;
                const rank = pr[0].rank, total = pr[0].total;
                return {
                    delo: pr[0].delo, weightedWinPc: pr[0].weighted_win_pc, matches: pr[0].match_count, rank: rank / total <= 1/3 ? rank : null, total,
                    strength: { cut: pr[0].cut_strength, final: pr[0].final_strength, win: pr[0].win_strength },
                };
            }

            /**
             * Every player's rating as it stood before one event: a Map of player uuid to the
             * same fields as fetchRatingInfo(), without strength. Players with no earlier event
             * are left out, and ranks are among those who had played by then.
             *
             * Each player's figures are the ones stored after their previous event. Delo only
             * changes at events, so that is exact. Weighted win % also fades with time, so it
             * can be a fraction of a point off what it was on the day.
             *
             * An event that isn't in the database counts as before the others on its date.
             */
            function fetchRatingsBefore(eventId, date) {
                const event = query(`
                    SELECT c.start_date AS date, c.start_time IS NULL AS untimed, COALESCE(c.start_time, '') AS time
                    FROM competitions c WHERE c.ph_event_id = ?`, [Number(eventId)])[0]
                    ?? { date, untimed: -1, time: '' };
                // Same order as the pipeline's _compute_ratings, as players can enter two events in a day.
                const rows = query(`
                    SELECT player_uuid, delo, weighted_win_pc, match_count FROM (
                      SELECT h.player_uuid, h.delo, h.weighted_win_pc, h.match_count, ROW_NUMBER() OVER (
                        PARTITION BY h.player_uuid
                        ORDER BY c.start_date DESC, c.start_time IS NULL DESC, c.start_time DESC, c.ph_event_id DESC
                      ) AS nth_latest
                      FROM player_rating_history h
                      JOIN competitions c ON c.uuid = h.competition_uuid
                      WHERE (c.start_date, c.start_time IS NULL, COALESCE(c.start_time, ''), c.ph_event_id) < (?, ?, ?, ?)
                    ) WHERE nth_latest = 1
                    ORDER BY delo DESC`, [event.date, event.untimed, event.time, Number(eventId)]);
                const total = rows.length;
                const ratings = new Map();
                let rank = 0;
                rows.forEach((r, i) => {
                    if (i === 0 || r.delo !== rows[i - 1].delo) rank = i + 1; // ties share a rank
                    ratings.set(r.player_uuid, {
                        delo: r.delo, weightedWinPc: r.weighted_win_pc, matches: r.match_count,
                        rank: rank / total <= 1/3 ? rank : null, total,
                    });
                });
                return ratings;
            }

            function getTierClass(rank, total) {
                if (!rank || !total) return '';
                const pct = rank / total;
                if (pct <= 0.02) return 'tier-elite';
                if (pct <= 0.05) return 'tier-sub-elite';
                if (pct <= 0.10) return 'tier-excellent';
                if (pct <= 0.25) return 'tier-great';
                return '';
            }

            /** unratedText: shown in place of the ratings for a player who has none. */
            function buildPlayerHeader(name, ratingInfo, unratedText = '') {
                const tierClass = ratingInfo ? getTierClass(ratingInfo.rank, ratingInfo.total) : '';
                const ratingStr = ratingInfo
                    ? `<span style="font-weight:400;color:#64748b;font-size:0.85rem"> · Delo: ${Number(ratingInfo.delo).toFixed(2)}${ratingInfo.rank != null ? ` · ${ordinal(ratingInfo.rank)} of ${ratingInfo.total}` : ''}${ratingInfo.weightedWinPc != null ? ` · Weighted win %: ${ratingInfo.weightedWinPc.toFixed(1)}%` : ''} · ${ratingInfo.matches} matches</span>`
                    : unratedText ? `<span style="font-weight:400;color:#64748b;font-size:0.85rem"> · ${esc(unratedText)}</span>` : '';
                return `<span class="player-name${tierClass ? ' ' + tierClass : ''}">${esc(name)}${ratingStr}</span>`;
            }

            /**
             * Build the Round/Opponent/Score/Result table for a player's matches in one competition.
             * Opponent names are rendered with a data-player-name attribute for post-render link wiring.
             */
            function renderMatchTable(matches, playerUuid) {
                if (!matches.length) return `<div class="empty" style="padding:0.5rem 0;text-align:left">No match records</div>`;
                const rows = matches.map(m => {
                    const isA = m.player_a_uuid === playerUuid;
                    const myScore = isA ? m.player_a_score : m.player_b_score;
                    const oppScore = isA ? m.player_b_score : m.player_a_score;
                    const oppName = isA ? m.player_b_name : m.player_a_name;
                    const oppUuid = isA ? m.player_b_uuid : m.player_a_uuid;
                    let result, cls;
                    if (m.winning_player_uuid === null) { result = 'Draw'; cls = 'draw'; }
                    else if (m.winning_player_uuid === playerUuid) { result = 'Win'; cls = 'win'; }
                    else { result = 'Loss'; cls = 'loss'; }
                    const oppLink = `<a href="#" data-player-name="${esc(oppName)}" class="player-nav-link">${esc(oppName)}</a>`;
                    return `<tr>
                        <td style="white-space:nowrap">${esc(m.round_name)}</td>
                        <td>${oppLink}</td>
                        <td style="text-align:center;white-space:nowrap">${myScore ?? '—'} – ${oppScore ?? '—'}</td>
                        <td><span class="badge ${cls}">${result}</span></td>
                    </tr>`;
                }).join('');
                return `<div class="nested-table-wrap"><table>
                    <thead><tr><th>Round</th><th>Opponent</th><th style="text-align:center">Score</th><th>Result</th></tr></thead>
                    <tbody>${rows}</tbody>
                </table></div>`;
            }

            /** Wire up post-render links within a container element. */
            function wireCardLinks(container) {
                container.querySelectorAll('a.tr-link').forEach(a => {
                    a.addEventListener('click', e => { e.preventDefault(); goToTournamentReport(a.dataset.eventId); });
                });
                container.querySelectorAll('a.player-nav-link').forEach(a => {
                    a.addEventListener('click', e => { e.preventDefault(); goToPlayer(a.dataset.playerName); });
                });
            }

            // ═══════════════════════════════════════════════════════════
            //  Players tab
            // ═══════════════════════════════════════════════════════════
            let playerFilter = '';
            const playerFilterInput = document.getElementById('player-filter');

            playerFilterInput.addEventListener('input', () => {
                playerFilter = playerFilterInput.value.trim();
                withLoading(renderPlayers);
            });

            function renderPlayers() {
                const list = document.getElementById('player-list');
                const countEl = document.getElementById('player-count');

                if (playerFilter.length < 2) {
                    list.innerHTML = `<div class="empty">Type at least 2 characters to search</div>`;
                    countEl.textContent = '';
                    return;
                }

                const pattern = `%${playerFilter.toLowerCase()}%`;
                const rows = query(
                    `SELECT uuid, name FROM players WHERE LOWER(name) LIKE ? ORDER BY name`,
                    [pattern]
                );

                if (!rows.length) {
                    list.innerHTML = `<div class="empty">No players found</div>`;
                    countEl.textContent = '';
                    return;
                }

                countEl.textContent = `${rows.length} result${rows.length !== 1 ? 's' : ''}`;
                list.innerHTML = rows.map(r => {
                    const ri = fetchRatingInfo(r.uuid);
                    return `
    <div class="player-card" data-uuid="${esc(r.uuid)}">
      <div class="player-card-header" onclick="togglePlayer(this)">
        ${buildPlayerHeader(r.name, ri)}
        <span class="chevron">▼</span>
      </div>
      <div class="player-card-body" id="pbody-${esc(r.uuid)}">
        <div class="empty">Loading…</div>
      </div>
    </div>`;
                }).join('');
            }

            function togglePlayer(header) {
                const card = header.closest('.player-card');
                const isOpen = card.classList.toggle('open');
                if (isOpen) {
                    const bodyEl = card.querySelector('.player-card-body');
                    renderPlayerDetailInto(card.dataset.uuid, bodyEl);
                }
            }

            // ═══════════════════════════════════════════════════════════
            //  Leaderboard tab
            // ═══════════════════════════════════════════════════════════
            let lbFilter = '';
            let lbSort = { col: 'delo', dir: 'desc' };
            let lbMinEvents = 0, lbMinWins = 0, lbMinFinals = 0, lbMinTopcuts = 0;
            let lbSetTypeFilter = null; // null = all sets; Set<uuid> = only these sets
            let lbSetTypesCache = [];   // [{uuid, display_name}] loaded from DB

            const lbFilterInput = document.getElementById('lb-filter');
            lbFilterInput.addEventListener('input', () => { lbFilter = lbFilterInput.value.trim(); withLoading(renderLeaderboard); });

            document.getElementById('lb-min-events').addEventListener('input', e => { lbMinEvents = parseInt(e.target.value, 10) || 0; withLoading(renderLeaderboard); });
            document.getElementById('lb-min-wins').addEventListener('input', e => { lbMinWins = parseInt(e.target.value, 10) || 0; withLoading(renderLeaderboard); });
            document.getElementById('lb-min-finals').addEventListener('input', e => { lbMinFinals = parseInt(e.target.value, 10) || 0; withLoading(renderLeaderboard); });
            document.getElementById('lb-min-topcuts').addEventListener('input', e => { lbMinTopcuts = parseInt(e.target.value, 10) || 0; withLoading(renderLeaderboard); });

            document.getElementById('lb-thead').addEventListener('click', e => {
                const th = e.target.closest('th[data-col]');
                if (!th) return;
                const col = th.dataset.col;
                if (lbSort.col === col) {
                    lbSort.dir = lbSort.dir === 'desc' ? 'asc' : 'desc';
                } else {
                    lbSort.col = col;
                    lbSort.dir = col === 'name' ? 'asc' : 'desc';
                }
                withLoading(renderLeaderboard);
            });

            document.getElementById('lb-settype-row').addEventListener('click', e => {
                const chip = e.target.closest('.lb-settype-chip');
                if (!chip) return;
                const uuid = chip.dataset.uuid;
                if (uuid === 'all') {
                    lbSetTypeFilter = null;
                } else if (lbSetTypeFilter === null) {
                    lbSetTypeFilter = new Set([uuid]);
                } else {
                    if (lbSetTypeFilter.has(uuid)) {
                        lbSetTypeFilter.delete(uuid);
                        if (!lbSetTypeFilter.size) lbSetTypeFilter = null;
                    } else {
                        lbSetTypeFilter.add(uuid);
                    }
                }
                withLoading(renderLeaderboard);
            });

            const LB_COL_LABELS = {
                rank: 'Rank', name: 'Player', delo: 'Delo Rating', weighted_win_pc: 'Weighted win %', swiss: 'Swiss*',
                ko: 'KO', events: 'Events', wins: 'Wins', finals: 'Finals', topcuts: 'Top Cuts'
            };
            const LB_COL_KEY = {
                rank: 'rank', name: 'name', delo: 'delo', weighted_win_pc: 'weighted_win_pc', swiss: 'swiss_count',
                ko: 'ko_count', events: 'event_count', wins: 'win_count', finals: 'final_count', topcuts: 'topcut_count'
            };

            function buildLeaderboardSQL(stClause) {
                return `
    SELECT pr.delo, pr.weighted_win_pc, p.name, p.uuid,
      COALESCE(sw.swiss_count, 0) AS swiss_count,
      COALESCE(ko.ko_count, 0) AS ko_count,
      COALESCE(ev.event_count, 0) AS event_count,
      COALESCE(w.win_count, 0) AS win_count,
      COALESCE(f.final_count, 0) AS final_count,
      COALESCE(tc.topcut_count, 0) AS topcut_count
    FROM player_ratings pr
    JOIN players p ON p.uuid = pr.player_uuid
    LEFT JOIN (
      SELECT player_uuid, SUM(cnt) AS swiss_count FROM (
        SELECT m.player_a_uuid AS player_uuid, COUNT(*) AS cnt
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name NOT LIKE 'Top %' AND m.winning_player_uuid IS NOT NULL ${stClause}
        GROUP BY m.player_a_uuid
        UNION ALL
        SELECT m.player_b_uuid AS player_uuid, COUNT(*) AS cnt
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name NOT LIKE 'Top %' AND m.winning_player_uuid IS NOT NULL ${stClause}
        GROUP BY m.player_b_uuid
      ) GROUP BY player_uuid
    ) sw ON sw.player_uuid = pr.player_uuid
    LEFT JOIN (
      SELECT player_uuid, SUM(cnt) AS ko_count FROM (
        SELECT m.player_a_uuid AS player_uuid, COUNT(*) AS cnt
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name LIKE 'Top %' ${stClause}
        GROUP BY m.player_a_uuid
        UNION ALL
        SELECT m.player_b_uuid AS player_uuid, COUNT(*) AS cnt
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name LIKE 'Top %' ${stClause}
        GROUP BY m.player_b_uuid
      ) GROUP BY player_uuid
    ) ko ON ko.player_uuid = pr.player_uuid
    LEFT JOIN (
      SELECT player_uuid, COUNT(DISTINCT competition_uuid) AS event_count FROM (
        SELECT m.player_a_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE ${SET_CHAMP_ONLY} ${stClause}
        UNION ALL
        SELECT m.player_b_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE ${SET_CHAMP_ONLY} ${stClause}
      ) GROUP BY player_uuid
    ) ev ON ev.player_uuid = pr.player_uuid
    LEFT JOIN (
      SELECT cr.player_uuid, COUNT(*) AS win_count
      FROM competition_results cr
      JOIN competitions c ON c.uuid = cr.competition_uuid
      WHERE cr.position = '1st' ${stClause}
      GROUP BY cr.player_uuid
    ) w ON w.player_uuid = pr.player_uuid
    LEFT JOIN (
      SELECT player_uuid, COUNT(DISTINCT competition_uuid) AS final_count FROM (
        SELECT m.player_a_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name = 'Top 2' ${stClause}
        UNION ALL
        SELECT m.player_b_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name = 'Top 2' ${stClause}
      ) GROUP BY player_uuid
    ) f ON f.player_uuid = pr.player_uuid
    LEFT JOIN (
      SELECT player_uuid, COUNT(DISTINCT competition_uuid) AS topcut_count FROM (
        SELECT m.player_a_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name LIKE 'Top %' ${stClause}
        UNION ALL
        SELECT m.player_b_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name LIKE 'Top %' ${stClause}
      ) GROUP BY player_uuid
    ) tc ON tc.player_uuid = pr.player_uuid
    ORDER BY pr.delo DESC`;
            }

            function renderLeaderboard() {
                const tbody = document.getElementById('lb-tbody');
                const countEl = document.getElementById('lb-count');

                // Check whether the player_ratings table exists (db may pre-date this feature)
                const tableExists = query(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='player_ratings'"
                ).length > 0;

                if (!tableExists) {
                    tbody.innerHTML = `<tr><td colspan="10" class="empty">No ratings data found. Run <code>uv run main.py update-ratings</code> and re-upload your database.</td></tr>`;
                    countEl.textContent = '';
                    return;
                }

                // Load/refresh set type chips when DB changes
                const setTypesExist = query(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='set_championship_types'"
                ).length > 0;
                if (setTypesExist) {
                    const fresh = query('SELECT sct.uuid, sct.display_name FROM set_championship_types sct LEFT JOIN competitions c ON c.set_championship_type_uuid = sct.uuid GROUP BY sct.uuid, sct.display_name ORDER BY MIN(c.start_date) ASC');
                    if (JSON.stringify(fresh) !== JSON.stringify(lbSetTypesCache)) {
                        lbSetTypesCache = fresh;
                        lbSetTypeFilter = null;
                        const row = document.getElementById('lb-settype-row');
                        row.style.display = lbSetTypesCache.length ? 'flex' : 'none';
                        row.innerHTML = lbSetTypesCache.length ? [
                            `<span class="lb-filter-label">Set:</span>`,
                            `<button class="lb-settype-chip active" data-uuid="all">All</button>`,
                            ...lbSetTypesCache.map(st =>
                                `<button class="lb-settype-chip" data-uuid="${esc(st.uuid)}">${esc(st.display_name)}</button>`)
                        ].join('') : '';
                    } else {
                        // Keep chip active states in sync with lbSetTypeFilter
                        document.querySelectorAll('#lb-settype-row .lb-settype-chip').forEach(chip => {
                            const isAll = chip.dataset.uuid === 'all';
                            chip.classList.toggle('active',
                                isAll ? lbSetTypeFilter === null : lbSetTypeFilter?.has(chip.dataset.uuid) ?? false);
                        });
                    }
                }

                const lbSetTypeNote = document.getElementById('lb-settype-note');
                if (lbSetTypeNote) lbSetTypeNote.style.display = lbSetTypeFilter ? '' : 'none';

                // Build set type SQL clause (UUIDs are internal DB values, safe to inline)
                const stClause = lbSetTypeFilter
                    ? `AND c.set_championship_type_uuid IN (${[...lbSetTypeFilter].map(u => `'${u}'`).join(',')})`
                    : `AND ${SET_CHAMP_ONLY}`;

                // Fetch all rated players with extended stats, sorted by rating desc
                const allRows = query(buildLeaderboardSQL(stClause));

                if (!allRows.length) {
                    tbody.innerHTML = `<tr><td colspan="10" class="empty">No ratings found. Run <code>uv run main.py update-ratings</code> and re-upload your database.</td></tr>`;
                    countEl.textContent = '';
                    return;
                }

                // Preserve original Delo-based rank for tier colouring (top third of full pool)
                const topThird = Math.ceil(allRows.length / 3);
                const rowsWithDeloRank = allRows.map((r, i) => ({ ...r, deloRank: i < topThird ? i + 1 : null }));

                // Apply min-value filters (name filter excluded — it doesn't affect rank numbers)
                // When a set type filter is active, also hide players with no events in those sets
                const pattern = lbFilter.toLowerCase();
                let baseFiltered = rowsWithDeloRank.filter(r =>
                    (!lbSetTypeFilter || r.event_count > 0) &&
                    r.event_count >= lbMinEvents &&
                    r.win_count >= lbMinWins &&
                    r.final_count >= lbMinFinals &&
                    r.topcut_count >= lbMinTopcuts
                );

                // Apply sort with Delo desc then alpha as tiebreakers
                const sortKey = LB_COL_KEY[lbSort.col];
                baseFiltered = [...baseFiltered].sort((a, b) => {
                    let va = a[sortKey], vb = b[sortKey];
                    if (lbSort.col === 'name') {
                        va = (va ?? '').toLowerCase();
                        vb = (vb ?? '').toLowerCase();
                        const cmp = lbSort.dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
                        if (cmp !== 0) return cmp;
                    } else {
                        if (va == null) va = lbSort.dir === 'asc' ? Infinity : -Infinity;
                        if (vb == null) vb = lbSort.dir === 'asc' ? Infinity : -Infinity;
                        const cmp = lbSort.dir === 'asc' ? va - vb : vb - va;
                        if (cmp !== 0) return cmp;
                        // Tiebreak: Delo desc
                        const deloCmp = b.delo - a.delo;
                        if (deloCmp !== 0) return deloCmp;
                    }
                    // Final tiebreak: alphabetical
                    return a.name.localeCompare(b.name);
                });

                // Number everyone by the current sort, before the name filter so a search doesn't renumber
                const ranked = baseFiltered.map((r, i) => ({ ...r, rank: i + 1 }));

                // Now apply name filter for display only
                const display = (pattern ? ranked.filter(r => r.name.toLowerCase().includes(pattern)) : ranked).slice(0, 100);

                if (!display.length) {
                    tbody.innerHTML = `<tr><td colspan="10" class="empty">No players match your filter</td></tr>`;
                    countEl.textContent = '';
                    return;
                }

                const visibleCount = pattern ? ranked.filter(r => r.name.toLowerCase().includes(pattern)).length : ranked.length;
                const hasFilter = pattern || lbMinEvents || lbMinWins || lbMinFinals || lbMinTopcuts;
                countEl.textContent = hasFilter
                    ? `${Math.min(visibleCount, 100)}${visibleCount > 100 ? '+' : ''} of ${allRows.length} players`
                    : `Top 100 of ${allRows.length} players`;

                // Zero-sum diagnostic: average rating should be ~1000
                const avgRating = allRows.reduce((s, r) => s + r.delo, 0) / allRows.length;
                const drift = avgRating - 1000;
                const driftColour = Math.abs(drift) < 5 ? '#166534' : Math.abs(drift) < 20 ? '#92400e' : '#991b1b';
                const driftEl = document.getElementById('lb-drift');
                if (driftEl) {
                    driftEl.textContent = `Avg rating: ${avgRating.toFixed(2)} (drift ${drift >= 0 ? '+' : ''}${drift.toFixed(2)})`;
                    driftEl.style.color = driftColour;
                }

                // Update sort indicators in column headers
                document.querySelectorAll('#lb-thead th[data-col]').forEach(th => {
                    const col = th.dataset.col;
                    const arrow = lbSort.col === col ? (lbSort.dir === 'desc' ? ' ▼' : ' ▲') : '';
                    th.textContent = LB_COL_LABELS[col] + arrow;
                });

                tbody.innerHTML = display.map(r => `
    <tr>
      <td style="text-align:right;color:#94a3b8">${r.rank}</td>
      <td><a href="#" data-player-name="${esc(r.name)}" class="player-link ${getTierClass(r.deloRank, allRows.length)}">${esc(r.name)}</a></td>
      <td style="text-align:right;font-variant-numeric:tabular-nums">${Number(r.delo).toFixed(2)}</td>
      <td style="text-align:right;font-variant-numeric:tabular-nums">${r.weighted_win_pc == null ? '<span class="muted">—</span>' : `${r.weighted_win_pc.toFixed(1)}%`}</td>
      <td style="text-align:right;color:#94a3b8">${r.swiss_count}</td>
      <td style="text-align:right;color:#94a3b8">${r.ko_count}</td>
      <td style="text-align:right">${r.event_count}</td>
      <td style="text-align:right">${r.win_count}</td>
      <td style="text-align:right">${r.final_count}</td>
      <td style="text-align:right">${r.topcut_count}</td>
    </tr>
  `).join('');
                tbody.querySelectorAll('a.player-link').forEach(a => {
                    a.addEventListener('click', e => { e.preventDefault(); goToPlayer(a.dataset.playerName); });
                });
            }

            // ═══════════════════════════════════════════════════════════
            //  Round sort helpers
            // ═══════════════════════════════════════════════════════════
            function roundSortKey(name) {
                const swiss = name.match(/^Round (\d+)$/);
                if (swiss) return [0, parseInt(swiss[1], 10)];

                const elim = name.match(/^Top (\d+)$/);
                // Negate so Top 8 (key -8) sorts before Top 4 (key -4) ascending
                if (elim) return [1, -parseInt(elim[1], 10)];

                return [2, 0];
            }

            function compareRounds(a, b) {
                const [at, an] = roundSortKey(a);
                const [bt, bn] = roundSortKey(b);
                return at !== bt ? at - bt : an - bn;
            }

            // ═══════════════════════════════════════════════════════════
            //  Utilities
            // ═══════════════════════════════════════════════════════════
            function esc(str) {
                if (str == null) return '';
                return String(str)
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;');
            }

            function ordinal(n) {
                if (typeof n === 'string' && isNaN(Number(n))) return n;
                const s = ['th', 'st', 'nd', 'rd'];
                const v = n % 100;
                return n + (s[(v - 20) % 10] || s[v] || s[0]);
            }

            // ═══════════════════════════════════════════════════════════
            //  Participation tab
            // ═══════════════════════════════════════════════════════════
            let partMinEvents = 0, partMinWins = 0, partMinFinals = 0, partMinTopcuts = 0;
            let partSetTypeFilter = null; // null = all sets; Set<uuid> = only these sets
            let partSetTypesCache = [];   // [{uuid, display_name}] loaded from DB

            document.getElementById('part-min-events').addEventListener('input', e => { partMinEvents = parseInt(e.target.value, 10) || 0; withLoading(renderParticipation); });
            document.getElementById('part-min-wins').addEventListener('input', e => { partMinWins = parseInt(e.target.value, 10) || 0; withLoading(renderParticipation); });
            document.getElementById('part-min-finals').addEventListener('input', e => { partMinFinals = parseInt(e.target.value, 10) || 0; withLoading(renderParticipation); });
            document.getElementById('part-min-topcuts').addEventListener('input', e => { partMinTopcuts = parseInt(e.target.value, 10) || 0; withLoading(renderParticipation); });

            document.getElementById('part-settype-row').addEventListener('click', e => {
                const chip = e.target.closest('.lb-settype-chip');
                if (!chip) return;
                const uuid = chip.dataset.uuid;
                if (uuid === 'all') {
                    partSetTypeFilter = null;
                } else if (partSetTypeFilter === null) {
                    partSetTypeFilter = new Set([uuid]);
                } else {
                    if (partSetTypeFilter.has(uuid)) {
                        partSetTypeFilter.delete(uuid);
                        if (!partSetTypeFilter.size) partSetTypeFilter = null;
                    } else {
                        partSetTypeFilter.add(uuid);
                    }
                }
                withLoading(renderParticipation);
            });

            // Per-player event/win/final/topcut counts scoped to stClause (same shape as
            // buildLeaderboardSQL's subqueries, but rooted at attendance rather than
            // player_ratings so it works even without a ratings table, and only includes
            // players who attended at least one event in scope).
            function buildParticipationPlayerStatsSQL(stClause) {
                return `
    SELECT ev.player_uuid AS uuid, ev.event_count,
      COALESCE(w.win_count, 0) AS win_count,
      COALESCE(f.final_count, 0) AS final_count,
      COALESCE(tc.topcut_count, 0) AS topcut_count
    FROM (
      SELECT player_uuid, COUNT(DISTINCT competition_uuid) AS event_count FROM (
        SELECT m.player_a_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE ${SET_CHAMP_ONLY} ${stClause}
        UNION ALL
        SELECT m.player_b_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE ${SET_CHAMP_ONLY} ${stClause}
      ) GROUP BY player_uuid
    ) ev
    LEFT JOIN (
      SELECT cr.player_uuid, COUNT(*) AS win_count
      FROM competition_results cr
      JOIN competitions c ON c.uuid = cr.competition_uuid
      WHERE cr.position = '1st' ${stClause}
      GROUP BY cr.player_uuid
    ) w ON w.player_uuid = ev.player_uuid
    LEFT JOIN (
      SELECT player_uuid, COUNT(DISTINCT competition_uuid) AS final_count FROM (
        SELECT m.player_a_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name = 'Top 2' ${stClause}
        UNION ALL
        SELECT m.player_b_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name = 'Top 2' ${stClause}
      ) GROUP BY player_uuid
    ) f ON f.player_uuid = ev.player_uuid
    LEFT JOIN (
      SELECT player_uuid, COUNT(DISTINCT competition_uuid) AS topcut_count FROM (
        SELECT m.player_a_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name LIKE 'Top %' ${stClause}
        UNION ALL
        SELECT m.player_b_uuid AS player_uuid, m.competition_uuid
        FROM matches m JOIN rounds r ON r.uuid = m.round_uuid
        JOIN competitions c ON c.uuid = m.competition_uuid
        WHERE r.name LIKE 'Top %' ${stClause}
      ) GROUP BY player_uuid
    ) tc ON tc.player_uuid = ev.player_uuid`;
            }

            function renderParticipation() {
                const container = document.getElementById('participation-content');

                const tableExists = query(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='set_championship_types'"
                ).length > 0;

                if (!tableExists) {
                    container.innerHTML = `<div class="empty" style="padding:3rem">No set championship type data found in this database.</div>`;
                    return;
                }

                // Load/refresh set type chips when DB changes (mirrors the Leaderboard tab)
                const fresh = query('SELECT sct.uuid, sct.display_name FROM set_championship_types sct LEFT JOIN competitions c ON c.set_championship_type_uuid = sct.uuid GROUP BY sct.uuid, sct.display_name ORDER BY MIN(c.start_date) ASC');
                if (JSON.stringify(fresh) !== JSON.stringify(partSetTypesCache)) {
                    partSetTypesCache = fresh;
                    partSetTypeFilter = null;
                    const row = document.getElementById('part-settype-row');
                    row.style.display = partSetTypesCache.length ? 'flex' : 'none';
                    row.innerHTML = partSetTypesCache.length ? [
                        `<span class="lb-filter-label">Set:</span>`,
                        `<button class="lb-settype-chip active" data-uuid="all">All</button>`,
                        ...partSetTypesCache.map(st =>
                            `<button class="lb-settype-chip" data-uuid="${esc(st.uuid)}">${esc(st.display_name)}</button>`)
                    ].join('') : '';
                } else {
                    document.querySelectorAll('#part-settype-row .lb-settype-chip').forEach(chip => {
                        const isAll = chip.dataset.uuid === 'all';
                        chip.classList.toggle('active',
                            isAll ? partSetTypeFilter === null : partSetTypeFilter?.has(chip.dataset.uuid) ?? false);
                    });
                }

                if (!partSetTypesCache.length) {
                    container.innerHTML = `<div class="empty" style="padding:3rem">No set championship types registered.</div>`;
                    return;
                }

                const stClause = partSetTypeFilter
                    ? `AND c.set_championship_type_uuid IN (${[...partSetTypeFilter].map(u => `'${u}'`).join(',')})`
                    : `AND ${SET_CHAMP_ONLY}`;

                // Qualifying players: attended >=1 event in the selected set(s) and meet
                // every Min threshold, computed the same way Leaderboard's filters do.
                const playerStats = query(buildParticipationPlayerStatsSQL(stClause));
                const hasMinFilter = partMinEvents || partMinWins || partMinFinals || partMinTopcuts;
                const qualifying = playerStats.filter(p =>
                    p.event_count >= partMinEvents &&
                    p.win_count >= partMinWins &&
                    p.final_count >= partMinFinals &&
                    p.topcut_count >= partMinTopcuts
                );

                // Only restrict competition_results to qualifying players when a filter is
                // actually active — with no filters, every attendee already qualifies, and
                // skipping the restriction avoids building a huge IN-list for the common case.
                const qualifyingClause = (hasMinFilter && qualifying.length)
                    ? `AND cr.player_uuid IN (${qualifying.map(p => `'${p.uuid}'`).join(',')})`
                    : hasMinFilter ? `AND 1=0` : '';

                const displayedTypes = partSetTypeFilter
                    ? partSetTypesCache.filter(st => partSetTypeFilter.has(st.uuid))
                    : partSetTypesCache;

                const setTypes = displayedTypes.map(st => {
                    // IN (not a JOIN) for the "has match data" check — joining `matches`
                    // directly would fan out competition_results rows by match count and
                    // wildly inflate total_entries. Not a correlated EXISTS either: matches
                    // has no index on competition_uuid, so that rescans it for every event.
                    const row = query(`
                        SELECT
                            COUNT(DISTINCT c.uuid) AS num_events,
                            COUNT(cr.player_uuid) AS total_entries,
                            COUNT(DISTINCT cr.player_uuid) AS unique_players
                        FROM competitions c
                        LEFT JOIN competition_results cr ON cr.competition_uuid = c.uuid ${qualifyingClause}
                        WHERE c.set_championship_type_uuid = ?
                          AND c.uuid IN (SELECT competition_uuid FROM matches)
                    `, [st.uuid])[0];
                    return { display_name: st.display_name, ...row };
                });

                if (!setTypes.length) {
                    container.innerHTML = `<div class="empty" style="padding:3rem">No set championship types match the current filters.</div>`;
                    return;
                }

                const rows = setTypes.map(st => `<tr>
                        <td>${esc(st.display_name)}</td>
                        <td style="text-align:right">${st.num_events}</td>
                        <td style="text-align:right">${st.total_entries}</td>
                        <td style="text-align:right">${st.unique_players}</td>
                    </tr>`).join('');

                const countNote = hasMinFilter
                    ? `<span class="count-label">${qualifying.length} of ${playerStats.length} attendees meet the filters</span>`
                    : `<span class="count-label">${playerStats.length} attendees</span>`;

                container.innerHTML = `
                <div style="margin-bottom:0.5rem">${countNote}</div>
                <div class="table-wrap">
                    <table>
                        <thead><tr>
                            <th>Set Championship</th>
                            <th style="text-align:right">Events</th>
                            <th style="text-align:right">Total Entries</th>
                            <th style="text-align:right">Unique Players</th>
                        </tr></thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>
                <div style="margin-top:1.5rem">${renderAttendanceBreakdown(qualifying)}</div>`;
            }

            // ── Attendance breakdown: bar chart (exact event count) + cumulative line
            // graph (at least N events), for the given set of {event_count} rows.
            function renderAttendanceBreakdown(players) {
                if (!players.length) {
                    return `<div class="empty" style="padding:2rem">No attendees match the current filters.</div>`;
                }

                const maxEvents = Math.max(...players.map(p => p.event_count));
                const exactCounts = Array.from({ length: maxEvents }, (_, i) => {
                    const n = i + 1;
                    return players.filter(p => p.event_count === n).length;
                });
                const atLeastCounts = exactCounts.map((_, i) =>
                    exactCounts.slice(i).reduce((a, b) => a + b, 0)
                );

                // Total attendances contributed by each group: N players × N events each
                const attendanceTotals = exactCounts.map((c, i) => c * (i + 1));

                const barChart = renderAttendanceBarChart(exactCounts);
                const lineChart = renderAttendanceLineChart(atLeastCounts);
                const totalsChart = renderAttendanceBarChart(attendanceTotals, {
                    fill: '#8b5cf6',
                    caption: 'Events attended (exact) — total attendances from that group',
                    tooltip: (i, v) => `${exactCounts[i]} player${exactCounts[i] !== 1 ? 's' : ''} × ${i + 1} event${i === 0 ? '' : 's'} = ${v} attendance${v !== 1 ? 's' : ''}`,
                });

                return `
                <h3 style="font-size:0.95rem;font-weight:600;margin-bottom:0.25rem">Attendance breakdown</h3>
                <p class="controls-note" style="margin-bottom:0.75rem">Number of players who attended exactly N events (bar chart), how many attended at least N events (line graph), and how many total attendances each group accounts for (bottom bar chart).</p>
                ${barChart}
                ${lineChart}
                ${totalsChart}`;
            }

            function renderAttendanceBarChart(counts, opts = {}) {
                const fill = opts.fill ?? '#3b82f6';
                const caption = opts.caption ?? 'Events attended (exact)';
                const tooltip = opts.tooltip ?? ((i, v) => `${i + 1} event${i === 0 ? '' : 's'}: ${v} player${v !== 1 ? 's' : ''}`);
                const svgW = 720, svgH = 260;
                const mL = 45, mR = 15, mT = 15, mB = 34;
                const plotW = svgW - mL - mR;
                const plotH = svgH - mT - mB;
                const maxCount = Math.max(...counts, 1);
                const n = counts.length;
                const barGap = 2;
                const barW = Math.max(1, plotW / n - barGap);

                const yPos = c => mT + plotH * (1 - c / maxCount);
                const xPos = i => mL + (i * plotW / n);

                let inner = '';
                for (let i = 0; i <= 4; i++) {
                    const c = maxCount * i / 4;
                    const y = yPos(c).toFixed(1);
                    inner += `<line x1="${mL}" y1="${y}" x2="${mL + plotW}" y2="${y}" stroke="#f1f5f9" stroke-width="1"/>`;
                    inner += `<text x="${mL - 6}" y="${+y + 4}" text-anchor="end" font-size="10" fill="#94a3b8">${Math.round(c)}</text>`;
                }

                for (let i = 0; i < n; i++) {
                    const count = counts[i];
                    const x = xPos(i).toFixed(1);
                    const y = yPos(count).toFixed(1);
                    const h = (plotH - (yPos(count) - mT)).toFixed(1);
                    if (count > 0) {
                        inner += `<rect x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${h}" fill="${fill}" fill-opacity="0.85"><title>${tooltip(i, count)}</title></rect>`;
                    }
                }

                // X axis labels — thin out if there are many bars
                const labelStep = Math.max(1, Math.ceil(n / 15));
                for (let i = 0; i < n; i += labelStep) {
                    const lx = (xPos(i) + barW / 2).toFixed(1);
                    inner += `<text x="${lx}" y="${svgH - 8}" text-anchor="middle" font-size="10" fill="#94a3b8">${i + 1}</text>`;
                }
                inner += `<text x="${mL + plotW / 2}" y="${svgH - 1}" text-anchor="middle" font-size="10" fill="#cbd5e1"></text>`;

                return `<svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;max-width:${svgW}px;display:block">${inner}</svg>
                    <p style="text-align:center;font-size:0.75rem;color:#94a3b8;margin-top:-0.25rem">${caption}</p>`;
            }

            function renderAttendanceLineChart(atLeastCounts) {
                const svgW = 720, svgH = 200;
                const mL = 45, mR = 15, mT = 15, mB = 34;
                const plotW = svgW - mL - mR;
                const plotH = svgH - mT - mB;
                const maxCount = Math.max(...atLeastCounts, 1);
                const n = atLeastCounts.length;

                const xPos = i => n > 1 ? mL + (i / (n - 1)) * plotW : mL + plotW / 2;
                const yPos = c => mT + plotH * (1 - c / maxCount);

                let inner = '';
                for (let i = 0; i <= 4; i++) {
                    const c = maxCount * i / 4;
                    const y = yPos(c).toFixed(1);
                    inner += `<line x1="${mL}" y1="${y}" x2="${mL + plotW}" y2="${y}" stroke="#f1f5f9" stroke-width="1"/>`;
                    inner += `<text x="${mL - 6}" y="${+y + 4}" text-anchor="end" font-size="10" fill="#94a3b8">${Math.round(c)}</text>`;
                }

                const pts = atLeastCounts.map((c, i) => `${xPos(i).toFixed(1)},${yPos(c).toFixed(1)}`).join(' ');
                inner += `<polyline points="${pts}" fill="none" stroke="#059669" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
                for (let i = 0; i < n; i++) {
                    inner += `<circle cx="${xPos(i).toFixed(1)}" cy="${yPos(atLeastCounts[i]).toFixed(1)}" r="2.5" fill="#059669"><title>At least ${i + 1} event${i === 0 ? '' : 's'}: ${atLeastCounts[i]} player${atLeastCounts[i] !== 1 ? 's' : ''}</title></circle>`;
                }

                const labelStep = Math.max(1, Math.ceil(n / 15));
                for (let i = 0; i < n; i += labelStep) {
                    inner += `<text x="${xPos(i).toFixed(1)}" y="${svgH - 8}" text-anchor="middle" font-size="10" fill="#94a3b8">${i + 1}</text>`;
                }

                return `<svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;max-width:${svgW}px;display:block">${inner}</svg>
                    <p style="text-align:center;font-size:0.75rem;color:#94a3b8;margin-top:-0.25rem">Events attended (at least)</p>`;
            }

            // ═══════════════════════════════════════════════════════════
            //  Compare tab
            // ═══════════════════════════════════════════════════════════
            let cmpPlayers = [];
            const CMP_COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899'];

            document.getElementById('cmp-search').addEventListener('input', function () {
                const val = this.value.trim();
                const sugBox = document.getElementById('cmp-suggestions');
                if (val.length < 2) { sugBox.style.display = 'none'; sugBox.innerHTML = ''; return; }
                if (!db) { sugBox.style.display = 'none'; return; }
                const matches = query(
                    `SELECT uuid, name FROM players WHERE LOWER(name) LIKE ? ORDER BY name LIMIT 6`,
                    [`%${val.toLowerCase()}%`]
                );
                if (!matches.length) { sugBox.style.display = 'none'; sugBox.innerHTML = ''; return; }
                sugBox.style.display = '';
                sugBox.innerHTML = matches.map(m =>
                    `<div data-uuid="${esc(m.uuid)}" data-name="${esc(m.name)}"
                         style="padding:0.35rem 0.65rem;cursor:pointer;font-size:0.875rem;border-bottom:1px solid #f1f5f9"
                         onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background=''">${esc(m.name)}</div>`
                ).join('');
            });

            document.getElementById('cmp-suggestions').addEventListener('mousedown', e => {
                const div = e.target.closest('[data-uuid]');
                if (!div) return;
                e.preventDefault(); // keep search input focused
                cmpAddPlayer(div.dataset.uuid, div.dataset.name);
            });

            document.addEventListener('mousedown', e => {
                if (!document.getElementById('cmp-search').contains(e.target) &&
                    !document.getElementById('cmp-suggestions').contains(e.target)) {
                    document.getElementById('cmp-suggestions').style.display = 'none';
                }
            });

            // Players are specific to a database, so a newly loaded one starts empty
            function resetCompare() {
                cmpPlayers = [];
                document.getElementById('cmp-search').value = '';
                document.getElementById('cmp-suggestions').style.display = 'none';
                renderCompare();
            }

            function renderCompare() {
                renderCmpTags();
                renderCompareChart();
            }

            function cmpAddPlayer(uuid, name) {
                document.getElementById('cmp-search').value = '';
                document.getElementById('cmp-suggestions').style.display = 'none';
                if (cmpPlayers.find(p => p.uuid === uuid)) return;
                if (cmpPlayers.length >= 6) return;
                cmpPlayers.push({ uuid, name });
                renderCompare();
            }

            function cmpRemovePlayer(uuid) {
                cmpPlayers = cmpPlayers.filter(p => p.uuid !== uuid);
                renderCompare();
            }

            function renderCmpTags() {
                const container = document.getElementById('cmp-tags');
                if (!cmpPlayers.length) { container.innerHTML = ''; return; }
                container.innerHTML = cmpPlayers.map((p, i) =>
                    `<span style="display:inline-flex;align-items:center;gap:0.4rem;background:#f8fafc;border:1px solid ${CMP_COLORS[i]};color:#1e293b;border-radius:999px;padding:0.2rem 0.6rem 0.2rem 0.5rem;font-size:0.85rem">
                        <svg width="10" height="10" style="flex-shrink:0"><circle cx="5" cy="5" r="5" fill="${CMP_COLORS[i]}"/></svg>
                        ${esc(p.name)}
                        <span data-remove-uuid="${esc(p.uuid)}" style="cursor:pointer;color:#94a3b8;font-size:1.1rem;line-height:1;margin-left:1px" title="Remove">×</span>
                    </span>`
                ).join('');
                container.querySelectorAll('[data-remove-uuid]').forEach(el => {
                    el.addEventListener('click', () => cmpRemovePlayer(el.dataset.removeUuid));
                });
            }

            function renderCompareChart() {
                const container = document.getElementById('cmp-chart');
                if (!cmpPlayers.length) {
                    container.innerHTML = '<div class="empty" style="padding:2rem">Search for players above and click their name to add them to the comparison.</div>';
                    return;
                }

                const histTableExists = query(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='player_rating_history'"
                ).length > 0;

                if (!histTableExists) {
                    container.innerHTML = '<div class="empty" style="padding:2rem">No rating history available. Run <code>uv run main.py update-ratings</code> and re-upload your database.</div>';
                    return;
                }

                const allSeries = cmpPlayers.map((p, i) => {
                    const pts = query(
                        `SELECT date, delo FROM player_rating_history WHERE player_uuid = ? ORDER BY date ASC`,
                        [p.uuid]
                    );
                    return { name: p.name, color: CMP_COLORS[i], points: pts };
                }).filter(s => s.points.length > 0);

                if (!allSeries.length) {
                    container.innerHTML = '<div class="empty" style="padding:2rem">No rating history found for the selected players. Run <code>uv run main.py update-ratings</code> and re-upload your database.</div>';
                    return;
                }

                const allDates = [...new Set(allSeries.flatMap(s => s.points.map(p => p.date)))].sort();
                const n = allDates.length;
                // Time-proportional x axis: points are spaced by real elapsed time, not by
                // date index (unlike the player-card mini chart, which is equidistant by design)
                const tMin = Date.parse(allDates[0]);
                const tMax = Date.parse(allDates[n - 1]);
                const allRatings = allSeries.flatMap(s => s.points.map(p => p.delo));

                const svgW = 640, svgH = 280;
                const mL = 55, mR = 20, mT = 16, mB = 36;
                const plotW = svgW - mL - mR;
                const plotH = svgH - mT - mB;
                const minR = Math.min(1000, ...allRatings);
                const maxR = Math.max(1000, ...allRatings);
                const rPad = (maxR - minR) * 0.1 || 30;
                const yMin = minR - rPad, yMax = maxR + rPad;

                const xPos = d => mL + (tMax > tMin ? ((Date.parse(d) - tMin) / (tMax - tMin)) * plotW : plotW / 2);
                const yPos = r => mT + plotH * (1 - (r - yMin) / (yMax - yMin));

                let svgInner = '';

                // Set championship background bands: shade each set's first-to-last
                // competition date range so the chart shows which set was running
                const BAND_COLORS = ['#93c5fd', '#fca5a5', '#86efac', '#fcd34d', '#c4b5fd', '#f9a8d4'];
                const sctExists = query(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='set_championship_types'"
                ).length > 0;
                if (sctExists && tMax > tMin) {
                    const setBands = query(`
                        SELECT sct.display_name AS name, MIN(c.start_time) AS lo, MAX(c.start_time) AS hi
                        FROM set_championship_types sct
                        JOIN competitions c ON c.set_championship_type_uuid = sct.uuid
                        WHERE c.start_time IS NOT NULL
                        GROUP BY sct.uuid ORDER BY lo`);
                    let lastLabelEnd = -Infinity;
                    setBands.forEach((b, i) => {
                        const loT = Math.max(Date.parse(b.lo.slice(0, 10)), tMin);
                        const hiT = Math.min(Date.parse(b.hi.slice(0, 10)), tMax);
                        if (hiT < loT) return; // set entirely outside the plotted range
                        const x0 = mL + ((loT - tMin) / (tMax - tMin)) * plotW;
                        const x1 = mL + ((hiT - tMin) / (tMax - tMin)) * plotW;
                        svgInner += `<rect x="${x0.toFixed(1)}" y="${mT}" width="${Math.max(x1 - x0, 2).toFixed(1)}" height="${plotH}" fill="${BAND_COLORS[i % BAND_COLORS.length]}" fill-opacity="0.18"><title>${esc(b.name)}: ${b.lo.slice(0, 10)} — ${b.hi.slice(0, 10)}</title></rect>`;
                        // Label the band unless it would overlap the previous label
                        const cx = (x0 + x1) / 2;
                        const estHalfW = b.name.length * 2.7;
                        if (cx - estHalfW > lastLabelEnd + 4) {
                            svgInner += `<text x="${cx.toFixed(1)}" y="${mT + 11}" text-anchor="middle" font-size="9" fill="#94a3b8">${esc(b.name)}</text>`;
                            lastLabelEnd = cx + estHalfW;
                        }
                    });
                }

                // Horizontal grid lines + Y axis labels
                for (let i = 0; i <= 4; i++) {
                    const r = yMin + (yMax - yMin) * i / 4;
                    const y = yPos(r).toFixed(1);
                    svgInner += `<line x1="${mL}" y1="${y}" x2="${mL + plotW}" y2="${y}" stroke="#f1f5f9" stroke-width="1"/>`;
                    svgInner += `<text x="${mL - 5}" y="${+y + 4}" text-anchor="end" font-size="10" fill="#94a3b8">${Math.round(r)}</text>`;
                }

                // Baseline at 1000
                const base1000Y = yPos(1000).toFixed(1);
                svgInner += `<line x1="${mL}" y1="${base1000Y}" x2="${mL + plotW}" y2="${base1000Y}" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="4,3"/>`;

                // Series lines and dots
                for (const s of allSeries) {
                    if (s.points.length >= 2) {
                        const pts = s.points.map(p => `${xPos(p.date).toFixed(1)},${yPos(p.delo).toFixed(1)}`).join(' ');
                        svgInner += `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" opacity="0.85"/>`;
                    }
                    for (const p of s.points) {
                        const cx = xPos(p.date).toFixed(1);
                        const cy = yPos(p.delo).toFixed(1);
                        svgInner += `<circle cx="${cx}" cy="${cy}" r="3" fill="${s.color}" stroke="#fff" stroke-width="1.5"><title>${esc(s.name)}: ${p.date} \u2014 ${Number(p.delo).toFixed(2)}</title></circle>`;
                    }
                }

                // X axis date labels — up to 6 ticks evenly spaced in *time*; tick dates are
                // interpolated along the axis (like a normal date axis), not data dates
                if (tMax === tMin) {
                    svgInner += `<text x="${(mL + plotW / 2).toFixed(1)}" y="${svgH - 8}" text-anchor="middle" font-size="10" fill="#94a3b8">${allDates[0]}</text>`;
                } else {
                    const maxLabels = 6;
                    const tickCount = Math.min(maxLabels, n);
                    for (let i = 0; i < tickCount; i++) {
                        const frac = i / (tickCount - 1);
                        const lx = mL + frac * plotW;
                        const tickDate = new Date(tMin + frac * (tMax - tMin)).toISOString().slice(0, 10);
                        const anchor = i === 0 ? 'start' : i === tickCount - 1 ? 'end' : 'middle';
                        svgInner += `<text x="${lx.toFixed(1)}" y="${svgH - 8}" text-anchor="${anchor}" font-size="10" fill="#94a3b8">${tickDate}</text>`;
                    }
                }

                const svgEl = `<svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;max-width:${svgW}px;display:block">${svgInner}</svg>`;

                const legend = allSeries.map(s => {
                    const last = s.points[s.points.length - 1];
                    return `<span style="display:inline-flex;align-items:center;gap:6px;font-size:0.85rem;color:#1e293b">
                        <svg width="20" height="3" style="flex-shrink:0;overflow:visible"><line x1="0" y1="1.5" x2="20" y2="1.5" stroke="${s.color}" stroke-width="2.5"/></svg>
                        ${esc(s.name)} <span style="color:#94a3b8;font-variant-numeric:tabular-nums">${Number(last.delo).toFixed(2)}</span>
                    </span>`;
                }).join('');

                container.innerHTML = svgEl +
                    `<div style="display:flex;flex-wrap:wrap;gap:1rem;margin-top:0.75rem;padding-left:${mL}px">${legend}</div>`;
            }

            // ═══════════════════════════════════════════════════════════
            //  Tournament Report tab
            // ═══════════════════════════════════════════════════════════
            // Self-hosted CORS proxy (Cloudflare Worker) — source in the
            // playhub-upcoming-set-champs-web-ui repo's worker/ dir, deployed via the
            // Cloudflare dashboard. It injects the x-game-slug/Origin/Referer headers
            // the PlayHub API requires; without them the API returns 401, which is what
            // corsproxy.io started doing here.
            const API_PROXY_BASE = 'https://playhub-cors-proxy.5uperdan.workers.dev';

            function phFetch(path) {
                return fetch(API_PROXY_BASE + path, { cache: 'no-store' });
            }

            function trStatus(msg, isError = false) {
                const el = document.getElementById('tr-status');
                el.textContent = msg;
                el.style.color = isError ? '#dc2626' : '#64748b';
            }

            async function fetchAllRegistrations(eventId) {
                let page = 1;
                const all = [];
                while (true) {
                    const res = await phFetch(`/events/${eventId}/registrations/?page_size=100&page=${page}`);
                    if (!res.ok) throw new Error(`API returned ${res.status}`);
                    const data = await res.json();
                    const results = data.results ?? [];
                    all.push(...results);
                    if (!data.next_page_number) break;
                    page = data.next_page_number;
                    trStatus(`Fetching registrations… (${all.length} so far)`);
                }
                return all;
            }

            // ── Comparison state ──
            // The tournaments being compared, in the order added. Each entry is
            //   { eventId, status: 'loading' | 'ok' | 'error', error, meta, players, stats, source, whatIf }
            // meta is { name, venue, date }. source is 'db' for completed events, which are
            // built entirely from the database (trStoredField) without touching Play Hub, or
            // 'live' for the rest, whose players come from the live registrations API so they
            // are current even when the uploaded file is old. Ratings always come from the
            // database. whatIf holds the players added to and removed from the predictions by
            // hand (trWhatIfField).
            let trEvents = [];
            let trSelectedId = null;
            // The card list is rebuilt only when this changes, so a slow load finishing
            // in another column doesn't collapse the cards you have open.
            let trRenderedCardsKey = null;
            // Generous enough that a date search shows every event that day (the busiest
            // Saturdays have ~30); past this the list says it is truncated.
            const TR_SEARCH_LIMIT = 100;

            const TR_TIERS = [
                { key: 'elite',     label: 'Elite',     range: 'top 2%', color: '#7c3aed' },
                { key: 'subElite',  label: 'Sub-elite', range: '2–5%',   color: '#2563eb' },
                { key: 'excellent', label: 'Excellent', range: '5–10%',  color: '#0891b2' },
                { key: 'great',     label: 'Great',     range: '10–25%', color: '#059669' },
            ];
            // Events of 17+ players cut to a Top 8, so this is the field you'd have to beat.
            // Called "best 8", never "top 8": these are the highest-rated players, not the top cut.
            const TR_BEST_N = 8;
            // DEFAULT_PLAYER_RATING in the pipeline's db.py.
            const TR_DEFAULT_RATING = 1000;

            /**
             * Tier counts and Delo depth for one field. Pure: no database or DOM access.
             *
             * players: [{ name, ri }], where ri is fetchRatingInfo() output or null for a
             * player not in the database / without a rating. Tiers use getTierClass()'s
             * inclusive boundaries; ri.rank is null outside the top third of the pool,
             * which is below every tier anyway.
             *
             * Returns { total, rated, tiers, bestAvg, median }: bestAvg is the mean of the
             * bestN highest ratings, median is over the whole field. Both follow the
             * pipeline's rule for competitions.best_8_mean_delo / field_median_delo, so live
             * and stored events can be ranked against each other: unrated players count at the
             * default rating, and both are null when the field is smaller than bestN.
             */
            function computeFieldStats(players, bestN = 8) {
                const tiers = { elite: [], subElite: [], excellent: [], great: [] };
                let rated = 0;
                for (const pl of players) {
                    const ri = pl.ri;
                    if (!ri || ri.delo == null) continue;
                    rated++;
                    if (ri.rank == null || !ri.total) continue;
                    const pct = ri.rank / ri.total;
                    if (pct <= 0.02) tiers.elite.push(pl.name);
                    else if (pct <= 0.05) tiers.subElite.push(pl.name);
                    else if (pct <= 0.10) tiers.excellent.push(pl.name);
                    else if (pct <= 0.25) tiers.great.push(pl.name);
                }
                const n = players.length;
                let bestAvg = null;
                let median = null;
                if (n >= bestN) {
                    const field = players
                        .map(pl => pl.ri?.delo == null ? TR_DEFAULT_RATING : Number(pl.ri.delo))
                        .sort((a, b) => b - a);
                    bestAvg = field.slice(0, bestN).reduce((a, b) => a + b, 0) / bestN;
                    median = n % 2 === 1 ? field[(n - 1) / 2] : (field[n / 2 - 1] + field[n / 2]) / 2;
                }
                return { total: n, rated, tiers, bestAvg, median };
            }

            // Standard cuts: Top 4 for 9-16 players, Top 8 for 17+. Smaller events have none.
            const TR_PREDICT_MIN = 9;
            const trCutSize = n => (n < TR_PREDICT_MIN ? 0 : n <= 16 ? 4 : 8);

            /**
             * Chances for each player of making the cut, reaching the final and winning, in
             * the order given: [{ cut, final, win }], or null below TR_PREDICT_MIN players.
             * Pure: no database or DOM access.
             *
             * strengths: [{ cut, final, win }] from player_ratings, null for a player without
             * a rating, who counts as a first-timer (0). They are log-odds that only mean
             * something against the rest of the field, so each stage is shifted until its
             * chances add up to the places available. Must match chances() in the pipeline's
             * analysis/event_prediction.py, which the strengths were fitted with.
             */
            function trPredictions(strengths) {
                const n = strengths.length;
                if (n < TR_PREDICT_MIN) return null;
                const sigmoid = z => 1 / (1 + Math.exp(-z));
                const stage = (key, places) => {
                    const raw = strengths.map(s => s?.[key] ?? 0);
                    const mean = raw.reduce((a, b) => a + b, 0) / n;
                    const z = raw.map(x => (x - mean) * n / (n - 1));
                    let low = -30, high = 30;
                    for (let i = 0; i < 60; i++) {
                        const mid = (low + high) / 2;
                        if (z.reduce((sum, x) => sum + sigmoid(x + mid), 0) < places) low = mid;
                        else high = mid;
                    }
                    return z.map(x => sigmoid(x + low));
                };
                const cut = stage('cut', trCutSize(n)), final = stage('final', 2), win = stage('win', 1);
                return strengths.map((_, i) => ({ cut: cut[i], final: final[i], win: win[i] }));
            }

            function trEventMetaFromDb(eventId) {
                const rows = query(`
                    SELECT c.name, c.start_date, c.set_championship_type_uuid AS set_uuid, v.name AS venue_name
                    FROM competitions c
                    LEFT JOIN venues v ON v.ph_uuid = c.venue_uuid
                    WHERE c.ph_event_id = ?`, [Number(eventId)]);
                return rows.length ? {
                    name: rows[0].name, venue: rows[0].venue_name, date: rows[0].start_date, setUuid: rows[0].set_uuid,
                } : null;
            }

            /**
             * A completed event's field from the database alone: { players, stats }, or null
             * if it has to be fetched from Play Hub.
             *
             * Used when update-ratings has stored the event's Delo figures, or has
             * deliberately left it null because fewer than 8 people played. Ratings are the
             * ones going INTO the event.
             */
            function trStoredField(eventId) {
                const comp = query(`
                    SELECT c.uuid, c.is_complete, c.best_8_mean_delo, c.field_median_delo
                    FROM competitions c
                    WHERE c.ph_event_id = ? AND ${SET_CHAMP_ONLY}`, [Number(eventId)])[0];
                if (!comp) return null;

                const inMatches = `
                    SELECT player_a_uuid AS player_uuid FROM matches WHERE competition_uuid = ?
                    UNION
                    SELECT player_b_uuid FROM matches WHERE competition_uuid = ?`;
                if (comp.best_8_mean_delo == null) {
                    const played = query(`SELECT COUNT(*) AS n FROM (${inMatches})`, [comp.uuid, comp.uuid])[0].n;
                    const tooSmall = comp.is_complete && played > 0 && played < TR_BEST_N;
                    if (!tooSmall) return null;
                }

                // The field is whoever has a match, which is also what attended_player_count
                // holds.
                const before = fetchRatingsBefore(eventId);
                const players = query(`
                    SELECT p.uuid, p.name
                    FROM (${inMatches}) f
                    JOIN players p ON p.uuid = f.player_uuid
                    LEFT JOIN competition_results cr
                      ON cr.player_uuid = p.uuid AND cr.competition_uuid = ?
                    ORDER BY cr.position IS NULL, CAST(LTRIM(cr.position, '=') AS INTEGER), LOWER(p.name)`,
                    [comp.uuid, comp.uuid, comp.uuid])
                    .map(p => ({ displayName: p.name, name: p.name, uuid: p.uuid, ri: before.get(p.uuid) ?? null }));

                return {
                    players,
                    stats: {
                        ...computeFieldStats(players, TR_BEST_N),
                        bestAvg: comp.best_8_mean_delo,
                        median: comp.field_median_delo,
                    },
                };
            }

            /**
             * Where an event's best-8 mean and field median Delo place among the completed events of its own set
             * and of the set before it: { lastSet, thisSet }, each { setName, total, avgRank,
             * medianRank } or null. 1st is the hardest. total counts the event itself, and is
             * 0 when the set has no other completed events. Null altogether when the event has
             * no Delo figures or isn't in a set championship.
             */
            function trDifficulty({ eventId, meta, stats }) {
                if (!meta?.setUuid || stats.bestAvg == null) return null;
                // Sets in release order, which their first event's date gives.
                const sets = query(`
                    SELECT sct.uuid, sct.display_name
                    FROM set_championship_types sct
                    JOIN competitions c ON c.set_championship_type_uuid = sct.uuid
                    GROUP BY sct.uuid, sct.display_name
                    ORDER BY MIN(c.start_date)`);
                // A set with no imported events isn't listed, so it can only be the newest.
                const found = sets.findIndex(s => s.uuid === meta.setUuid);
                const thisIndex = found === -1 ? sets.length : found;

                const rankIn = set => {
                    if (!set) return null;
                    const r = query(`
                        SELECT COUNT(*) AS others,
                               COALESCE(SUM(c.best_8_mean_delo > ?), 0) AS avg_above,
                               COALESCE(SUM(c.field_median_delo > ?), 0) AS median_above
                        FROM competitions c
                        WHERE c.set_championship_type_uuid = ?
                          AND c.best_8_mean_delo IS NOT NULL
                          AND c.ph_event_id IS NOT ?`,
                        [stats.bestAvg, stats.median, set.uuid, Number(eventId)])[0];
                    return {
                        setName: set.display_name,
                        total: r.others ? r.others + 1 : 0,
                        avgRank: r.avg_above + 1,
                        medianRank: r.median_above + 1,
                    };
                };
                return { lastSet: rankIn(sets[thisIndex - 1]), thisSet: rankIn(sets[thisIndex]) };
            }

            /** Best effort, for events added by URL that the pipeline hasn't imported. */
            async function trEventMetaFromApi(eventId) {
                try {
                    const res = await phFetch(`/events/${eventId}`);
                    if (!res.ok) return null;
                    const d = await res.json();
                    return {
                        name: d.name ?? null,
                        venue: d.store?.name ?? null,
                        date: (d.start_datetime || '').split('T')[0] || null,
                        setUuid: d.event_configuration_template ? query(
                            'SELECT uuid FROM set_championship_types WHERE event_configuration_template = ?',
                            [d.event_configuration_template])[0]?.uuid ?? null : null,
                    };
                } catch {
                    return null;
                }
            }

            /** ratingOf: player uuid -> rating info, or null without one. */
            function trPlayersFromRegistrations(registrations, ratingOf) {
                return registrations.map(reg => {
                    const user = reg.user ?? {};
                    const phUserId = user.id ?? null;
                    const displayName = reg.best_identifier ?? user.best_identifier ?? 'Unknown';
                    // Look up by Play Hub user ID first, then by exact name
                    let row = null;
                    if (phUserId != null) {
                        row = query('SELECT uuid, name FROM players WHERE ph_user_id = ?', [phUserId])[0] ?? null;
                    }
                    if (!row) {
                        row = query('SELECT uuid, name FROM players WHERE LOWER(name) = LOWER(?)', [displayName])[0] ?? null;
                    }
                    return {
                        displayName,
                        name: row ? row.name : displayName,
                        uuid: row ? row.uuid : null,
                        ri: row ? ratingOf(row.uuid) : null,
                    };
                });
            }

            /** Whether the event has been played, so its players are shown with their ratings before it. */
            function trIsPast(entry) {
                const today = new Date().toISOString().slice(0, 10);
                return entry.source === 'db' || (!!entry.meta?.date && entry.meta.date < today);
            }

            // ── Adding and removing tournaments ──
            async function addTournament(eventId) {
                eventId = String(eventId);
                if (trEvents.some(e => e.eventId === eventId)) {
                    trSelectedId = eventId;
                    renderTournamentReport();
                    return;
                }
                const entry = {
                    eventId, status: 'loading', error: null,
                    meta: trEventMetaFromDb(eventId), players: [], stats: null, source: null,
                    whatIf: { removed: new Set(), added: [], nextKey: 0 },
                };
                trEvents.push(entry);
                trSelectedId = eventId;
                await loadTournamentEntry(entry);
            }

            async function loadTournamentEntry(entry) {
                entry.error = null;
                const stored = trStoredField(entry.eventId);
                if (stored) {
                    Object.assign(entry, stored, { status: 'ok', source: 'db' });
                    entry.stats.difficulty = trDifficulty(entry);
                    renderTournamentReport();
                    return;
                }
                entry.status = 'loading';
                entry.source = 'live';
                renderTournamentReport();
                try {
                    if (!entry.meta) entry.meta = await trEventMetaFromApi(entry.eventId);
                    const registrations = await fetchAllRegistrations(entry.eventId);
                    // Removed, or the database changed, while this was in flight.
                    if (!trEvents.includes(entry)) return;
                    let ratingOf = fetchRatingInfo;
                    if (trIsPast(entry)) {
                        const before = fetchRatingsBefore(entry.eventId, entry.meta.date);
                        ratingOf = uuid => before.get(uuid) ?? null;
                    }
                    entry.players = trPlayersFromRegistrations(registrations, ratingOf);
                    entry.stats = computeFieldStats(entry.players, TR_BEST_N);
                    entry.stats.difficulty = trDifficulty(entry);
                    entry.status = 'ok';
                } catch (err) {
                    if (!trEvents.includes(entry)) return;
                    entry.status = 'error';
                    entry.error = err.message;
                }
                if (trEvents.every(e => e.status !== 'loading')) trStatus('');
                renderTournamentReport();
            }

            function removeTournament(eventId) {
                trEvents = trEvents.filter(e => e.eventId !== eventId);
                if (trSelectedId === eventId) {
                    trSelectedId = trEvents.length ? trEvents[trEvents.length - 1].eventId : null;
                }
                renderTournamentReport();
                renderTrSearchResults();
            }

            /** A different database invalidates every player lookup and rating. */
            function resetTournamentComparison() {
                trEvents = [];
                trSelectedId = null;
                trRenderedCardsKey = null;
                document.getElementById('tr-search').value = '';
                document.getElementById('tr-url').value = '';
                trStatus('');
                renderTrSearchResults();
                renderTournamentReport();
            }

            // ── Rendering ──
            function trColumnLabel(entry) {
                const m = entry.meta;
                return {
                    title: m?.venue || m?.name || `Event ${entry.eventId}`,
                    date: m?.date || '',
                    tooltip: m?.name || '',
                };
            }

            function fmtDelo(v) {
                return v == null ? '—' : Number(v).toFixed(1);
            }

            function renderTournamentReport() {
                renderComparisonTable();
                renderSelectedCards();
            }

            function renderComparisonTable() {
                const el = document.getElementById('tr-strength-summary');
                if (!trEvents.length) {
                    el.style.display = 'none';
                    el.innerHTML = '';
                    return;
                }
                el.style.display = '';

                const selClass = e => (e.eventId === trSelectedId ? ' tr-selected' : '');

                const heads = trEvents.map(e => {
                    const lbl = trColumnLabel(e);
                    const state = e.status === 'loading'
                        ? '<div class="tr-col-state">Loading…</div>'
                        : e.status === 'error'
                            ? `<div class="tr-col-state tr-col-error" title="${esc(e.error)}">Failed · <button type="button" class="tr-retry" data-event-id="${esc(e.eventId)}">Retry</button></div>`
                            : '';
                    return `<th class="tr-col${selClass(e)}" data-event-id="${esc(e.eventId)}" title="${esc(lbl.tooltip)}">
                        <button type="button" class="tr-remove" data-event-id="${esc(e.eventId)}" title="Remove from comparison" aria-label="Remove ${esc(lbl.title)}">✕</button>
                        <div class="tr-col-title">${esc(lbl.title)}</div>
                        <div class="tr-col-date">${esc(lbl.date)}</div>
                        ${state}
                    </th>`;
                }).join('');

                const row = (label, valueFn, labelStyle = '') => {
                    const cells = trEvents.map(e => {
                        const v = e.status === 'ok' ? valueFn(e.stats) : '<span class="muted">—</span>';
                        return `<td class="tr-col${selClass(e)}" data-event-id="${esc(e.eventId)}">${v}</td>`;
                    }).join('');
                    return `<tr><th scope="row"${labelStyle}>${label}</th>${cells}</tr>`;
                };

                const rankCell = (d, key) => {
                    if (!d) return '—';
                    if (!d.total) return '<span class="muted">none completed yet</span>';
                    const r = d[key];
                    return `<span title="Among ${d.total - 1} other completed ${esc(d.setName)} events">${ordinal(r)} of ${d.total}</span>
                        <div class="tr-range">${esc(d.setName)}</div>`;
                };

                const rows = [
                    row('Players', s => s.total),
                    ...TR_TIERS.map(t => row(
                        `${t.label} <span class="tr-range">(${t.range})</span>`,
                        s => s.tiers[t.key].length,
                        ` style="color:${t.color}"`,
                    )),
                    row(`Best-${TR_BEST_N} avg Delo`, s => fmtDelo(s.bestAvg)),
                    row('Median Delo', s => fmtDelo(s.median)),
                    row('Avg rank: preceding set', s => rankCell(s.difficulty?.lastSet, 'avgRank')),
                    row('Median rank: preceding set', s => rankCell(s.difficulty?.lastSet, 'medianRank')),
                    row("Avg rank: tournament's set", s => rankCell(s.difficulty?.thisSet, 'avgRank')),
                    row("Median rank: tournament's set", s => rankCell(s.difficulty?.thisSet, 'medianRank')),
                    row('Rated', s => `${s.rated}/${s.total}`),
                ].join('');

                const n = trEvents.length;
                el.innerHTML = `
                <div class="tr-compare-head">
                  <span>Tournament Strength <span class="muted" style="font-weight:400">(${n} tournament${n === 1 ? '' : 's'})</span></span>
                  <span>
                    <button type="button" id="tr-strength-copy-btn" class="tr-small-btn">Copy</button>
                    <span id="tr-strength-copy-status" class="tr-copy-status"></span>
                  </span>
                </div>
                <div class="table-wrap"><table class="tr-compare">
                  <thead><tr><th></th>${heads}</tr></thead>
                  <tbody>${rows}</tbody>
                </table></div>
                <p class="tr-note">Ranks compare the Best-${TR_BEST_N} avg Delo, or the Median Delo of the whole field, with completed events in that set; 1st is the hardest. Unrated players count at ${TR_DEFAULT_RATING}. These figures need at least ${TR_BEST_N} players, and an upcoming event's ranks will move as people sign up.</p>
                ${trEvents.some(trIsPast) ? '<p class="tr-note">Past events use ratings and ranks from just before the event.</p>' : ''}`;
            }

            function trPlayerCardHtml(pl, isPast) {
                const inDb = pl.uuid != null;
                const bodyId = `tr-pbody-${esc(pl.uuid ?? pl.displayName.replace(/\W/g, '_'))}`;
                return `
                    <div class="player-card${inDb ? '' : ' tr-unknown'}" data-uuid="${esc(pl.uuid)}">
                      <div class="player-card-header" onclick="trTogglePlayer(this)">
                        ${buildPlayerHeader(pl.name, pl.ri, isPast && inDb ? 'no earlier matches' : '')}
                        <span class="chevron">${inDb ? '▼' : '—'}</span>
                      </div>
                      <div class="player-card-body" id="${bodyId}">
                        ${inDb ? '<div class="empty">Loading…</div>' : '<div class="comp-section" style="color:#94a3b8;font-style:italic">Not found in database</div>'}
                      </div>
                    </div>`;
            }

            /** Predictions are for events that haven't been played: today's or later, fetched live. */
            function trCanPredict(entry) {
                // Once its date has passed, current strengths would include the event's own results.
                const today = new Date().toISOString().slice(0, 10);
                return entry?.status === 'ok' && entry.source === 'live' && !!entry.meta?.date && entry.meta.date >= today;
            }

            /**
             * The field to predict: [{ key, pl, state }], state being 'signed-up', 'added' or
             * 'removed'. entry.players is never changed, so the comparison table, the cards and
             * the "before" chances always describe the real sign-ups.
             */
            function trWhatIfField(entry) {
                return [
                    ...entry.players.map((pl, i) => ({
                        key: `s${i}`, pl, state: entry.whatIf.removed.has(`s${i}`) ? 'removed' : 'signed-up',
                    })),
                    ...entry.whatIf.added.map(({ key, pl }) => ({ key, pl, state: 'added' })),
                ];
            }

            function trPredictionsHtml(entry) {
                if (!trCanPredict(entry)) return '';
                const lbl = trColumnLabel(entry);
                const strengthOf = pl => pl.ri?.strength ?? null;
                const all = trWhatIfField(entry);
                const field = all.filter(f => f.state !== 'removed');
                const removed = all.filter(f => f.state === 'removed');
                const nAdded = entry.whatIf.added.length;
                const edited = nAdded > 0 || removed.length > 0;

                const chances = trPredictions(field.map(f => strengthOf(f.pl)));
                const before = edited ? trPredictions(entry.players.map(strengthOf)) : null;
                const beforeByKey = new Map(before?.map((c, i) => [`s${i}`, c]));

                const shown = p => (p < 0.01 ? 0 : Math.round(100 * p));
                const cell = (now, was) => {
                    if (now == null) return '<td class="tr-chance muted">—</td>';
                    const diff = was == null ? 0 : shown(now) - shown(was);
                    const change = diff
                        ? ` <span class="tr-change" title="Was ${shown(was) || '&lt;1'}% with the real sign-ups">${diff > 0 ? '+' : '−'}${Math.abs(diff)}</span> `
                        : '';
                    return `<td class="tr-chance">${change}${shown(now) || '&lt;1'}%</td>`;
                };
                const nameHtml = pl => `<span class="${pl.ri ? getTierClass(pl.ri.rank, pl.ri.total) : ''}">${esc(pl.name)}</span>${pl.ri ? '' : ' <span class="muted">(no match history)</span>'}`;
                const button = (f, label, text) => `<td class="tr-field-action"><button type="button" class="tr-field-btn" data-key="${f.key}" aria-label="${label} ${esc(f.pl.name)}" title="${label}">${text}</button></td>`;

                const rows = field
                    .map((f, i) => ({ f, c: chances?.[i], was: beforeByKey.get(f.key) }))
                    .sort((a, b) => (b.c?.win ?? 0) - (a.c?.win ?? 0) || a.f.pl.name.localeCompare(b.f.pl.name))
                    .map(({ f, c, was }) => `<tr>
                        <td>${nameHtml(f.pl)}${f.state === 'added' ? ' <span class="tr-added-tag">added</span>' : ''}</td>
                        ${cell(c?.cut, was?.cut)}${cell(c?.final, was?.final)}${cell(c?.win, was?.win)}
                        ${button(f, 'Remove', '✕')}
                    </tr>`).join('');
                const removedRows = removed.map(f => `<tr class="tr-removed-row">
                        <td>${nameHtml(f.pl)}</td>
                        <td class="tr-chance" colspan="3">removed</td>
                        ${button(f, 'Put back', '↩')}
                    </tr>`).join('');

                const cut = trCutSize(field.length), cutBefore = trCutSize(entry.players.length);
                const summary = edited ? `<p class="tr-note tr-whatif-summary">
                    <strong>What if:</strong> ${field.length} players${nAdded ? `, ${nAdded} added` : ''}${removed.length ? `, ${removed.length} removed` : ''}.
                    ${chances && before ? 'Small figures show the change from the real sign-ups.' : ''}
                    ${chances && before && cut !== cutBefore ? `The cut is now Top ${cut} instead of Top ${cutBefore}.` : ''}
                    <button type="button" class="tr-small-btn" id="tr-whatif-reset">Reset to real sign-ups</button></p>` : '';

                const note = chances
                    ? `Chances against everyone ${edited ? 'in this list' : 'signed up so far'}, from each player's win record (recent matches count more) and how many matches they've played. Adding or removing players here only changes this table.`
                    : `Predictions need at least ${TR_PREDICT_MIN} players. ${edited ? `This list has ${field.length}` : `${field.length} signed up so far`}. You can add players to see how it might look.`;

                return `<h3 class="tr-cards-title">Predicted results at ${esc(lbl.title)}${lbl.date ? ` · ${esc(lbl.date)}` : ''}</h3>
                <div class="tr-predictions">
                  <div class="tr-search-wrap">
                    <input id="tr-whatif-search" type="search" autocomplete="off" aria-label="Add a player to the predictions"
                        placeholder="What if…? Add a player by name">
                    <div id="tr-whatif-results" class="tr-search-results" style="display:none"></div>
                  </div>
                  ${summary}
                  ${all.length ? `<div class="table-wrap"><table>
                    <thead><tr><th>Player</th><th class="tr-chance">${cut ? `Make Top ${cut}` : 'Make the cut'}</th><th class="tr-chance">Reach final</th><th class="tr-chance">Win</th><th></th></tr></thead>
                    <tbody>${rows}${removedRows}</tbody>
                  </table></div>` : ''}
                  <p class="tr-note">${note}</p>
                </div>`;
            }

            function renderPredictions() {
                const entry = trEvents.find(e => e.eventId === trSelectedId) ?? null;
                document.getElementById('tr-predictions').innerHTML = trPredictionsHtml(entry);
            }

            /** Suggestions for the "add a player" box, plus an option for someone not in the database. */
            function renderWhatIfResults() {
                const entry = trEvents.find(e => e.eventId === trSelectedId);
                const box = document.getElementById('tr-whatif-results');
                const typed = document.getElementById('tr-whatif-search').value.trim();
                if (!entry || typed.length < 2) {
                    box.style.display = 'none';
                    box.innerHTML = '';
                    return;
                }
                const q = typed.toLowerCase();
                const found = query(`
                    SELECT p.uuid, p.name, r.delo, r.match_count
                    FROM players p LEFT JOIN player_ratings r ON r.player_uuid = p.uuid
                    WHERE INSTR(LOWER(p.name), ?) > 0
                    ORDER BY LOWER(p.name) <> ?, INSTR(LOWER(p.name), ?) <> 1, r.match_count IS NULL, r.match_count DESC
                    LIMIT 8`, [q, q, q]);
                const playing = new Set(trWhatIfField(entry).filter(f => f.state !== 'removed').map(f => f.pl.uuid));
                box.innerHTML = found.map(p => {
                    const isIn = playing.has(p.uuid);
                    return `<button type="button" class="tr-search-item${isIn ? ' tr-added' : ''}" data-uuid="${esc(p.uuid)}"${isIn ? ' disabled' : ''}>
                        <span class="tr-si-venue">${esc(p.name)}</span>
                        <span class="tr-si-name">${p.delo == null ? 'no match history' : `Delo ${fmtDelo(p.delo)} · ${p.match_count} matches`}</span>
                        ${isIn ? '<span class="tr-si-count">already in</span>' : ''}
                    </button>`;
                }).join('') + `<button type="button" class="tr-search-item" data-new-name="${esc(typed)}">
                        <span class="tr-si-name">Add “${esc(typed)}” as a first-time player</span>
                    </button>`;
                box.style.display = '';
            }

            function trWhatIfAdd({ uuid = null, name = null }) {
                const entry = trEvents.find(e => e.eventId === trSelectedId);
                if (!entry) return;
                const existing = uuid && trWhatIfField(entry).find(f => f.pl.uuid === uuid);
                if (existing) {
                    entry.whatIf.removed.delete(existing.key);
                } else {
                    const known = uuid ? query('SELECT name FROM players WHERE uuid = ?', [uuid])[0].name : name;
                    entry.whatIf.added.push({
                        key: `a${entry.whatIf.nextKey++}`,
                        pl: { displayName: known, name: known, uuid, ri: uuid ? fetchRatingInfo(uuid) : null },
                    });
                }
                renderPredictions();
                document.getElementById('tr-whatif-search').focus(); // ready to add another
            }

            /** Removes a player, or puts back one already removed. An added player just goes. */
            function trWhatIfToggle(key) {
                const entry = trEvents.find(e => e.eventId === trSelectedId);
                if (!entry) return;
                const { removed } = entry.whatIf;
                if (key.startsWith('a')) entry.whatIf.added = entry.whatIf.added.filter(a => a.key !== key);
                else if (!removed.delete(key)) removed.add(key);
                renderPredictions();
            }

            function renderSelectedCards() {
                const headEl = document.getElementById('tr-cards-head');
                const resultsEl = document.getElementById('tr-results');
                const copyRow = document.getElementById('tr-copy-row');
                const entry = trEvents.find(e => e.eventId === trSelectedId) ?? null;

                const key = entry ? `${entry.eventId}:${entry.status}` : 'none';
                if (key === trRenderedCardsKey) return;
                trRenderedCardsKey = key;
                document.getElementById('tr-copy-status').textContent = '';
                renderPredictions();

                if (!entry) {
                    headEl.innerHTML = '';
                    resultsEl.innerHTML = '';
                    copyRow.style.display = 'none';
                    return;
                }

                const lbl = trColumnLabel(entry);
                const where = `${esc(lbl.title)}${lbl.date ? ` · ${esc(lbl.date)}` : ''}`;
                if (entry.status !== 'ok') {
                    headEl.innerHTML = `<h3 class="tr-cards-title">Players at ${where}</h3>`;
                    resultsEl.innerHTML = entry.status === 'loading'
                        ? '<div class="empty">Loading registrations…</div>'
                        : `<div class="empty">Could not load registrations: ${esc(entry.error)}</div>`;
                    copyRow.style.display = 'none';
                    return;
                }

                const found = entry.players.filter(p => p.uuid != null).length;
                headEl.innerHTML = `<h3 class="tr-cards-title">Players at ${where}
                    <span class="muted" style="font-weight:400;font-size:0.85rem">(${entry.players.length} players · ${found} found in database)</span></h3>
                    ${trIsPast(entry) ? '<p class="tr-note" style="margin:-0.35rem 0 0.6rem">Delo, rank, weighted win % and matches are from just before this event.</p>' : ''}`;
                if (!entry.players.length) {
                    resultsEl.innerHTML = '<div class="empty">No registrations found for this event.</div>';
                    copyRow.style.display = 'none';
                    return;
                }
                resultsEl.innerHTML = entry.players.map(pl => trPlayerCardHtml(pl, trIsPast(entry))).join('');
                copyRow.style.display = found > 0 ? '' : 'none';
            }

            /**
             * Copy text and report the outcome in statusEl. Browsers can refuse clipboard
             * access (permissions, an insecure context, an embedding policy); without the
             * catch the button would silently do nothing.
             */
            function trCopyToClipboard(text, statusEl) {
                const show = (msg, ms) => {
                    statusEl.textContent = msg;
                    setTimeout(() => { if (statusEl.textContent === msg) statusEl.textContent = ''; }, ms);
                };
                navigator.clipboard.writeText(text).then(
                    () => show('Copied!', 2000),
                    () => show('Copy failed — your browser blocked clipboard access', 4000),
                );
            }

            /**
             * Plain-text comparison. A single tournament gives the long-standing
             * "Tournament Strength" block plus the Delo and difficulty lines; several are
             * separated by blank lines, each headed by its venue and date.
             */
            function trComparisonText() {
                const ready = trEvents.filter(e => e.status === 'ok');
                return ready.map(e => {
                    const s = e.stats;
                    const lbl = trColumnLabel(e);
                    const lines = [];
                    if (ready.length > 1) lines.push(`${lbl.title}${lbl.date ? ` · ${lbl.date}` : ''}`);
                    lines.push(`Tournament Strength (${s.total} players)`);
                    TR_TIERS.forEach(t => lines.push(`${t.label} (${t.range}): ${s.tiers[t.key].length}`));
                    lines.push(`Best-${TR_BEST_N} avg Delo: ${fmtDelo(s.bestAvg)}`);
                    lines.push(`Median Delo: ${fmtDelo(s.median)}`);
                    for (const [label, d] of [['preceding set', s.difficulty?.lastSet], ["tournament's set", s.difficulty?.thisSet]]) {
                        if (!d?.total) continue;
                        lines.push(`Difficulty: ${label} (${d.setName}): ${ordinal(d.avgRank)} of ${d.total} by avg, ${ordinal(d.medianRank)} by median`);
                    }
                    lines.push(`Rated: ${s.rated}/${s.total}`);
                    return lines.join('\n');
                }).join('\n\n');
            }

            // ── Picking tournaments from the database ──
            function renderTrSearchResults() {
                const input = document.getElementById('tr-search');
                const el = document.getElementById('tr-search-results');
                const term = input.value.trim().toLowerCase();
                if (term.length < 2 || !db) {
                    el.innerHTML = '';
                    el.style.display = 'none';
                    return;
                }

                const today = new Date().toISOString().slice(0, 10);
                const like = `%${term}%`;
                // Upcoming events first (soonest first), then past ones (most recent first).
                const rows = query(`
                    SELECT c.ph_event_id, c.name, c.start_date, c.attended_player_count, v.name AS venue_name
                    FROM competitions c
                    LEFT JOIN venues v ON v.ph_uuid = c.venue_uuid
                    WHERE c.ph_event_id IS NOT NULL
                      AND ${SET_CHAMP_ONLY}
                      AND (LOWER(c.name) LIKE ? OR LOWER(COALESCE(v.name, '')) LIKE ? OR c.start_date LIKE ?)
                      AND COALESCE(c.display_status, '') NOT IN ('canceled', 'cancelled')
                    ORDER BY (c.start_date >= ?) DESC,
                             CASE WHEN c.start_date >= ? THEN c.start_date END ASC,
                             c.start_date DESC
                    LIMIT ?`, [like, like, like, today, today, TR_SEARCH_LIMIT + 1]);

                el.style.display = '';
                if (!rows.length) {
                    el.innerHTML = '<div class="tr-search-empty">No tournaments in your database match that.</div>';
                    return;
                }
                const truncated = rows.length > TR_SEARCH_LIMIT;
                if (truncated) rows.length = TR_SEARCH_LIMIT;
                const added = new Set(trEvents.map(e => e.eventId));
                el.innerHTML = rows.map(r => {
                    const id = String(r.ph_event_id);
                    const isAdded = added.has(id);
                    const past = r.start_date < today ? ' tr-si-past' : '';
                    const count = isAdded ? 'added'
                        : r.attended_player_count != null ? `${r.attended_player_count} players` : '';
                    return `<button type="button" class="tr-search-item${isAdded ? ' tr-added' : ''}${past}" data-event-id="${esc(id)}" title="${esc(r.name)}">
                        <span class="tr-si-date">${esc(r.start_date)}</span>
                        <span class="tr-si-venue">${esc(r.venue_name) || '—'}</span>
                        <span class="tr-si-name">${esc(r.name)}</span>
                        <span class="tr-si-count">${esc(count)}</span>
                    </button>`;
                }).join('') + (truncated
                    ? `<div class="tr-search-empty">Showing the first ${TR_SEARCH_LIMIT} — narrow the search to see the rest.</div>`
                    : '');
            }

            function addTournamentFromUrl() {
                const urlInput = document.getElementById('tr-url');
                const raw = urlInput.value.trim();
                const match = raw.match(/\/events\/(\d+)/) ?? raw.match(/^(\d+)$/);
                if (!match) {
                    trStatus('Could not find an event ID in that URL.', true);
                    return;
                }
                trStatus('');
                urlInput.value = '';
                withLoading(() => addTournament(match[1]));
            }

            // ── Events ──
            document.getElementById('tr-search').addEventListener('input', renderTrSearchResults);
            document.getElementById('tr-search').addEventListener('keydown', e => {
                if (e.key === 'Escape') {
                    e.target.value = '';
                    renderTrSearchResults();
                }
            });
            // Results stay open after adding, so several events can be picked from one search.
            document.getElementById('tr-search-results').addEventListener('click', e => {
                const item = e.target.closest('.tr-search-item');
                if (!item || item.classList.contains('tr-added')) return;
                withLoading(() => {
                    addTournament(item.dataset.eventId);
                    renderTrSearchResults();
                });
            });

            document.getElementById('tr-btn').addEventListener('click', addTournamentFromUrl);
            document.getElementById('tr-url').addEventListener('keydown', e => {
                if (e.key === 'Enter') addTournamentFromUrl();
            });

            // One delegated listener: the table's innerHTML is replaced on every render.
            document.getElementById('tr-strength-summary').addEventListener('click', e => {
                const remove = e.target.closest('.tr-remove');
                if (remove) {
                    removeTournament(remove.dataset.eventId);
                    return;
                }
                const retry = e.target.closest('.tr-retry');
                if (retry) {
                    const entry = trEvents.find(x => x.eventId === retry.dataset.eventId);
                    if (entry) loadTournamentEntry(entry);
                    return;
                }
                if (e.target.closest('#tr-strength-copy-btn')) {
                    trCopyToClipboard(trComparisonText(), document.getElementById('tr-strength-copy-status'));
                    return;
                }
                const col = e.target.closest('.tr-col');
                if (col && col.dataset.eventId !== trSelectedId) {
                    trSelectedId = col.dataset.eventId;
                    renderTournamentReport();
                }
            });

            // Delegated for the same reason.
            const trPredictionsEl = document.getElementById('tr-predictions');
            trPredictionsEl.addEventListener('click', e => {
                const item = e.target.closest('.tr-search-item');
                const fieldBtn = e.target.closest('.tr-field-btn');
                if (item) {
                    trWhatIfAdd({ uuid: item.dataset.uuid, name: item.dataset.newName });
                } else if (fieldBtn) {
                    trWhatIfToggle(fieldBtn.dataset.key);
                } else if (e.target.closest('#tr-whatif-reset')) {
                    const entry = trEvents.find(x => x.eventId === trSelectedId);
                    entry.whatIf.removed.clear();
                    entry.whatIf.added = [];
                    renderPredictions();
                }
            });
            trPredictionsEl.addEventListener('input', e => {
                if (e.target.id === 'tr-whatif-search') renderWhatIfResults();
            });
            trPredictionsEl.addEventListener('keydown', e => {
                if (e.target.id !== 'tr-whatif-search') return;
                if (e.key === 'Enter') {
                    trPredictionsEl.querySelector('.tr-search-item:not(:disabled)')?.click();
                } else if (e.key === 'Escape') {
                    e.target.value = '';
                    renderWhatIfResults();
                }
            });

            document.getElementById('tr-copy-btn').addEventListener('click', () => {
                const cards = document.querySelectorAll('#tr-results .player-card');
                const lines = [];
                for (const card of cards) {
                    const uuid = card.dataset.uuid;
                    const nameEl = card.querySelector('.player-name');
                    const rawName = nameEl ? nameEl.childNodes[0].textContent.trim() : 'Unknown';
                    const ratingSpan = nameEl ? nameEl.querySelector('span') : null;
                    const ratingStr = ratingSpan ? ratingSpan.textContent.trim() : '';
                    lines.push(playerInfoText(uuid, rawName, ratingStr));
                }
                trCopyToClipboard(lines.join('\n'), document.getElementById('tr-copy-status'));
            });

            // Build a CLI-style plain-text representation of a player's history
            function playerInfoText(playerUuid, name, ratingStr) {
                // The caller trims ratingStr, so the separator arrives as "· " with no leading space.
                const header = ratingStr ? `${name} [${ratingStr.replace(/^\s*·\s*/, '')}]` : name;
                const lines = [header];

                if (!playerUuid || playerUuid === 'null') {
                    lines.push('  (not found in database)');
                    lines.push('');
                    return lines.join('\n');
                }

                const competitions = query(`
                    SELECT c.uuid, c.name, c.start_date, c.attended_player_count, v.name AS venue_name, cr.position
                    FROM competition_results cr
                    JOIN competitions c ON c.uuid = cr.competition_uuid
                    LEFT JOIN venues v ON c.venue_uuid = v.ph_uuid
                    WHERE cr.player_uuid = ? AND ${SET_CHAMP_ONLY}
                    ORDER BY c.start_date ASC`, [playerUuid]);

                if (!competitions.length) {
                    lines.push('  (no set championship results recorded)');
                    lines.push('');
                    return lines.join('\n');
                }

                for (const comp of competitions) {
                    const matches = query(`
                        SELECT m.player_a_uuid, m.player_b_uuid, m.player_a_score, m.player_b_score,
                               m.winning_player_uuid, r.name AS round_name,
                               pa.name AS player_a_name, pb.name AS player_b_name
                        FROM matches m
                        JOIN rounds r ON r.uuid = m.round_uuid
                        JOIN players pa ON pa.uuid = m.player_a_uuid
                        JOIN players pb ON pb.uuid = m.player_b_uuid
                        WHERE m.competition_uuid = ? AND (m.player_a_uuid = ? OR m.player_b_uuid = ?)`,
                        [comp.uuid, playerUuid, playerUuid]);

                    matches.sort((a, b) => compareRounds(a.round_name, b.round_name));

                    const playerCount = comp.attended_player_count ? ` (${comp.attended_player_count} players)` : '';
                    lines.push(`  ${comp.venue_name ?? 'Unknown Venue'}: ${comp.start_date}${playerCount}`);

                    for (const m of matches) {
                        const isA = m.player_a_uuid === playerUuid;
                        const paName = m.player_a_name;
                        const pbName = m.player_b_name;
                        const paScore = m.player_a_score;
                        const pbScore = m.player_b_score;
                        let matchLine;
                        if (m.winning_player_uuid === null) {
                            matchLine = `${paName} TIE ${pbName}`;
                        } else {
                            matchLine = `${paName} ${paScore} - ${pbScore} ${pbName}`;
                        }
                        lines.push(`    ${m.round_name}: ${matchLine}`);
                    }

                    if (comp.position != null) {
                        lines.push(`    Final position: ${comp.position}`);
                    }
                    lines.push('');
                }

                lines.push('');
                return lines.join('\n');
            }

            function trTogglePlayer(header) {
                const card = header.closest('.player-card');
                if (!card.dataset.uuid || card.dataset.uuid === 'null' || card.dataset.uuid === '') return;
                const isOpen = card.classList.toggle('open');
                if (isOpen) {
                    const bodyEl = card.querySelector('.player-card-body');
                    renderPlayerDetailInto(card.dataset.uuid, bodyEl);
                }
            }

            function renderPlayerDetailInto(playerUuid, bodyEl) {
                bodyEl = bodyEl ?? document.getElementById(`pbody-${playerUuid}`);

                const competitions = query(`
                SELECT c.uuid, c.ph_event_id, c.name, c.start_date, c.attended_player_count, v.name AS venue_name, cr.position
                FROM competition_results cr
                JOIN competitions c ON c.uuid = cr.competition_uuid
                LEFT JOIN venues v ON c.venue_uuid = v.ph_uuid
                WHERE cr.player_uuid = ? AND ${SET_CHAMP_ONLY}
                ORDER BY c.start_date ASC`, [playerUuid]);

                if (!competitions.length) {
                    bodyEl.innerHTML = '<div class="empty">No set championship history</div>';
                    return;
                }

                // ── Delo history chart ──
                const historyTableExists = query(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='player_rating_history'"
                ).length > 0;

                let chartHtml = '';
                if (historyTableExists) {
                    const hist = query(`
                        SELECT h.date, h.delo, h.match_count, c.name AS comp_name, v.name AS venue_name
                        FROM player_rating_history h
                        JOIN competitions c ON c.uuid = h.competition_uuid
                        LEFT JOIN venues v ON c.venue_uuid = v.ph_uuid
                        WHERE h.player_uuid = ? AND ${SET_CHAMP_ONLY}
                        ORDER BY h.date ASC`, [playerUuid]);

                    if (hist.length >= 2) {
                        const svgW = 520, svgH = 160;
                        const mL = 52, mR = 16, mT = 12, mB = 28;
                        const plotW = svgW - mL - mR;
                        const plotH = svgH - mT - mB;

                        const ratings = hist.map(h => h.delo);
                        const minR = Math.min(1000, ...ratings);
                        const maxR = Math.max(1000, ...ratings);
                        const pad = (maxR - minR) * 0.1 || 20;
                        const yMin = minR - pad, yMax = maxR + pad;

                        const xPos = i => mL + (i / (hist.length - 1)) * plotW;
                        const yPos = r => mT + plotH * (1 - (r - yMin) / (yMax - yMin));

                        // Baseline at 1000
                        const baseY = yPos(1000).toFixed(1);
                        const baseline = `<line x1="${mL}" y1="${baseY}" x2="${mL + plotW}" y2="${baseY}" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="4,3"/>`;
                        const baseLabel = `<text x="${mL - 4}" y="${+baseY + 4}" text-anchor="end" font-size="10" fill="#94a3b8">1000</text>`;

                        // Y axis labels (min and max)
                        const yAxisLabels = [minR, maxR].map(v => {
                            const y = yPos(v).toFixed(1);
                            return `<text x="${mL - 4}" y="${+y + 4}" text-anchor="end" font-size="10" fill="#94a3b8">${Math.round(v)}</text>`;
                        }).join('');

                        // Polyline
                        const points = hist.map((h, i) => `${xPos(i).toFixed(1)},${yPos(h.delo).toFixed(1)}`).join(' ');
                        const line = `<polyline points="${points}" fill="none" stroke="#3b82f6" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;

                        // Dots with tooltips
                        const dots = hist.map((h, i) => {
                            const cx = xPos(i).toFixed(1);
                            const cy = yPos(h.delo).toFixed(1);
                            const venue = h.venue_name ?? h.comp_name;
                            const tip = `${venue} (${h.date})\nDelo: ${Number(h.delo).toFixed(2)} · ${h.match_count} matches`;
                            return `<circle cx="${cx}" cy="${cy}" r="3.5" fill="#3b82f6" stroke="#fff" stroke-width="1.5"><title>${tip}</title></circle>`;
                        }).join('');

                        // X axis: first and last date labels
                        const xAxisLabels = [
                            `<text x="${mL}" y="${svgH - 6}" text-anchor="middle" font-size="10" fill="#94a3b8">${hist[0].date}</text>`,
                            `<text x="${mL + plotW}" y="${svgH - 6}" text-anchor="middle" font-size="10" fill="#94a3b8">${hist[hist.length - 1].date}</text>`,
                        ].join('');

                        const svg = `<svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;max-width:${svgW}px;display:block;margin-bottom:1rem">${baseline}${baseLabel}${yAxisLabels}${line}${dots}${xAxisLabels}</svg>`;
                        chartHtml = svg;
                    }
                }

                const sections = competitions.map(comp => {
                    const matches = query(`
                    SELECT m.player_a_uuid, m.player_b_uuid, m.player_a_score, m.player_b_score,
                           m.winning_player_uuid, r.name AS round_name, pa.name AS player_a_name, pb.name AS player_b_name
                    FROM matches m
                    JOIN rounds r ON r.uuid = m.round_uuid
                    JOIN players pa ON pa.uuid = m.player_a_uuid
                    JOIN players pb ON pb.uuid = m.player_b_uuid
                    WHERE m.competition_uuid = ? AND (m.player_a_uuid = ? OR m.player_b_uuid = ?)`,
                        [comp.uuid, playerUuid, playerUuid]);

                    matches.sort((a, b) => compareRounds(a.round_name, b.round_name));

                    const posText = comp.position != null ? ` · Finished: ${comp.position}` : '';
                    const countText = comp.attended_player_count != null ? ` · ${comp.attended_player_count} players` : '';
                    const meta = [comp.start_date, comp.venue_name].filter(Boolean).join(' · ') + countText + posText;

                    return `<div class="comp-section">
                    <div class="comp-section-title">${comp.ph_event_id ? `<a href="#" data-event-id="${comp.ph_event_id}" class="tr-link">${esc(comp.name)}</a>` : esc(comp.name)}</div>
                    <div class="comp-section-meta">${esc(meta)}</div>
                    ${renderMatchTable(matches, playerUuid)}
                </div>`;
                });

                bodyEl.innerHTML = chartHtml + sections.join('');
                wireCardLinks(bodyEl);
            }

            // ═══════════════════════════════════════════════════════════
            //  Head to Head tab
            // ═══════════════════════════════════════════════════════════
            const h2hState = [null, null]; // [{uuid, name}] per slot

            function h2hSetupInput(inputId, sugId, slot) {
                const input = document.getElementById(inputId);
                const sug = document.getElementById(sugId);

                input.addEventListener('input', function () {
                    if (h2hState[slot]) {
                        h2hState[slot] = null;
                        renderH2H();
                    }
                    const val = this.value.trim();
                    if (val.length < 2 || !db) { sug.style.display = 'none'; sug.innerHTML = ''; return; }
                    const rows = query(
                        `SELECT uuid, name FROM players WHERE LOWER(name) LIKE ? ORDER BY name LIMIT 6`,
                        [`%${val.toLowerCase()}%`]
                    );
                    if (!rows.length) { sug.style.display = 'none'; sug.innerHTML = ''; return; }
                    sug.style.display = '';
                    sug.innerHTML = rows.map(r =>
                        `<div data-uuid="${esc(r.uuid)}" data-name="${esc(r.name)}"
                             style="padding:0.35rem 0.65rem;cursor:pointer;font-size:0.875rem;border-bottom:1px solid #f1f5f9"
                             onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background=''">${esc(r.name)}</div>`
                    ).join('');
                });

                sug.addEventListener('mousedown', e => {
                    const div = e.target.closest('[data-uuid]');
                    if (!div) return;
                    e.preventDefault();
                    input.value = div.dataset.name;
                    sug.style.display = 'none';
                    h2hState[slot] = { uuid: div.dataset.uuid, name: div.dataset.name };
                    renderH2H();
                });

                document.addEventListener('mousedown', e => {
                    if (!input.contains(e.target) && !sug.contains(e.target)) sug.style.display = 'none';
                });
            }

            // Players are specific to a database, so a newly loaded one starts empty
            function resetH2H() {
                h2hState[0] = h2hState[1] = null;
                document.getElementById('h2h-p1').value = '';
                document.getElementById('h2h-p2').value = '';
                document.getElementById('h2h-p1-sug').style.display = 'none';
                document.getElementById('h2h-p2-sug').style.display = 'none';
                renderH2H();
                renderDeloGapChart();
            }

            // ── Delo gap: how often the higher-rated player wins ──
            // The pipeline fills both tables (update-ratings). Databases from before they
            // existed still load, and simply have no chart or estimate.
            function deloGapData() {
                const tables = query(`SELECT name FROM sqlite_master WHERE name IN ('delo_gap_results', 'delo_gap_curve')`);
                if (tables.length < 2) return { groups: [], scale: null };
                return {
                    groups: query(`SELECT gap_from, matches, higher_rated_wins FROM delo_gap_results ORDER BY gap_from`),
                    // No row when the country has too few matches for a reliable curve
                    scale: query(`SELECT scale FROM delo_gap_curve`)[0]?.scale ?? null,
                };
            }

            const deloGapChance = (gap, scale) => 1 / (1 + 10 ** (-gap / scale));

            function h2hEstimateHTML(p1, p2) {
                const { scale } = deloGapData();
                const rating = p => query(`SELECT delo, match_count FROM player_ratings WHERE player_uuid = ?`, [p.uuid])[0];
                const r1 = rating(p1), r2 = rating(p2);
                if (scale === null || !r1 || !r2) return '';

                const p1Chance = deloGapChance(r1.delo - r2.delo, scale);
                const p1Ahead = p1Chance >= 0.5;
                const percent = Math.round(100 * Math.max(p1Chance, 1 - p1Chance));
                const favourite = `<span class="${p1Ahead ? 'h2h-p1' : 'h2h-p2'}" style="font-weight:600">${esc((p1Ahead ? p1 : p2).name)}</span>`;
                const verdict = percent === 50 ? 'their next match looks even' : `${favourite} has about a ${percent}% chance in their next match`;

                // The curve only comes from players with 20 or more decisive matches
                const newer = [[p1, r1], [p2, r2]].filter(([, r]) => r.match_count < 20).map(([p]) => esc(p.name));
                const caution = newer.length
                    ? `<div class="h2h-meta">Less reliable, as ${newer.join(' and ')} ${newer.length > 1 ? 'have' : 'has'} played under 20 matches.</div>`
                    : '';
                return `<div class="h2h-estimate">On Delo (${Math.round(r1.delo)} v ${Math.round(r2.delo)}), ${verdict}.</div>${caution}`;
            }

            function renderDeloGapChart() {
                const GROUP = 50, MIN_MATCHES = 30;
                const el = document.getElementById('h2h-gap-chart');
                const { groups, scale } = deloGapData();
                const total = groups.reduce((sum, g) => sum + g.matches, 0);

                // Stored in tens, shown in fifties: smaller groups are too noisy to read
                const byGroup = new Map();
                for (const g of groups) {
                    const from = Math.floor(g.gap_from / GROUP) * GROUP;
                    const t = byGroup.get(from) ?? { from, matches: 0, wins: 0, gapSum: 0 };
                    t.matches += g.matches;
                    t.wins += g.higher_rated_wins;
                    t.gapSum += (g.gap_from + 5) * g.matches;
                    byGroup.set(from, t);
                }
                const points = [...byGroup.values()].filter(t => t.matches >= MIN_MATCHES).map(t => {
                    const rate = t.wins / t.matches;
                    return { ...t, rate, gap: t.gapSum / t.matches, margin: 1.96 * Math.sqrt(rate * (1 - rate) / t.matches) };
                });
                if (!points.length) { el.innerHTML = ''; return; }

                const svgW = 720, svgH = 300, mL = 45, mR = 15, mT = 15, mB = 40;
                const plotW = svgW - mL - mR, plotH = svgH - mT - mB;
                const maxGap = Math.max(...points.map(p => p.from)) + GROUP;
                const minRate = Math.min(0.5, Math.floor(10 * Math.min(...points.map(p => p.rate - p.margin))) / 10);
                const xPos = gap => (mL + plotW * gap / maxGap).toFixed(1);
                const yPos = rate => (mT + plotH * (1 - (rate - minRate) / (1 - minRate))).toFixed(1);

                let inner = '';
                for (let pc = Math.round(minRate * 100); pc <= 100; pc += 10) {
                    const y = yPos(pc / 100);
                    inner += `<line x1="${mL}" y1="${y}" x2="${mL + plotW}" y2="${y}" stroke="#f1f5f9"/>`;
                    inner += `<text x="${mL - 6}" y="${+y + 4}" text-anchor="end" font-size="10" fill="#64748b">${pc}%</text>`;
                }
                for (let gap = 0; gap <= maxGap; gap += GROUP) {
                    inner += `<text x="${xPos(gap)}" y="${svgH - 24}" text-anchor="middle" font-size="10" fill="#64748b">${gap}</text>`;
                }
                inner += `<text x="${mL + plotW / 2}" y="${svgH - 6}" text-anchor="middle" font-size="11" fill="#64748b">Delo gap between the players</text>`;
                if (scale !== null) {
                    const line = Array.from({ length: 101 }, (_, i) => maxGap * i / 100)
                        .map(gap => `${xPos(gap)},${yPos(deloGapChance(gap, scale))}`).join(' ');
                    inner += `<polyline points="${line}" fill="none" stroke="#3b82f6" stroke-width="2"/>`;
                }
                for (const p of points) {
                    const x = xPos(p.gap);
                    inner += `<line x1="${x}" y1="${yPos(Math.min(1, p.rate + p.margin))}" x2="${x}" y2="${yPos(p.rate - p.margin)}" stroke="#94a3b8"/>`;
                    inner += `<circle cx="${x}" cy="${yPos(p.rate)}" r="4" fill="#1e293b"><title>Gap ${p.from}–${p.from + GROUP - 1}: higher-rated player won ${p.wins.toLocaleString()} of ${p.matches.toLocaleString()} (${(100 * p.rate).toFixed(1)}%)</title></circle>`;
                }

                el.innerHTML = `<div class="gap-chart">
                    <h3>How often the higher-rated player wins</h3>
                    <p class="controls-note" style="margin-bottom:0.75rem">
                        From ${total.toLocaleString()} matches where both players had already played 20 or more, using ratings from before the event. Draws are left out.
                        Dots are actual results in groups of ${GROUP} points, with their margin of error.
                        ${scale !== null ? 'The line is the curve that fits them best.' : 'There are too few matches so far to fit a reliable curve.'}
                    </p>
                    <svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;display:block" role="img" aria-label="Win rate of the higher-rated player by Delo gap">${inner}</svg>
                </div>`;
            }

            function renderH2H() {
                const summaryEl = document.getElementById('h2h-summary');
                const resultsEl = document.getElementById('h2h-results');

                if (!h2hState[0] || !h2hState[1]) {
                    summaryEl.innerHTML = '';
                    resultsEl.innerHTML = '';
                    return;
                }

                const [p1, p2] = h2hState;

                const matches = query(`
                    SELECT m.player_a_uuid, m.player_b_uuid,
                           m.player_a_score, m.player_b_score, m.winning_player_uuid,
                           r.name AS round_name,
                           c.name AS comp_name, c.start_date, c.ph_event_id,
                           v.name AS venue_name
                    FROM matches m
                    JOIN rounds r ON r.uuid = m.round_uuid
                    JOIN competitions c ON c.uuid = m.competition_uuid
                    LEFT JOIN venues v ON v.ph_uuid = c.venue_uuid
                    WHERE ${SET_CHAMP_ONLY}
                      AND ((m.player_a_uuid = ? AND m.player_b_uuid = ?)
                        OR (m.player_a_uuid = ? AND m.player_b_uuid = ?))
                    ORDER BY c.start_date ASC, c.uuid ASC
                `, [p1.uuid, p2.uuid, p2.uuid, p1.uuid]);

                if (!matches.length) {
                    summaryEl.innerHTML = `<p style="color:#64748b;font-size:0.9rem">No matches found between ${esc(p1.name)} and ${esc(p2.name)}.</p>${h2hEstimateHTML(p1, p2)}`;
                    resultsEl.innerHTML = '';
                    return;
                }

                const p1Wins = matches.filter(m => m.winning_player_uuid === p1.uuid).length;
                const p2Wins = matches.filter(m => m.winning_player_uuid === p2.uuid).length;
                const draws  = matches.filter(m => m.winning_player_uuid === null).length;
                const total  = matches.length;

                summaryEl.innerHTML = `
                    <div class="h2h-summary-box">
                        <div class="h2h-scoreline">
                            <span class="h2h-pname h2h-p1">${esc(p1.name)}</span>
                            <span class="h2h-tally"><span class="h2h-p1">${p1Wins}</span> – ${draws} – <span class="h2h-p2">${p2Wins}</span></span>
                            <span class="h2h-pname h2h-p2">${esc(p2.name)}</span>
                        </div>
                        <div class="h2h-meta">${total} match${total !== 1 ? 'es' : ''} · ${p1Wins} win${p1Wins !== 1 ? 's' : ''} for ${esc(p1.name)} · ${p2Wins} win${p2Wins !== 1 ? 's' : ''} for ${esc(p2.name)}${draws ? ` · ${draws} draw${draws !== 1 ? 's' : ''}` : ''}</div>
                        ${h2hEstimateHTML(p1, p2)}
                    </div>`;

                // Group by competition
                const compMap = new Map();
                for (const m of matches) {
                    const key = m.start_date + '|' + (m.ph_event_id ?? m.comp_name);
                    if (!compMap.has(key)) compMap.set(key, { ...m, items: [] });
                    compMap.get(key).items.push(m);
                }

                resultsEl.innerHTML = [...compMap.values()].map(comp => {
                    comp.items.sort((a, b) => compareRounds(a.round_name, b.round_name));

                    const rows = comp.items.map(m => {
                        const isP1A   = m.player_a_uuid === p1.uuid;
                        const p1Score = isP1A ? m.player_a_score : m.player_b_score;
                        const p2Score = isP1A ? m.player_b_score : m.player_a_score;
                        const scoreStr = (p1Score != null && p2Score != null) ? `${p1Score}–${p2Score}` : '';

                        let chip;
                        if (m.winning_player_uuid === null) {
                            chip = `<span class="badge draw">Draw</span>`;
                        } else if (m.winning_player_uuid === p1.uuid) {
                            chip = `<span class="badge h2h-win-p1">${esc(p1.name)} wins</span>`;
                        } else {
                            chip = `<span class="badge h2h-win-p2">${esc(p2.name)} wins</span>`;
                        }

                        return `<div class="h2h-match-row">
                            <span class="h2h-round-name">${esc(m.round_name)}</span>
                            <span class="h2h-score">${scoreStr}</span>
                            ${chip}
                        </div>`;
                    }).join('');

                    const eventUrl = comp.ph_event_id
                        ? `https://tcg.ravensburgerplay.com/events/${esc(comp.ph_event_id)}`
                        : null;
                    const venueLine = (comp.venue_name ? `${esc(comp.venue_name)}: ` : '') + esc(comp.start_date);

                    return `<div class="h2h-comp">
                        <div class="h2h-comp-title">${venueLine}</div>
                        ${eventUrl ? `<div class="h2h-comp-link"><a href="${eventUrl}" target="_blank" rel="noopener">${eventUrl}</a></div>` : ''}
                        <div class="h2h-matches">${rows}</div>
                    </div>`;
                }).join('');
            }

            h2hSetupInput('h2h-p1', 'h2h-p1-sug', 0);
            h2hSetupInput('h2h-p2', 'h2h-p2-sug', 1);

            // ═══════════════════════════════════════════════════════════
            //  Round sort helpers
            // ═══════════════════════════════════════════════════════════
            function roundSortKey(name) {
                const swiss = name.match(/^Round (\d+)$/);
                if (swiss) return [0, parseInt(swiss[1], 10)];

                const elim = name.match(/^Top (\d+)$/);
                // Negate so Top 8 (key -8) sorts before Top 4 (key -4) ascending
                if (elim) return [1, -parseInt(elim[1], 10)];

                return [2, 0];
            }

            function compareRounds(a, b) {
                const [at, an] = roundSortKey(a);
                const [bt, bn] = roundSortKey(b);
                return at !== bt ? at - bt : an - bn;
            }

            // ═══════════════════════════════════════════════════════════
            //  Utilities
            // ═══════════════════════════════════════════════════════════
            function esc(str) {
                if (str == null) return '';
                return String(str)
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;');
            }

            function ordinal(n) {
                if (typeof n === 'string' && isNaN(Number(n))) return n;
                const s = ['th', 'st', 'nd', 'rd'];
                const v = n % 100;
                return n + (s[(v - 20) % 10] || s[v] || s[0]);
            }
