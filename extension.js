import St from 'gi://St';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import Meta from 'gi://Meta';
import Soup from 'gi://Soup?version=3.0';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const GPU = '/sys/class/drm/card2/device';
const WEATHER_CITY = 'Valdivia, Chile';
const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function read(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? new TextDecoder().decode(bytes).trim() : null;
    } catch (_error) {
        return null;
    }
}

function label(text, style) {
    const actor = new St.Label({text, style, x_align: Clutter.ActorAlign.START, x_expand: true});
    actor.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    actor.clutter_text.single_line_mode = true;
    return actor;
}

class MetricCard {
    constructor(id, title, color, iconName, fullWidth = false, largeValue = false) {
        this.id = id;
        this.icon = new St.Icon({icon_name: iconName, icon_size: 15, style: `color: ${color};`});
        this.fullWidth = fullWidth;
        this.largeValue = largeValue;
        this.actor = new St.BoxLayout({
            vertical: true,
            x_expand: fullWidth,
            reactive: false,
            style: `${fullWidth ? '' : 'width: 100px;'} min-height: ${fullWidth ? 66 : 82}px; padding: 8px; spacing: 3px; background-color: rgba(255,255,255,0.065); border: 1px solid rgba(255,255,255,0.08); border-radius: 13px;`
        });

        const heading = new St.BoxLayout({x_expand: true, style: 'spacing: 7px;'});
        heading.add_child(this.icon);
        heading.add_child(label(title.toUpperCase(), 'font-size: 9px; font-weight: 700; letter-spacing: 1px; color: rgba(236,242,250,0.68);'));
        this.actor.add_child(heading);

        this.value = label('—', `font-size: ${largeValue ? 34 : 24}px; font-weight: 700; color: #f5f7fb;${largeValue ? ' text-align: center;' : ''}`);
        if (largeValue)
            this.value.clutter_text.line_alignment = Pango.Alignment.CENTER;
        this.actor.add_child(this.value);
        this.detail = label('', `font-size: 10px; color: rgba(236,242,250,0.70);${largeValue ? ' text-align: center;' : ''}`);
        if (largeValue)
            this.detail.clutter_text.line_alignment = Pango.Alignment.CENTER;
        this.actor.add_child(this.detail);

        this.track = new St.Widget({
            x_expand: fullWidth,
            style: `${fullWidth ? '' : 'width: 86px;'} height: 3px; border-radius: 2px; background-color: rgba(255,255,255,0.12); margin-top: 3px;`
        });
        this.fill = new St.Widget({
            style: `width: 3px; height: 3px; border-radius: 2px; background-color: ${color};`
        });
        this.track.add_child(this.fill);
        this.actor.add_child(this.track);
    }

    update(value, detail, ratio = 0) {
        this.value.set_text(value);
        this.detail.set_text(detail);
        const maxWidth = this.fullWidth ? Math.max(86, this.track.get_width() - 3) : 86;
        const width = Math.max(3, Math.min(maxWidth, Math.round(maxWidth * ratio)));
        this.fill.set_width(width);
    }

    setIcon(iconName) {
        this.icon.set_icon_name(iconName);
    }
}

export default class DesktopStatsExtension extends Extension {
    enable() {
        this._lastCpu = null;
        this._lastNet = null;
        this._iface = this._defaultInterface();
        this._session = new Soup.Session();
        this._savedState = this._loadState();
        this._locked = Boolean(this._savedState.locked);

        this._root = new St.BoxLayout({
            vertical: true,
            reactive: false,
            style: 'width: 250px; padding: 12px; spacing: 8px; color: #f5f7fb; background-color: rgba(17,22,33,0.91); border: 1px solid rgba(255,255,255,0.13); border-radius: 18px;'
        });

        const header = new St.BoxLayout({x_expand: true, style: 'spacing: 6px; padding-bottom: 2px;'});
        header.add_child(new St.Widget({
            style: 'width: 8px; height: 8px; border-radius: 5px; background-color: #64d8a2;'
        }));
        header.add_child(label('Estado de Sistema', 'font-size: 12px; font-weight: 700; color: #f5f7fb;'));
        header.add_child(new St.Widget({x_expand: true}));
        this._root.add_child(header);
        this._header = header;

        this._interactionLayer = new St.Widget({
            reactive: false,
            layout_manager: new Clutter.FixedLayout(),
            style: 'background-color: rgba(0,0,0,0);'
        });
        this._headerDragTarget = new St.Widget({
            reactive: true,
            style: 'background-color: rgba(0,0,0,0);'
        });
        this._headerDragTarget.connect('button-press-event', (_actor, event) => this._beginRootDrag(event));
        this._interactionLayer.add_child(this._headerDragTarget);

        this._lockButton = new St.Button({
            reactive: true,
            can_focus: true,
            width: 70,
            height: 30,
            style: 'min-width: 66px; min-height: 28px; padding: 2px 7px; border-radius: 8px; background-color: rgba(255,255,255,0.10); color: #f5f7fb; font-size: 10px; font-weight: 600;'
        });
        this._lockButton.connect('clicked', () => {
            this._locked = !this._locked;
            this._updateLockButton();
            this._saveState();
        });
        this._interactionLayer.add_child(this._lockButton);

        this._gridLayout = new Clutter.GridLayout();
        this._gridLayout.set_column_spacing(8);
        this._gridLayout.set_row_spacing(8);
        this._gridLayout.set_column_homogeneous(true);
        this._grid = new St.Widget({layout_manager: this._gridLayout, x_expand: true});
        this._cards = {
            cpu: new MetricCard('cpu', 'Procesador', '#73a7ff', 'computer-chip-symbolic'),
            ram: new MetricCard('ram', 'Memoria', '#bd91ff', 'view-grid-symbolic'),
            network: new MetricCard('network', 'Red', '#54d7ca', 'network-wireless-symbolic'),
            gpu: new MetricCard('gpu', 'GPU AMD', '#ff9e69', 'video-display-symbolic'),
            time: new MetricCard('time', 'Hora local', '#ffd166', 'preferences-system-time-symbolic', true, true),
            weather: new MetricCard('weather', 'Clima de Valdivia', '#6ecbff', 'weather-few-clouds-symbolic', true)
        };
        this._cpu = this._cards.cpu;
        this._ram = this._cards.ram;
        this._net = this._cards.network;
        this._gpu = this._cards.gpu;
        this._time = this._cards.time;
        this._weather = this._cards.weather;
        this._cardTargets = {};
        const defaults = ['cpu', 'ram', 'network', 'gpu', 'time', 'weather'];
        const savedOrder = Array.isArray(this._savedState.order) ? this._savedState.order : [];
        this._cardOrder = [...new Set([...savedOrder.filter(id => this._cards[id]), ...defaults.filter(id => !savedOrder.includes(id))])];
        for (const card of Object.values(this._cards)) {
            const target = new St.Widget({reactive: true, style: 'background-color: rgba(0,0,0,0);'});
            target.connect('button-press-event', (_actor, event) => this._beginCardDrag(card, event));
            this._cardTargets[card.id] = target;
            this._interactionLayer.add_child(target);
        }
        this._renderCardOrder();
        this._root.add_child(this._grid);

        const monitor = Main.layoutManager.primaryMonitor;
        const defaultX = monitor.x + monitor.width - 286;
        const defaultY = monitor.y + 96;
        const x = Number.isFinite(this._savedState.x) ? this._savedState.x : defaultX;
        const y = Number.isFinite(this._savedState.y) ? this._savedState.y : defaultY;
        this._root.set_position(x, y);
        const desktopLayer = Main.layoutManager._backgroundGroup ?? Main.layoutManager.uiGroup;
        desktopLayer.add_child(this._root);
        Main.layoutManager.addChrome(this._interactionLayer, {affectsStruts: false, trackFullscreen: true});
        this._syncInteractionGeometry();
        this._updateInteractionVisibility();
        this._interactionTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
            this._syncInteractionGeometry();
            this._updateInteractionVisibility();
            return GLib.SOURCE_CONTINUE;
        });
        this._updateLockButton();

        this._refresh();
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
        this._fetchWeather();
        this._weatherTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 900, () => {
            this._fetchWeather();
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        this._endDrag();
        if (this._timer) {
            GLib.Source.remove(this._timer);
            this._timer = 0;
        }
        if (this._weatherTimer) {
            GLib.Source.remove(this._weatherTimer);
            this._weatherTimer = 0;
        }
        if (this._interactionTimer) {
            GLib.Source.remove(this._interactionTimer);
            this._interactionTimer = 0;
        }
        this._session?.abort();
        this._session = null;
        if (this._interactionLayer)
            Main.layoutManager.removeChrome(this._interactionLayer);
        this._interactionLayer?.destroy();
        this._interactionLayer = null;
        this._root?.destroy();
        this._root = null;
        this._weather = null;
    }

    _statePath() {
        return GLib.build_filenamev([GLib.get_user_config_dir(), 'desktop-stats.json']);
    }

    _loadState() {
        try {
            return JSON.parse(read(this._statePath()) ?? '{}');
        } catch (_error) {
            return {};
        }
    }

    _saveState() {
        if (!this._root) return;
        const [x, y] = this._root.get_position();
        GLib.file_set_contents(this._statePath(), JSON.stringify({x, y, locked: this._locked, order: this._cardOrder}));
    }

    _clampPosition() {
        const monitor = Main.layoutManager.primaryMonitor;
        const [x, y] = this._root.get_position();
        const [width, height] = this._root.get_size();
        this._root.set_position(
            Math.max(monitor.x, Math.min(monitor.x + monitor.width - width, x)),
            Math.max(monitor.y, Math.min(monitor.y + monitor.height - height, y))
        );
    }

    _syncInteractionGeometry() {
        if (!this._root || !this._interactionLayer || !this._header) return;
        const [rootX, rootY] = this._root.get_transformed_position();
        const [rootWidth, rootHeight] = this._root.get_size();
        this._interactionLayer.set_position(rootX, rootY);
        this._interactionLayer.set_size(rootWidth, rootHeight);

        const [headerX, headerY] = this._header.get_transformed_position();
        const headerWidth = this._header.get_width();
        const headerHeight = this._header.get_height();
        const buttonWidth = this._lockButton.get_width() || 70;
        this._headerDragTarget.set_position(headerX - rootX, headerY - rootY);
        this._headerDragTarget.set_size(Math.max(1, headerWidth - buttonWidth - 6), headerHeight);
        this._lockButton.set_position(headerX - rootX + headerWidth - buttonWidth, headerY - rootY);
        this._lockButton.set_size(buttonWidth, headerHeight);

        for (const [id, card] of Object.entries(this._cards)) {
            const target = this._cardTargets[id];
            const [x, y] = card.actor.get_transformed_position();
            target.set_position(x - rootX, y - rootY);
            target.set_size(card.actor.get_width(), card.actor.get_height());
        }
    }

    _updateInteractionVisibility() {
        if (!this._root || !this._interactionLayer) return;
        if (Main.overview.visible) {
            this._interactionLayer.visible = false;
            return;
        }

        const [x, y] = this._root.get_transformed_position();
        const [width, height] = this._root.get_size();
        const covered = global.get_window_actors().some(actor => {
            if (!actor.visible || !actor.meta_window) return false;
            const window = actor.meta_window;
            const type = window.get_window_type();
            if (type === Meta.WindowType.DESKTOP || type === Meta.WindowType.DOCK)
                return false;
            const rect = window.get_frame_rect();
            return rect.x < x + width && rect.x + rect.width > x &&
                rect.y < y + height && rect.y + rect.height > y;
        });
        this._interactionLayer.visible = !covered;
    }

    _updateLockButton() {
        this._lockButton.set_label(this._locked ? 'Desanclar' : 'Anclar');
    }

    _renderCardOrder() {
        for (const actor of this._grid.get_children())
            this._grid.remove_child(actor);

        let row = 0;
        let column = 0;
        for (const id of this._cardOrder) {
            const card = this._cards[id];
            const span = card.fullWidth ? 2 : 1;
            if (span === 2 && column !== 0) {
                row++;
                column = 0;
            }
            this._grid.add_child(card.actor);
            this._gridLayout.attach(card.actor, column, row, span, 1);
            if (span === 2) {
                row++;
                column = 0;
            } else if (column === 0) {
                column = 1;
            } else {
                column = 0;
                row++;
            }
        }
    }

    _beginRootDrag(event) {
        if (event.get_button() !== 1)
            return Clutter.EVENT_PROPAGATE;
        if (this._locked)
            return Clutter.EVENT_STOP;
        const [pointerX, pointerY] = global.get_pointer();
        const [rootX, rootY] = this._root.get_position();
        this._activeDrag = {kind: 'root', pointerX, pointerY, rootX, rootY};
        this._stageEventId = global.stage.connect('captured-event', (_stage, motion) => this._continueDrag(motion));
        return Clutter.EVENT_STOP;
    }

    _beginCardDrag(card, event) {
        if (event.get_button() !== 1)
            return Clutter.EVENT_PROPAGATE;
        if (this._locked)
            return Clutter.EVENT_STOP;
        const [pointerX, pointerY] = global.get_pointer();
        const targets = this._cardOrder.filter(id => id !== card.id).map(id => {
            const target = this._cards[id].actor;
            const [x, y] = target.get_transformed_position();
            return {id, x, y, width: target.get_width(), height: target.get_height()};
        });
        this._activeDrag = {kind: 'card', card, pointerX, pointerY, targets, moved: false};
        card.actor.set_opacity(190);
        this._stageEventId = global.stage.connect('captured-event', (_stage, motion) => this._continueDrag(motion));
        return Clutter.EVENT_STOP;
    }

    _continueDrag(event) {
        if (!this._activeDrag)
            return Clutter.EVENT_PROPAGATE;
        const type = event.type();
        if (type === Clutter.EventType.MOTION) {
            const [pointerX, pointerY] = global.get_pointer();
            if (this._activeDrag.kind === 'root') {
                this._root.set_position(
                    this._activeDrag.rootX + pointerX - this._activeDrag.pointerX,
                    this._activeDrag.rootY + pointerY - this._activeDrag.pointerY
                );
                this._clampPosition();
            } else {
                const card = this._activeDrag.card.actor;
                const deltaX = pointerX - this._activeDrag.pointerX;
                const deltaY = pointerY - this._activeDrag.pointerY;
                if (Math.hypot(deltaX, deltaY) >= 8)
                    this._activeDrag.moved = true;
                if (this._activeDrag.moved) {
                    card.translation_x = deltaX;
                    card.translation_y = deltaY;
                }
            }
            this._syncInteractionGeometry();
            this._updateInteractionVisibility();
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.BUTTON_RELEASE && event.get_button() === 1) {
            if (this._activeDrag.kind === 'card')
                this._finishCardDrag();
            this._endDrag();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _finishCardDrag() {
        const drag = this._activeDrag;
        if (!drag || drag.kind !== 'card') return;
        if (!drag.moved) {
            drag.card.actor.set_opacity(255);
            return;
        }
        const [pointerX, pointerY] = global.get_pointer();
        let target = drag.targets.find(item =>
            pointerX >= item.x && pointerX <= item.x + item.width &&
            pointerY >= item.y && pointerY <= item.y + item.height);
        if (!target && drag.targets.length) {
            target = drag.targets.reduce((nearest, item) => {
                const distance = Math.hypot(
                    pointerX - (item.x + item.width / 2),
                    pointerY - (item.y + item.height / 2));
                return !nearest || distance < nearest.distance ? {...item, distance} : nearest;
            }, null);
        }

        drag.card.actor.translation_x = 0;
        drag.card.actor.translation_y = 0;
        drag.card.actor.set_opacity(255);
        if (target) {
            const from = this._cardOrder.indexOf(drag.card.id);
            const to = this._cardOrder.indexOf(target.id);
            this._cardOrder.splice(from, 1);
            this._cardOrder.splice(to, 0, drag.card.id);
            this._renderCardOrder();
            this._syncInteractionGeometry();
        }
    }

    _endDrag() {
        if (this._stageEventId) {
            global.stage.disconnect(this._stageEventId);
            this._stageEventId = 0;
        }
        if (this._activeDrag) {
            if (this._activeDrag.kind === 'card') {
                this._activeDrag.card.actor.translation_x = 0;
                this._activeDrag.card.actor.translation_y = 0;
                this._activeDrag.card.actor.set_opacity(255);
            }
            this._activeDrag = null;
            this._saveState();
        }
    }

    _defaultInterface() {
        const routes = read('/proc/net/route');
        if (!routes) return 'red';
        const route = routes.split('\n').slice(1).map(line => line.trim().split(/\s+/))
            .find(fields => fields.length > 2 && fields[1] === '00000000');
        return route?.[0] ?? 'red';
    }

    _cpuUsage() {
        const line = read('/proc/stat')?.split('\n')[0];
        if (!line) return 0;
        const values = line.trim().split(/\s+/).slice(1).map(Number);
        const total = values.reduce((sum, value) => sum + value, 0);
        const idle = values[3] + (values[4] ?? 0);
        const previous = this._lastCpu;
        this._lastCpu = {total, idle};
        if (!previous) return 0;
        const deltaTotal = total - previous.total;
        return deltaTotal > 0 ? Math.round(100 * (1 - (idle - previous.idle) / deltaTotal)) : 0;
    }

    _memory() {
        const contents = read('/proc/meminfo');
        if (!contents) return {percent: 0, used: 0, total: 0};
        const values = Object.fromEntries(contents.split('\n').map(line => {
            const [key, raw] = line.split(':');
            return [key, Number(raw?.trim().split(/\s+/)[0] ?? 0)];
        }));
        const total = values.MemTotal ?? 0;
        const available = values.MemAvailable ?? 0;
        const used = total - available;
        return {percent: total ? Math.round(100 * used / total) : 0, used, total};
    }

    _network() {
        const contents = read('/proc/net/dev');
        const line = contents?.split('\n').find(item => item.trim().startsWith(`${this._iface}:`));
        if (!line) return {rx: 0, tx: 0};
        const fields = line.split(':')[1].trim().split(/\s+/).map(Number);
        const now = GLib.get_monotonic_time() / 1_000_000;
        const current = {rx: fields[0], tx: fields[8], time: now};
        const previous = this._lastNet;
        this._lastNet = current;
        if (!previous || now <= previous.time) return {rx: 0, tx: 0};
        const seconds = now - previous.time;
        return {
            rx: Math.max(0, (current.rx - previous.rx) / seconds),
            tx: Math.max(0, (current.tx - previous.tx) / seconds)
        };
    }

    _readGpu() {
        const busy = Number(read(`${GPU}/gpu_busy_percent`) ?? 0);
        const used = Number(read(`${GPU}/mem_info_vram_used`) ?? 0);
        const total = Number(read(`${GPU}/mem_info_vram_total`) ?? 0);
        let temp = null;
        for (let i = 0; i < 20; i++) {
            const value = read(`${GPU}/hwmon/hwmon${i}/temp1_input`);
            if (value !== null) {
                temp = Number(value) / 1000;
                break;
            }
        }
        return {busy, used, total, temp};
    }

    _refresh() {
        const cpu = this._cpuUsage();
        this._cpu.update(`${cpu}%`, `${GLib.get_num_processors()} núcleos lógicos`, cpu / 100);

        const memory = this._memory();
        const gib = value => (value / 1024 / 1024).toFixed(1).replace('.', ',');
        this._ram.update(`${memory.percent}%`, `${gib(memory.used)} / ${gib(memory.total)} GB`, memory.percent / 100);

        const network = this._network();
        const toMbps = bytes => bytes * 8 / 1_000_000;
        const rx = toMbps(network.rx).toFixed(1).replace('.', ',');
        const tx = toMbps(network.tx).toFixed(1).replace('.', ',');
        this._net.update(`${rx} ↓`, `sube ${tx} Mb/s`, Math.min(1, (network.rx + network.tx) * 8 / 1_000_000 / 25));

        const gpu = this._readGpu();
        const temp = gpu.temp === null ? '—' : `${Math.round(gpu.temp)} °C`;
        const vram = gpu.total ? `${(gpu.used / 1024 ** 3).toFixed(1).replace('.', ',')}/${(gpu.total / 1024 ** 3).toFixed(1).replace('.', ',')} GB` : 'memoria s/d';
        this._gpu.update(`${gpu.busy}%`, `${vram} · ${temp}`, gpu.busy / 100);

        const now = GLib.DateTime.new_now_local();
        const day = DIAS[now.get_day_of_week() - 1];
        const month = MESES[now.get_month() - 1];
        const date = `${day} ${now.get_day_of_month()} de ${month} de ${now.get_year()}`;
        this._time.update(now.format('%H:%M'), date, 0);
    }

    _fetchWeather() {
        if (!this._session || !this._weather) return;
        const url = 'https://geocoding-api.open-meteo.com/v1/search?name=Valdivia&count=10&language=es&format=json';
        const message = Soup.Message.new('GET', url);
        this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (session, result) => {
            try {
                const bytes = session.send_and_read_finish(result);
                const data = JSON.parse(new TextDecoder().decode(bytes));
                const place = data.results?.find(item => item.country_code === 'CL') ?? data.results?.[0];
                if (!place) throw new Error(`No se encontró ${WEATHER_CITY}`);
                if (!this._weather || !this._session) return;
                this._requestCurrentWeather(place);
            } catch (error) {
                if (this._weather) this._weather.update('—', 'Clima no disponible', 0);
                console.error(`[DesktopStats] Error buscando ${WEATHER_CITY}: ${error.message}`);
            }
        });
    }

    _requestCurrentWeather(place) {
        const query = `latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,weather_code&timezone=auto`;
        const message = Soup.Message.new('GET', `https://api.open-meteo.com/v1/forecast?${query}`);
        this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (session, result) => {
            try {
                const bytes = session.send_and_read_finish(result);
                const current = JSON.parse(new TextDecoder().decode(bytes)).current;
                if (!current) throw new Error('Respuesta meteorológica vacía');
                const description = this._weatherDescription(current.weather_code);
                const temperature = Math.round(current.temperature_2m);
                const feelsLike = Math.round(current.apparent_temperature);
                if (this._weather) {
                    this._weather.setIcon(this._weatherIcon(current.weather_code));
                    this._weather.update(`${temperature} °C`, `${place.name} · ${description} · sensación térmica ${feelsLike} °C`, 0);
                }
            } catch (error) {
                if (this._weather) this._weather.update('—', 'Clima no disponible', 0);
                console.error(`[DesktopStats] Error consultando clima: ${error.message}`);
            }
        });
    }

    _weatherDescription(code) {
        if (code === 0) return 'Despejado';
        if (code === 1) return 'Mayormente despejado';
        if (code === 2) return 'Parcialmente nublado';
        if (code === 3) return 'Nublado';
        if (code === 45 || code === 48) return 'Niebla';
        if (code >= 51 && code <= 57) return 'Llovizna';
        if (code >= 61 && code <= 67) return 'Lluvia';
        if (code >= 71 && code <= 77) return 'Nieve';
        if (code >= 80 && code <= 82) return 'Chubascos';
        if (code >= 85 && code <= 86) return 'Nieve';
        if (code >= 95) return 'Tormenta';
        return 'Variable';
    }

    _weatherIcon(code) {
        if (code === 0) return 'weather-clear-symbolic';
        if (code === 1 || code === 2) return 'weather-few-clouds-symbolic';
        if (code === 3) return 'weather-overcast-symbolic';
        if (code === 45 || code === 48) return 'weather-fog-symbolic';
        if (code >= 51 && code <= 67) return 'weather-showers-symbolic';
        if (code >= 71 && code <= 86) return 'weather-snow-symbolic';
        if (code >= 95) return 'weather-storm-symbolic';
        return 'weather-windy-symbolic';
    }
}
