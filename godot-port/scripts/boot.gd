extends Control

## Boot / first-run downloader.
##
## The building textures (~44 MB of .ctex) are deliberately NOT
## bundled in the APK, keeping the install slim (~31 MB). On first
## launch they download as a Godot resource pack
## (seaworld-assets.pck) from the matching GitHub release, are
## verified against the SHA-256 baked into pack_info.json, and are
## mounted with ProjectSettings.load_resource_pack() so every
## res:// path resolves exactly as in the full build. Later
## launches mount instantly with no UI. Offline players can retry
## or enter the world without textures (buildings untextured).

const PACK_PATH := "user://seaworld-assets.pck"
const TMP_PATH := "user://seaworld-assets.pck.tmp"
const MARKER_PATH := "user://seaworld-assets.sha"
const WORLD_SCENE := "res://scenes/main.tscn"
const FALLBACK_URL := "https://github.com/djassemb00/The-Infinite-Seaworld/releases/latest/download/seaworld-assets.pck"
const INFO_PATH := "res://pack_info.json"

enum Phase { IDLE, CONNECTING, BODY, DONE, ERROR }

@export var autostart := true

var _phase: int = Phase.IDLE
var _http: HTTPClient
var _file: FileAccess
var _path := "/"
var _requested := false
var _body_started := false
var _redirects := 0
var _total := 0
var _downloaded := 0
var _expected_sha := ""
var _mounted := false
var _entered := false

var _status_label: Label
var _percent_label: Label
var _progress: ProgressBar
var _retry_btn: Button
var _skip_btn: Button
var _dbg_label: Label
var _dbg_text := ""
var _last_progress_msec := 0
var _enter_msec := 0
var _enter_warned := false


func _ready() -> void:
    _expected_sha = expected_sha()
    if autostart and _pack_ready() and _pack_fresh():
        if _mount_pack() and _probe_pack():
            _enter_world()
            return
        # Corrupt pack (or mount/probe failure): drop it and fetch
        # a fresh copy below.
        _dbg("launch pack unusable -> redownload")
        _mounted = false
        _remove_pack()
    elif autostart and _pack_ready():
        # A pack downloaded by an older APK is still on disk. A
        # mounted pack shadows the shell's own resources (scripts,
        # shaders and scenes included), so without this check an
        # APK update would silently keep running the OLD world.
        # Drop the stale pack; the download below fetches the one
        # this APK was built with.
        _dbg("stale pack version -> redownload")
        _remove_pack()
    _build_ui()
    if autostart:
        _start_download(pack_url())
    _dbg("ready")


func _build_ui() -> void:
    var bg := ColorRect.new()
    bg.color = Color(0.04, 0.09, 0.15)
    bg.set_anchors_preset(Control.PRESET_FULL_RECT)
    add_child(bg)
    var center := CenterContainer.new()
    center.set_anchors_preset(Control.PRESET_FULL_RECT)
    add_child(center)
    var vbox := VBoxContainer.new()
    vbox.add_theme_constant_override("separation", 16)
    center.add_child(vbox)
    var title := Label.new()
    title.text = "العالم اللامتناهي"
    title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
    title.add_theme_font_size_override("font_size", 42)
    vbox.add_child(title)
    _status_label = Label.new()
    _status_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
    _status_label.add_theme_font_size_override("font_size", 20)
    _status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    _status_label.custom_minimum_size = Vector2(560, 0)
    vbox.add_child(_status_label)
    _progress = ProgressBar.new()
    _progress.custom_minimum_size = Vector2(560, 26)
    _progress.min_value = 0.0
    _progress.max_value = 1000.0
    _progress.value = 0.0
    _progress.show_percentage = false
    vbox.add_child(_progress)
    _percent_label = Label.new()
    _percent_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
    _percent_label.add_theme_font_size_override("font_size", 18)
    vbox.add_child(_percent_label)
    var row := HBoxContainer.new()
    row.alignment = BoxContainer.ALIGNMENT_CENTER
    row.add_theme_constant_override("separation", 16)
    vbox.add_child(row)
    _retry_btn = Button.new()
    _retry_btn.text = "إعادة المحاولة"
    _retry_btn.custom_minimum_size = Vector2(200, 54)
    _retry_btn.add_theme_font_size_override("font_size", 20)
    _retry_btn.visible = false
    _retry_btn.pressed.connect(_on_retry_pressed)
    row.add_child(_retry_btn)
    _skip_btn = Button.new()
    _skip_btn.text = "العب بدون الموارد"
    _skip_btn.custom_minimum_size = Vector2(220, 54)
    _skip_btn.add_theme_font_size_override("font_size", 20)
    _skip_btn.visible = false
    _skip_btn.pressed.connect(_on_skip_pressed)
    row.add_child(_skip_btn)
    _dbg_label = Label.new()
    _dbg_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
    _dbg_label.add_theme_font_size_override("font_size", 14)
    _dbg_label.modulate = Color(0.7, 0.8, 0.9, 0.8)
    vbox.add_child(_dbg_label)
    _set_status("تحضير الموارد...")


func _set_status(t: String) -> void:
    if _status_label != null:
        _status_label.text = t


func pack_url() -> String:
    var u: String = str(_pack_info().get("url", ""))
    if u.begins_with("https://"):
        return u
    return FALLBACK_URL


func expected_sha() -> String:
    return str(_pack_info().get("sha256", "")).to_lower()


func _pack_info() -> Dictionary:
    if not FileAccess.file_exists(INFO_PATH):
        return {}
    var f: FileAccess = FileAccess.open(INFO_PATH, FileAccess.READ)
    if f == null:
        return {}
    var txt: String = f.get_as_text()
    f.close()
    var parsed: Variant = JSON.parse_string(txt)
    if parsed is Dictionary:
        var d: Dictionary = parsed
        return d
    return {}


func _pack_ready() -> bool:
    return FileAccess.file_exists(PACK_PATH)


func _remove_pack() -> void:
    for p in [PACK_PATH, MARKER_PATH, TMP_PATH]:
        if FileAccess.file_exists(p):
            DirAccess.remove_absolute(p)


func _pack_fresh() -> bool:
    return pack_is_fresh(_read_marker(), _expected_sha, _pack_file_size(), _expected_size())


## Pure version gate for the on-disk pack: it must be exactly the
## pack this APK was built with (recorded SHA-256 marker + size
## from the baked-in pack_info.json). A pack left behind by an
## older APK — or one with no marker, as every pack downloaded
## before this gate existed — fails here and is replaced, because
## a mounted pack shadows the shell resources (scripts, shaders,
## scenes included) and would otherwise keep the old world running
## forever after an APK update.
func pack_is_fresh(stored_sum: String, want_sum: String, file_size: int, want_size: int) -> bool:
    if want_sum.is_empty():
        # No baked pack info (editor/dev): accept any present pack.
        return file_size > 0
    if stored_sum.strip_edges().to_lower() != want_sum.strip_edges().to_lower():
        return false
    if want_size > 0 and file_size != want_size:
        return false
    return true


func _expected_size() -> int:
    return int(_pack_info().get("size", 0))


func _pack_file_size() -> int:
    var f: FileAccess = FileAccess.open(PACK_PATH, FileAccess.READ)
    if f == null:
        return -1
    var n: int = f.get_length()
    f.close()
    return n


func _read_marker() -> String:
    if not FileAccess.file_exists(MARKER_PATH):
        return ""
    var f: FileAccess = FileAccess.open(MARKER_PATH, FileAccess.READ)
    if f == null:
        return ""
    var s: String = f.get_as_text().strip_edges().to_lower()
    f.close()
    return s


func _write_marker(sha: String) -> void:
    var f: FileAccess = FileAccess.open(MARKER_PATH, FileAccess.WRITE)
    if f != null:
        f.store_string(sha.to_lower())
        f.close()


func _mount_pack() -> bool:
    if _mounted:
        return true
    if not _pack_ready():
        return false
    # Absolute path: user:// resolution inside load_resource_pack
    # is unreliable on some Android builds.
    var abs_path: String = ProjectSettings.globalize_path(PACK_PATH)
    _mounted = ProjectSettings.load_resource_pack(abs_path)
    if not _mounted:
        _mounted = ProjectSettings.load_resource_pack(PACK_PATH)
    _dbg("mount=" + str(_mounted))
    return _mounted


func _enter_world() -> void:
    if _entered:
        return
    _entered = true
    _enter_msec = Time.get_ticks_msec()
    _dbg("enter_world...")
    var err: int = get_tree().change_scene_to_file(WORLD_SCENE)
    _dbg("change_scene err=" + str(err))
    if err != OK:
        _entered = false
        _set_status("تعذر فتح عالم اللعبة — أكمل بدون الموارد أو أعد المحاولة (خطأ %d)" % err)
        if _retry_btn != null:
            _retry_btn.visible = true
        if _skip_btn != null:
            _skip_btn.visible = true


func _open_tmp() -> bool:
    _close_file()
    _file = FileAccess.open(TMP_PATH, FileAccess.WRITE)
    return _file != null


func _close_file() -> void:
    if _file != null:
        _file.close()
        _file = null


func _start_download(url: String) -> void:
    if _retry_btn != null:
        _retry_btn.visible = false
    if _skip_btn != null:
        _skip_btn.visible = false
    _redirects = 0
    _downloaded = 0
    _total = 0
    _last_progress_msec = Time.get_ticks_msec()
    if _progress != null:
        _progress.value = 0.0
    if not _open_tmp():
        _fail("تعذر فتح ملف التخزين على الجهاز")
        return
    _connect_to(url)


func _connect_to(url: String) -> void:
    var parts: Dictionary = _split_url(url)
    _path = str(parts["path"])
    var host: String = str(parts["host"])
    var port: int = int(parts["port"])
    if _http != null:
        _http.close()
        _http = null
    _http = HTTPClient.new()
    _requested = false
    _body_started = false
    _phase = Phase.CONNECTING
    _last_progress_msec = Time.get_ticks_msec()
    _set_status("جاري الاتصال بالخادم...")
    _http.connect_to_host(host, port, TLSOptions.client())


func _process(_delta: float) -> void:
    # If we asked to enter the world but are somehow still the
    # current scene after a grace period, surface the escape
    # buttons instead of hanging silently.
    if _entered and not _enter_warned and Time.get_ticks_msec() - _enter_msec > 8000:
        _enter_warned = true
        _set_status("العالم لم يفتح تلقائياً — اضغط «العب بدون الموارد» أو «إعادة المحاولة»")
        if _retry_btn != null:
            _retry_btn.visible = true
        if _skip_btn != null:
            _skip_btn.visible = true
    if _phase != Phase.CONNECTING and _phase != Phase.BODY:
        return
    if _http == null:
        return
    var idle_msec: int = Time.get_ticks_msec() - _last_progress_msec
    if _phase == Phase.BODY and _downloaded > 0 and idle_msec > 10000:
        # Chunked encoding (no length) or a keep-alive server that
        # never disconnects: treat a long stall after some bytes as
        # completion and let the SHA-256 check judge integrity.
        _on_download_complete()
        return
    if idle_msec > 45000:
        _fail("انقطع التنزيل — تحقق من الاتصال ثم أعد المحاولة")
        return
    _http.poll()
    var st: int = _http.get_status()
    if _phase == Phase.CONNECTING:
        if st == HTTPClient.STATUS_CONNECTED and not _requested:
            var err: int = _http.request(HTTPClient.METHOD_GET, _path, ["Accept: */*", "User-Agent: InfiniteSeaworld/1.0"])
            if err != OK:
                _fail("تعذر إرسال الطلب إلى الخادم")
            else:
                _requested = true
        elif st == HTTPClient.STATUS_BODY and not _body_started:
            _phase = Phase.BODY
            _on_body_begin()
        elif st == HTTPClient.STATUS_DISCONNECTED and not _body_started:
            _fail("انقطع الاتصال بالخادم")
    elif _phase == Phase.BODY:
        if st == HTTPClient.STATUS_BODY:
            var chunk: PackedByteArray = _http.read_response_body_chunk()
            if chunk.size() > 0:
                if _file != null:
                    _file.store_buffer(chunk)
                _downloaded += chunk.size()
                _last_progress_msec = Time.get_ticks_msec()
                _update_progress()
                if _total > 0 and _downloaded >= _total:
                    # Byte-count completion: do NOT wait for the
                    # server to disconnect (keep-alive never does).
                    _on_download_complete()
                    return
        elif st == HTTPClient.STATUS_DISCONNECTED:
            _on_download_complete()


func _on_body_begin() -> void:
    _body_started = true
    var code: int = _http.get_response_code()
    if code == 301 or code == 302 or code == 303 or code == 307 or code == 308:
        if _redirects >= 6:
            _fail("إعادة توجيه كثيرة من الخادم")
            return
        var loc: String = _header("location")
        if loc.is_empty():
            _fail("استجابة غير متوقعة من الخادم")
            return
        _redirects += 1
        _downloaded = 0
        if not _open_tmp():
            _fail("تعذر فتح ملف التخزين على الجهاز")
            return
        _connect_to(loc)
        return
    if code != 200:
        _fail("خطأ من الخادم (رمز %d)" % code)
        return
    _total = int(_header("content-length"))
    _set_status("جاري تنزيل موارد اللعبة (مرة واحدة فقط)...")
    _update_progress()


func _on_download_complete() -> void:
    _phase = Phase.DONE
    _close_file()
    if _http != null:
        _http.close()
        _http = null
    if _total > 0 and _downloaded < _total:
        _fail("انتهى التنزيل قبل اكتماله — حاول مجدداً")
        return
    _phase = Phase.DONE
    _set_status("اكتمل التنزيل، جاري التحقق من سلامته...")
    if not _expected_sha.is_empty():
        var digest: String = _sha256_of(TMP_PATH)
        if digest != _expected_sha:
            _fail("فشل التحقق من سلامة الملف — حاول مجدداً")
            return
    var err: int = DirAccess.rename_absolute(TMP_PATH, PACK_PATH)
    if err != OK:
        _fail("تعذر حفظ الموارد على الجهاز")
        return
    _write_marker(_expected_sha)
    _dbg("download verified, mounting...")
    if _mount_pack() and _probe_pack():
        _dbg("probe ok, opening world")
        _enter_world()
    elif _mounted:
        # Mounted but textures do not resolve: treat as a bad pack,
        # remove it so a retry downloads clean, and let the player
        # choose retry / play-without-textures.
        _mounted = false
        DirAccess.remove_absolute(PACK_PATH)
        _fail("وصلت الموارد لكنها لا تُقرأ على الجهاز — أعد التنزيل أو العب بدونها")
    else:
        _fail("تعذر تثبيت حزمة الموارد على الجهاز")


func _fail(msg: String) -> void:
    _phase = Phase.ERROR
    _close_file()
    if _http != null:
        _http.close()
        _http = null
    if FileAccess.file_exists(TMP_PATH):
        DirAccess.remove_absolute(TMP_PATH)
    _set_status(msg)
    _dbg("failed")
    if _retry_btn != null:
        _retry_btn.visible = true
    if _skip_btn != null:
        _skip_btn.visible = true


func _update_progress() -> void:
    if _progress == null or _percent_label == null:
        return
    if _total > 0:
        _progress.value = float(_downloaded) * 1000.0 / float(_total)
        var pct: int = int(float(_downloaded) * 100.0 / float(_total))
        _percent_label.text = "%d%% — %.1f / %.1f MB" % [pct, float(_downloaded) / 1048576.0, float(_total) / 1048576.0]
    else:
        _percent_label.text = "%.1f MB" % (float(_downloaded) / 1048576.0)


func _on_retry_pressed() -> void:
    _start_download(pack_url())


func _on_skip_pressed() -> void:
    _enter_world()


func _probe_pack() -> bool:
    # End-to-end check that imported resources actually resolve:
    # find any building texture and load it. On device the slim APK
    # has none on disk, so true means the mounted pack serves them.
    var dir: DirAccess = DirAccess.open("res://.godot/imported")
    if dir == null:
        return false
    var found := ""
    dir.list_dir_begin()
    var fname: String = dir.get_next()
    while fname != "":
        if fname.begins_with("shell-") and fname.ends_with(".ctex"):
            found = fname
            break
        fname = dir.get_next()
    dir.list_dir_end()
    # Listing-only probe: no resource load on the boot path, so
    # nothing here can stall. On device the slim APK has no shell
    # textures on disk, so a hit proves the pack is serving them.
    return not found.is_empty()


func _dbg(msg: String) -> void:
    _dbg_text = msg
    if _dbg_label != null:
        _dbg_label.text = "dbg: " + msg


func _sha256_of(path: String) -> String:
    var f: FileAccess = FileAccess.open(path, FileAccess.READ)
    if f == null:
        return ""
    var ctx := HashingContext.new()
    ctx.start(HashingContext.HASH_SHA256)
    while not f.eof_reached():
        var chunk: PackedByteArray = f.get_buffer(1024 * 1024)
        if chunk.size() == 0:
            break
        ctx.update(chunk)
    f.close()
    return ctx.finish().hex_encode()


func _header(header_name: String) -> String:
    if _http == null:
        return ""
    var headers: PackedStringArray = _http.get_response_headers()
    var wanted: String = header_name.to_lower()
    for h in headers:
        var idx: int = h.find(":")
        if idx > 0:
            var key: String = h.left(idx).strip_edges().to_lower()
            if key == wanted:
                return h.substr(idx + 1).strip_edges()
    return ""


func _split_url(url: String) -> Dictionary:
    var rest: String = url.trim_prefix("https://").trim_prefix("http://")
    var slash: int = rest.find("/")
    var host: String = rest
    var path: String = "/"
    if slash >= 0:
        host = rest.left(slash)
        path = rest.substr(slash)
    var port: int = 443
    var colon: int = host.find(":")
    if colon >= 0:
        port = int(host.substr(colon + 1))
        host = host.left(colon)
    return {"host": host, "port": port, "path": path}
