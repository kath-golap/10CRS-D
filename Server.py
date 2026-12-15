from flask import Flask, request, jsonify, render_template, Response
import subprocess
import sys
import os
import threading
import uuid
import json
import time
import shutil
import re
from urllib.parse import urlparse, urljoin, parse_qs, urlunparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import requests

app = Flask(__name__)
app.config['TEMPLATES_AUTO_RELOAD'] = True
app.config['SEND_FILE_MAX_AGE_DEFAULT'] = 0


@app.context_processor
def _inject_asset_version():
    """Cache-bust static CSS/JS whenever files change on disk."""
    mtimes = []
    for rel in ('static/css/styles.css', 'static/js/app.js'):
        try:
            mtimes.append(int(os.path.getmtime(os.path.join(app.root_path, rel))))
        except OSError:
            pass
    return {'asset_v': max(mtimes) if mtimes else 1}


# Shared state for download jobs (in-memory only; no history is persisted).
hls_jobs = {}
yt_jobs = {}

YTDLP_POPULAR_FORMATS = [
    {'id': 'mp4',  'label': 'MP4',  'kind': 'video'},
    {'id': 'mkv',  'label': 'MKV',  'kind': 'video'},
    {'id': 'webm', 'label': 'WebM', 'kind': 'video'},
    {'id': 'mp3',  'label': 'MP3',  'kind': 'audio'},
    {'id': 'm4a',  'label': 'M4A',  'kind': 'audio'},
]
YTDLP_ALLOWED_FORMATS = {f['id'] for f in YTDLP_POPULAR_FORMATS}
YTDLP_ALLOWED_BROWSERS = ('none', 'chrome', 'brave', 'firefox', 'chromium', 'edge', 'opera', 'vivaldi')
YTDLP_BROWSER_PATHS = {
    'chrome':   ('~/.config/google-chrome',),
    'brave':    ('~/.config/BraveSoftware/Brave-Browser', '~/snap/brave/current/.config/BraveSoftware/Brave-Browser'),
    'firefox':  ('~/.mozilla/firefox', '~/snap/firefox/common/.mozilla/firefox'),
    'chromium': ('~/.config/chromium', '~/snap/chromium/common/chromium'),
    'edge':     ('~/.config/microsoft-edge',),
    'opera':    ('~/.config/opera',),
    'vivaldi':  ('~/.config/vivaldi',),
}
YTDLP_FORMAT_ID_RE = re.compile(r'^[A-Za-z0-9._-]{1,40}$')

BROWSER_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Origin': 'https://10minuteschool.com',
    'Referer': 'https://10minuteschool.com/',
}


def _parse_ts_url(ts_url):
    """Extract base URL, resolution, video ID, and token from a .ts or .m3u8 URL.

    Expected pattern:
        https://domain/videos/{video_id}/{resolution}/{resolution}_outN.ts?token_params
    """
    ts_url = (ts_url or '').strip().strip('"\'`')
    parsed = urlparse(ts_url)
    path_parts = [p for p in parsed.path.rstrip('/').split('/') if p]

    video_id = 'video'
    resolution = '720'
    base_url = ''

    if 'videos' in path_parts:
        idx = path_parts.index('videos')
        if idx + 1 < len(path_parts):
            video_id = path_parts[idx + 1]
        if idx + 2 < len(path_parts):
            resolution = path_parts[idx + 2]
        base_path = '/' + '/'.join(path_parts[: idx + 2])
        base_url = urlunparse((parsed.scheme, parsed.netloc, base_path, '', '', ''))
    else:
        # Search for standard resolution folder in path (1080, 720, 480, 360, 240)
        res_idx = None
        for i, part in enumerate(path_parts):
            if part in ('1080', '720', '480', '360', '240') or re.match(r'^\d{3,4}$', part):
                res_idx = i
                resolution = part
                break
        if res_idx is not None and res_idx > 0:
            video_id = path_parts[res_idx - 1]
            base_path = '/' + '/'.join(path_parts[:res_idx])
            base_url = urlunparse((parsed.scheme, parsed.netloc, base_path, '', '', ''))
        elif len(path_parts) >= 2:
            base_path = '/' + '/'.join(path_parts[:-2])
            base_url = urlunparse((parsed.scheme, parsed.netloc, base_path, '', '', ''))
        else:
            raise ValueError('Could not determine video path structure from URL.')

    token = parsed.query  # full query string (md5=…&expires=…)

    return {
        'base_url': base_url,
        'resolution': resolution,
        'video_id': video_id,
        'token': token,
    }


@app.route('/')
def home():
    return render_template('index.html')

@app.route('/run-merge', methods=['POST'])
def run_merge():
    video = request.form.get('video')
    audio = request.form.get('audio')
    output = request.form.get('output')

    if not video or not audio or not output:
        return jsonify({"success": False, "error": "Video file, audio file, and output filename are required."})

    if not os.path.exists(video) or not os.path.exists(audio):
        return jsonify({"success": False, "error": "The video or audio file was not found in this folder."})

    # Normalize the extension so the output does not end in .mp4.mp4.
    output_clean = output.strip()
    if output_clean.lower().endswith('.mp4'):
        output_clean = output_clean[:-4]
    output_final = output_clean + '.mp4'

    # Pass arguments as a list so filenames containing spaces are handled correctly.
    command = ['ffmpeg', '-i', video, '-i', audio, '-c:v', 'copy', '-c:a', 'aac', '-y', output_final]
    
    try:
        subprocess.run(command, check=True)
        return jsonify({"success": True})
    except subprocess.CalledProcessError as e:
        return jsonify({"success": False, "error": f"FFmpeg Error: {str(e)}"})
    except FileNotFoundError:
        return jsonify({"success": False, "error": "FFmpeg was not found. Install it and make sure it is available on PATH (ffmpeg -version)."})

@app.route('/run-download', methods=['POST'])
def run_download():
    url = request.form.get('url')
    output = request.form.get('output')

    if not url or not output:
        return jsonify({"success": False, "error": "A URL and output filename are required."})

    # Normalize the extension so the output does not end in .mp4.mp4.
    output_clean = output.strip()
    if output_clean.lower().endswith('.mp4'):
        output_clean = output_clean[:-4]
    output_final = output_clean + '.mp4'

    # Force the output container and pass arguments as a list for filenames with spaces.
    command = ['ffmpeg', '-i', url, '-c', 'copy', '-f', 'mp4', '-y', output_final]
    
    try:
        subprocess.run(command, check=True)
        return jsonify({"success": True})
    except subprocess.CalledProcessError as e:
        return jsonify({"success": False, "error": f"FFmpeg error: {str(e)}. Check the URL and try again."})
    except FileNotFoundError:
        return jsonify({"success": False, "error": "FFmpeg was not found. Install it and make sure it is available on PATH (ffmpeg -version)."})

@app.route('/run-link-merge', methods=['POST'])
def run_link_merge():
    video_url = request.form.get('video_url')
    audio_url = request.form.get('audio_url')
    output    = request.form.get('output')

    if not video_url or not audio_url or not output:
        return jsonify({"success": False, "error": "Video URL, audio URL, and output filename are required."})

    # Normalize the extension so the output does not end in .mp4.mp4.
    output_clean = output.strip()
    if output_clean.lower().endswith('.mp4'):
        output_clean = output_clean[:-4]
    output_final = output_clean + '.mp4'

    # FFmpeg downloads both URLs directly, copies the video stream, and encodes audio as AAC.
    command = [
        'ffmpeg',
        '-i', video_url,
        '-i', audio_url,
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-f', 'mp4',
        '-y', output_final
    ]

    try:
        subprocess.run(command, check=True)
        return jsonify({"success": True})
    except subprocess.CalledProcessError as e:
        return jsonify({"success": False, "error": f"FFmpeg error: {str(e)}. Check that both links are valid and have not expired."})
    except FileNotFoundError:
        return jsonify({"success": False, "error": "FFmpeg was not found. Install it and make sure it is available on PATH (ffmpeg -version)."})

@app.route('/run-convert', methods=['POST'])
def run_convert():
    source  = request.form.get('source')
    output  = request.form.get('output')
    quality = request.form.get('quality', '23')

    if not source or not output:
        return jsonify({"success": False, "error": "A source file and output filename are required."})

    if not os.path.exists(source):
        return jsonify({"success": False, "error": f'"{source}" was not found in this folder. Place the file next to server.py.'})

    # Normalize the extension so the output does not end in .mp4.mp4.
    output_clean = output.strip()
    if output_clean.lower().endswith('.mp4'):
        output_clean = output_clean[:-4]
    output_final = output_clean + '.mp4'

    # Prevent FFmpeg from overwriting the source file.
    if os.path.abspath(source) == os.path.abspath(output_final):
        return jsonify({"success": False, "error": "The output filename matches the source file. Choose a different name."})

    if quality == 'copy':
        # Remux the streams without re-encoding; some codecs are not supported by MP4.
        command = ['ffmpeg', '-i', source, '-c', 'copy', '-f', 'mp4', '-y', output_final]
    else:
        # Convert video to H.264 and audio to AAC; lower CRF means higher quality and a larger file.
        # Move MP4 metadata to the beginning so playback can start before the whole file is downloaded.
        command = [
            'ffmpeg', '-i', source,
            '-c:v', 'libx264', '-crf', quality, '-preset', 'medium',
            '-c:a', 'aac', '-b:a', '192k',
            '-movflags', '+faststart',
            '-f', 'mp4', '-y', output_final
        ]

    try:
        result = subprocess.run(command, capture_output=True, text=True, errors='replace')
        if result.returncode != 0:
            # FFmpeg can leave an empty output file when conversion fails.
            if os.path.exists(output_final) and os.path.getsize(output_final) == 0:
                try:
                    os.remove(output_final)
                except OSError:
                    pass
            tail = (result.stderr or '').strip().splitlines()[-3:]
            detail = ' | '.join(tail) if tail else 'Unknown error'
            if quality == 'copy':
                detail += ' — If remuxing fails, try one of the other quality options.'
            return jsonify({"success": False, "error": f"FFmpeg error: {detail}"})
        return jsonify({"success": True})
    except FileNotFoundError:
        return jsonify({"success": False, "error": "FFmpeg was not found. Install it and make sure it is available on PATH (ffmpeg -version)."})


# ---------------------------------------------------------------------------
# HLS download routes
# ---------------------------------------------------------------------------

@app.route('/probe-resolutions', methods=['POST'])
def probe_resolutions():
    data = request.get_json(force=True)
    ts_url = (data.get('ts_url') or '').strip().strip('"\'`')

    if not ts_url:
        return jsonify({"success": False, "error": "A .ts URL is required."})

    try:
        info = _parse_ts_url(ts_url)
    except (ValueError, IndexError) as e:
        return jsonify({"success": False, "error": f"Could not parse the URL: {e}"})

    base_url   = info['base_url']
    active_res = int(info['resolution']) if info['resolution'].isdigit() else 720
    token      = info['token']

    resolutions = []

    # --- Strategy 1: try fetching the master playlist ---
    master_url = f"{base_url}/main.m3u8?{token}" if token else f"{base_url}/main.m3u8"
    try:
        resp = requests.get(master_url, headers=BROWSER_HEADERS, timeout=4)
        if resp.status_code == 200:
            body = resp.text
            for line in body.splitlines():
                line = line.strip()
                if line.startswith('#EXT-X-STREAM-INF'):
                    m = re.search(r'RESOLUTION=\d+x(\d+)', line)
                    if m:
                        resolutions.append(int(m.group(1)))
    except requests.RequestException:
        pass

    # --- Strategy 2 (fallback): Fast parallel probe of candidate resolutions ---
    if not resolutions:
        candidates = [1080, 720, 480, 360, 240]

        def _probe_res(res):
            probe_url = f"{base_url}/{res}/{res}_out0.ts"
            if token:
                probe_url += f"?{token}"
            try:
                # Use GET with stream=True so CDNs don't reject HEAD method with 405
                r = requests.get(probe_url, headers=BROWSER_HEADERS, stream=True, timeout=3)
                if r.status_code == 200:
                    r.close()
                    return res
                r.close()
            except requests.RequestException:
                pass
            return None

        with ThreadPoolExecutor(max_workers=5) as pool:
            results = pool.map(_probe_res, candidates)
            for r in results:
                if r is not None:
                    resolutions.append(r)

    # Make sure the active resolution is in the list and sort descending.
    if active_res not in resolutions:
        resolutions.append(active_res)
    resolutions = sorted(set(resolutions), reverse=True)

    return jsonify({"success": True, "resolutions": resolutions, "active": active_res})


@app.route('/run-hls', methods=['POST'])
def run_hls():
    data = request.get_json(force=True)
    ts_url      = (data.get('ts_url') or '').strip().strip('"\'`')
    resolution  = data.get('resolution')
    output_name = (data.get('output_name') or '').strip()

    if not ts_url or resolution is None or not output_name:
        return jsonify({"success": False, "error": "ts_url, resolution, and output_name are required."})

    try:
        info = _parse_ts_url(ts_url)
    except (ValueError, IndexError) as e:
        return jsonify({"success": False, "error": f"Could not parse the URL: {e}"})

    resolution = int(resolution)
    job_id = str(uuid.uuid4())

    # Ensure output directories exist.
    os.makedirs('downloads', exist_ok=True)
    work_dir  = os.path.join('work', job_id)
    parts_dir = os.path.join(work_dir, 'parts')
    os.makedirs(parts_dir, exist_ok=True)

    hls_jobs[job_id] = {
        'pct': 0,
        'msg': 'Starting…',
        'status': 'running',
        'file': None,
        'stage': 'playlist',   # playlist -> download -> combine -> convert -> done
        'total': 0,
        'done': 0,
        'failed': 0,
        'combined': 0,
        'bytes': 0,
        'segs': '',            # one char per segment: 0 pending, 1 downloading, 2 done, 3 failed
        't_start': None,
    }

    thread = threading.Thread(
        target=_hls_worker,
        args=(job_id, info, resolution, output_name, work_dir, parts_dir),
        daemon=True,
    )
    thread.start()

    return jsonify({"job_id": job_id})


def _hls_worker(job_id, info, resolution, output_name, work_dir, parts_dir):
    """Background worker that downloads HLS segments and stitches them."""
    job = hls_jobs[job_id]
    base_url = info['base_url']
    token    = info['token']

    try:
        # 1. Build and fetch the playlist.
        playlist_url = f"{base_url}/{resolution}/{resolution}_out.m3u8"
        if token:
            playlist_url += f"?{token}"

        job['msg'] = 'Fetching playlist…'
        resp = requests.get(playlist_url, headers=BROWSER_HEADERS, timeout=15)
        resp.raise_for_status()
        playlist_text = resp.text

        # 2. Parse segment URLs (lines that are not comments/blank).
        raw_segments = [
            line.strip() for line in playlist_text.splitlines()
            if line.strip() and not line.strip().startswith('#')
        ]

        # Resolve relative URLs against the playlist URL, ensuring token is appended
        playlist_base = playlist_url.split('?')[0].rsplit('/', 1)[0] + '/'
        segments = []
        for seg in raw_segments:
            seg_url = seg if seg.startswith('http') else urljoin(playlist_base, seg)
            if token and '?' not in seg_url:
                seg_url = f"{seg_url}?{token}"
            segments.append(seg_url)

        total = len(segments)
        if total == 0:
            raise RuntimeError('The playlist contains no segments.')
        seg_state = bytearray(b'0' * total)
        job['total'] = total
        job['segs'] = seg_state.decode()
        job['stage'] = 'download'
        job['t_start'] = time.time()

        # 3. Write segment list for reference / debugging.
        segs_file = os.path.join(work_dir, 'segs.txt')
        with open(segs_file, 'w', encoding='utf-8') as f:
            f.write('\n'.join(segments))

        # 4. Download segments in parallel.
        completed = 0
        lock = threading.Lock()

        def _download_segment(index, url):
            nonlocal completed
            filename = f"{resolution}_out{index}.ts"
            dest = os.path.join(parts_dir, filename)

            # Resume support: skip segments already on disk.
            if os.path.exists(dest) and os.path.getsize(dest) > 0:
                with lock:
                    completed += 1
                    seg_state[index] = ord('2')
                    job['segs'] = seg_state.decode()
                    job['done'] = completed
                    job['pct'] = int(completed / total * 90)
                    job['msg'] = f'Downloading segment {completed} / {total}…'
                return

            with lock:
                seg_state[index] = ord('1')
                job['segs'] = seg_state.decode()
            try:
                r = requests.get(url, headers=BROWSER_HEADERS, timeout=(10, 120))
                r.raise_for_status()
                with open(dest, 'wb') as f:
                    f.write(r.content)
            except Exception:
                with lock:
                    seg_state[index] = ord('3')
                    job['segs'] = seg_state.decode()
                    job['failed'] += 1
                raise

            with lock:
                completed += 1
                seg_state[index] = ord('2')
                job['segs'] = seg_state.decode()
                job['done'] = completed
                job['bytes'] += len(r.content)
                job['pct'] = int(completed / total * 90)
                job['msg'] = f'Downloading segment {completed} / {total}…'

        with ThreadPoolExecutor(max_workers=8) as pool:
            futures = {
                pool.submit(_download_segment, idx, url): idx
                for idx, url in enumerate(segments)
            }
            for future in as_completed(futures):
                exc = future.exception()
                if exc:
                    raise RuntimeError(f'Segment {futures[future]} failed: {exc}')

        # 5. Stitch all .ts files into a single combined file.
        job['msg'] = 'Stitching segments…'
        job['stage'] = 'combine'
        job['pct'] = 92
        all_ts = os.path.join(work_dir, 'all.ts')
        with open(all_ts, 'wb') as out:
            for idx in range(total):
                part = os.path.join(parts_dir, f"{resolution}_out{idx}.ts")
                with open(part, 'rb') as p:
                    shutil.copyfileobj(p, out)
                job['combined'] = idx + 1

        # 6. Convert to MP4 with FFmpeg.
        job['msg'] = 'Converting to MP4…'
        job['stage'] = 'convert'
        job['pct'] = 95

        # Normalize output name.
        out_clean = output_name.strip()
        if out_clean.lower().endswith('.mp4'):
            out_clean = out_clean[:-4]
        output_final = os.path.join('downloads', out_clean + '.mp4')

        command = ['ffmpeg', '-i', all_ts, '-c', 'copy', '-f', 'mp4', '-y', output_final]
        result = subprocess.run(command, capture_output=True, text=True, errors='replace')
        if result.returncode != 0:
            tail = (result.stderr or '').strip().splitlines()[-3:]
            detail = ' | '.join(tail) if tail else 'Unknown error'
            raise RuntimeError(f'FFmpeg error: {detail}')

        # 7. Cleanup work directory on success.
        shutil.rmtree(work_dir, ignore_errors=True)

        job['pct'] = 100
        job['msg'] = 'Done!'
        job['stage'] = 'done'
        job['status'] = 'done'
        job['file'] = out_clean + '.mp4'

    except Exception as e:
        job['status'] = 'error'
        job['msg'] = str(e)


@app.route('/hls-progress/<job_id>')
def hls_progress(job_id):
    def generate():
        if job_id not in hls_jobs:
            yield f"data: {json.dumps({'pct': 0, 'msg': 'Job not found.'})}\n\n"
            yield "data: [DONE]\n\n"
            return

        while True:
            job = hls_jobs[job_id]
            payload = {'pct': job['pct'], 'msg': job['msg'], 'status': job['status']}
            payload.update({
                'stage': job['stage'], 'total': job['total'], 'done': job['done'],
                'failed': job['failed'], 'combined': job['combined'],
                'bytes': job['bytes'], 'segs': job['segs'],
            })
            if job['t_start'] and job['done'] and job['stage'] == 'download':
                elapsed = max(time.time() - job['t_start'], 0.001)
                payload['speed'] = job['bytes'] / elapsed                      # bytes/sec
                payload['eta'] = (job['total'] - job['done']) * elapsed / job['done']  # seconds

            if job['status'] == 'done':
                payload['file'] = job['file']
                yield f"data: {json.dumps(payload)}\n\n"
                yield "data: [DONE]\n\n"
                hls_jobs.pop(job_id, None)
                return

            if job['status'] == 'error':
                yield f"data: {json.dumps(payload)}\n\n"
                yield "data: [DONE]\n\n"
                hls_jobs.pop(job_id, None)
                return

            yield f"data: {json.dumps(payload)}\n\n"
            time.sleep(0.5)

    return Response(generate(), mimetype='text/event-stream',
                    headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})


# ---------------------------------------------------------------------------
# yt-dlp download routes
# ---------------------------------------------------------------------------

def _find_ytdlp():
    """Locate the yt-dlp executable on PATH or standard user install paths."""
    found = shutil.which('yt-dlp')
    if found:
        return found
    for candidate in (
        os.path.expanduser('~/.local/bin/yt-dlp'),
        '/usr/local/bin/yt-dlp',
        '/usr/bin/yt-dlp',
    ):
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return None


def _ytdlp_cmd(ytdlp_bin):
    """Return command prefix for yt-dlp.

    When Server.py runs inside a virtualenv, a standalone yt-dlp zipapp with
    `#!/usr/bin/env python3` would inherit the venv's Python and miss Ubuntu's
    system packages (secretstorage, cryptography, dbus) needed to read Chrome
    and Brave cookies. Running it with /usr/bin/python3 fixes that cleanly.
    """
    real_bin = os.path.realpath(ytdlp_bin)
    in_venv = sys.prefix != sys.base_prefix and real_bin.startswith(os.path.realpath(sys.prefix) + os.sep)
    if not in_venv and os.path.isfile('/usr/bin/python3') and os.access('/usr/bin/python3', os.X_OK):
        try:
            with open(ytdlp_bin, 'rb') as f:
                head = f.read(64)
            if head.startswith(b'#!/usr/bin/env python'):
                return ['/usr/bin/python3', ytdlp_bin]
        except OSError:
            pass
    return [ytdlp_bin]


def _find_js_runtime():
    """Find a JavaScript runtime supported by yt-dlp (deno, node, quickjs, bun)."""
    candidates = [
        ('deno', ('deno',), ('~/.deno/bin/deno', '~/.local/bin/deno', '/usr/local/bin/deno', '/usr/bin/deno')),
        ('node', ('node',), ('/usr/local/bin/node', '/usr/bin/node')),
        ('quickjs', ('qjs', 'quickjs'), ('~/.local/bin/qjs', '/usr/local/bin/qjs', '/usr/bin/qjs')),
        ('bun', ('bun',), ('~/.bun/bin/bun', '~/.local/bin/bun', '/usr/local/bin/bun')),
    ]
    for rt_name, bins, paths in candidates:
        for b in bins:
            found = shutil.which(b)
            if found:
                return rt_name, found
        for p in paths:
            full = os.path.expanduser(p)
            if os.path.isfile(full) and os.access(full, os.X_OK):
                return rt_name, full
    # Also check nvm-installed node versions (highest version first).
    nvm_root = os.path.expanduser('~/.nvm/versions/node')
    if os.path.isdir(nvm_root):
        try:
            for ver in sorted(os.listdir(nvm_root), reverse=True):
                cand = os.path.join(nvm_root, ver, 'bin', 'node')
                if os.path.isfile(cand) and os.access(cand, os.X_OK):
                    return 'node', cand
        except OSError:
            pass
    return None, None


def _ytdlp_js_args():
    """Return --js-runtimes flag when a JS runtime is available."""
    rt_name, rt_path = _find_js_runtime()
    if rt_name and rt_path:
        return ['--js-runtimes', f'{rt_name}:{rt_path}'], rt_name
    return [], None


def _ytdlp_env():
    """Build subprocess env ensuring local bin directories and system Python visibility."""
    env = os.environ.copy()
    venv_dir = os.path.realpath(env.pop('VIRTUAL_ENV', '') or (sys.prefix if sys.prefix != sys.base_prefix else ''))
    venv_bin = os.path.join(venv_dir, 'bin') if venv_dir else ''

    extra = [os.path.expanduser('~/.local/bin'), os.path.expanduser('~/.deno/bin'), '/usr/local/bin']
    path_parts = [p for p in extra if os.path.isdir(p)]
    if env.get('PATH'):
        for p in env['PATH'].split(os.pathsep):
            if venv_bin and os.path.realpath(p) == venv_bin:
                continue
            if p and p not in path_parts:
                path_parts.append(p)
    env['PATH'] = os.pathsep.join(path_parts)
    env['PYTHONUNBUFFERED'] = '1'
    return env


def _validate_http_url(url):
    """Return stripped http(s) URL or raise ValueError."""
    clean = (url or '').strip().strip('"\'`')
    parsed = urlparse(clean)
    if parsed.scheme not in ('http', 'https') or not parsed.netloc:
        raise ValueError('Please enter a valid http:// or https:// video URL.')
    return clean


def _is_youtube_url(url):
    """Return True only for YouTube URLs so browser cookies stay scoped to YouTube."""
    host = (urlparse(url).hostname or '').lower().rstrip('.')
    return (
        host in ('youtube.com', 'youtu.be', 'youtube-nocookie.com')
        or host.endswith('.youtube.com')
        or host.endswith('.youtube-nocookie.com')
    )


def _extract_ytdlp_warnings(stderr_text):
    """Extract concise user-facing hints from yt-dlp stderr warnings."""
    hints = []
    txt = stderr_text or ''
    if re.search(r'no supported javascript runtime|js[- ]runtimes|challenge solving failed', txt, re.IGNORECASE):
        hints.append(
            'JavaScript runtime (deno or node) not detected by yt-dlp — install deno to unlock all YouTube Premium formats.'
        )
    if re.search(r'could not copy.*cookie|secretstorage|keyring|failed to decrypt', txt, re.IGNORECASE):
        hints.append(
            'Browser cookie decryption warning — make sure Chrome/Brave keyring is unlocked or switch browser.'
        )
    return hints


def _sanitize_filename(name):
    """Sanitize a user-provided output filename and strip trailing container extension."""
    clean = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', '-', (name or '').strip())
    clean = re.sub(r'\s+', ' ', clean).strip(' .')
    clean = re.sub(r'\.(mp4|mkv|webm|mp3|m4a|opus|wav)$', '', clean, flags=re.IGNORECASE)
    return clean.strip(' .')


def _format_ytdlp_error(stderr_text, fallback='yt-dlp failed.', used_cookies=False, has_js_runtime=True):
    """Pick the most informative error line from yt-dlp stderr."""
    lines = [ln.strip() for ln in (stderr_text or '').splitlines() if ln.strip()]
    msg = lines[-1] if lines else fallback
    for ln in reversed(lines):
        if ln.startswith('ERROR:'):
            msg = ln[6:].strip()
            break
    if used_cookies and not has_js_runtime and re.search(r'requested format is not available|only images are available', msg, re.IGNORECASE):
        return (
            'YouTube Premium cookies need Deno (a JavaScript runtime) in yt-dlp 2026.11.23 to unlock video/audio streams. '
            'Install Deno in your terminal: curl -fsSL https://deno.land/install.sh | sh  (then try again — no server restart needed). '
            'Or switch YouTube cookies to Off (Public) for non-Premium downloads.'
        )
    if used_cookies and re.search(r'cookie|keyring|database is locked|could not find .* browser', msg, re.IGNORECASE):
        msg += ' — Try picking another browser or setting Premium cookies to Off.'
    return msg


def _detect_installed_browsers():
    """Return list of browsers with existing local profile directories."""
    detected = []
    for name, paths in YTDLP_BROWSER_PATHS.items():
        if any(os.path.isdir(os.path.expanduser(p)) for p in paths):
            detected.append(name)
    return detected


def _validate_cookies_browser(raw):
    """Validate optional browser name for --cookies-from-browser."""
    val = (raw or 'none').strip().lower()
    if val not in YTDLP_ALLOWED_BROWSERS:
        raise ValueError(f'Unsupported browser for cookies: {val}')
    return val


def _validate_format_id(raw, allow_special=()):
    """Validate a yt-dlp format_id against a strict character allowlist."""
    val = (raw or '').strip()
    if not val or val in allow_special:
        return val
    if not YTDLP_FORMAT_ID_RE.match(val):
        raise ValueError('Invalid format ID.')
    return val


def _estimate_size(fmt, duration):
    """Return approximate byte size for a yt-dlp format entry, or None."""
    size = fmt.get('filesize') or fmt.get('filesize_approx')
    if size:
        return int(size)
    tbr = fmt.get('tbr') or fmt.get('abr') or fmt.get('vbr')
    if tbr and duration:
        return int(float(tbr) * 1000 / 8 * float(duration))
    return None


def _extract_ytdlp_options(info):
    """Summarize metadata, deduplicated video resolutions (with Premium priority), and audio qualities."""
    duration = info.get('duration')
    meta = {
        'title': info.get('title') or 'video',
        'uploader': info.get('uploader') or info.get('channel') or info.get('extractor_key') or '',
        'duration': duration,
        'thumbnail': info.get('thumbnail') or '',
    }

    raw_formats = info.get('formats') or []
    # Prefer usable streams over MISSING POT formats whenever valid formats exist.
    usable_formats = [
        f for f in raw_formats
        if 'missing pot' not in str(f.get('format_note') or '').lower()
    ]
    formats_to_scan = usable_formats if usable_formats else raw_formats

    by_bucket = {}
    audio_candidates = []
    playable_count = 0

    for fmt in formats_to_scan:
        ext = (fmt.get('ext') or '').lower()
        if ext == 'mhtml' or fmt.get('protocol') == 'mhtml' or fmt.get('format_note') == 'storyboard':
            continue
        playable_count += 1

        fmt_id = str(fmt.get('format_id') or '')
        base_itag = fmt_id.split('-')[0]
        note = str(fmt.get('format_note') or '')
        fmt_desc = str(fmt.get('format') or '')
        vcodec = fmt.get('vcodec')
        acodec = fmt.get('acodec')
        has_video = (vcodec not in (None, 'none')) or (
            fmt.get('height') is not None and fmt.get('video_ext') != 'none'
        )
        has_audio = (
            (acodec not in (None, 'none'))
            or (fmt.get('resolution') == 'audio only' and fmt.get('audio_ext') not in (None, 'none'))
            or (fmt.get('audio_ext') not in (None, 'none') and not has_video)
        )

        if has_video and fmt.get('height'):
            h = int(fmt['height'])
            fps = int(round(fmt['fps'])) if fmt.get('fps') else 0
            is_video_only = not has_audio
            is_premium = (
                'premium' in note.lower()
                or 'premium' in fmt_desc.lower()
                or base_itag in ('616', '356')
            )
            dyn = str(fmt.get('dynamic_range') or '')
            is_hdr = bool(dyn and dyn.upper() != 'SDR')
            tbr = float(fmt.get('tbr') or fmt.get('vbr') or 0)
            size = _estimate_size(fmt, duration)

            # Separate Premium enhanced-bitrate streams from standard streams at the same height.
            # Within a bucket, rank true highest quality first (video-only, HDR, FPS, bitrate).
            bucket = (h, is_premium)
            score = (1 if is_video_only else 0, 1 if is_hdr else 0, fps, tbr)
            cur = by_bucket.get(bucket)
            if cur is None or score > cur['_score']:
                short_vc = (vcodec or '').split('.')[0] if vcodec not in (None, 'none') else ext
                base_lbl = f"{h}p{fps}" if fps > 30 else f"{h}p"
                label = f"{base_lbl} Premium" if is_premium else base_lbl
                by_bucket[bucket] = {
                    'id': fmt_id,
                    'height': h,
                    'fps': fps,
                    'hdr': is_hdr,
                    'is_premium': is_premium,
                    'label': label,
                    'vcodec': short_vc,
                    'tbr': int(round(tbr)) if tbr else 0,
                    'ext': ext,
                    'size': size,
                    'muxed_only': not is_video_only,
                    '_score': score,
                }
            elif is_video_only and cur['muxed_only']:
                cur['muxed_only'] = False

        elif has_audio and not has_video:
            abr = int(round(fmt.get('abr') or fmt.get('tbr') or 0))
            if not abr and note:
                m_br = re.search(r'(\d+)\s*k(?:bps)?\b', note, re.IGNORECASE)
                if m_br:
                    abr = int(m_br.group(1))
            audio_channels = int(fmt.get('audio_channels') or 0)
            note_l = note.lower()
            is_yt_premium_audio = (
                'premium' in note_l
                or 'premium' in fmt_desc.lower()
                or base_itag in ('235', '141', '774')
            )
            is_high_audio = (
                is_yt_premium_audio
                or bool(re.search(r'\bhigh\b', note_l))
                or abr >= 200
                or base_itag in ('258', '256', '328', '380')
                or audio_channels >= 6
            )
            lang = (fmt.get('language') or '').strip()
            lang_pref = int(fmt.get('language_preference') or 0)
            if '(original)' in note_l:
                lang_pref = max(lang_pref, 10)
            elif '(default)' in note_l:
                lang_pref = max(lang_pref, 5)
            is_drc = 'drc' in note_l or fmt_id.endswith('-drc')

            if acodec and acodec != 'none':
                codec = acodec.split('.')[0]
                if codec == 'mp4a':
                    codec = 'aac'
                base_label = f"{abr}k {codec}" if abr else codec
            else:
                clean_note = re.sub(r'\b(premium|high|medium|low|ultralow|drc)\b', '', note, flags=re.IGNORECASE).strip(' ,()-')
                codec = clean_note or ext or 'audio'
                base_label = f"{abr}k {codec}" if (abr and codec and not re.search(r'\d+\s*k', codec, re.IGNORECASE)) else (clean_note or (f"{abr}k {ext}" if abr else codec))
            if audio_channels >= 6 and '5.1' not in base_label:
                base_label += ' 5.1'
            if is_yt_premium_audio:
                label = f"{base_label} Premium" if base_label else 'Premium Audio'
            elif is_high_audio:
                label = f"{base_label} High" if base_label else 'High Audio'
            else:
                label = base_label

            size = _estimate_size(fmt, duration)
            key = (codec, abr, audio_channels, lang, is_yt_premium_audio, is_high_audio)
            score = (
                lang_pref,
                0 if is_drc else 1,
                1 if is_yt_premium_audio else 0,
                1 if is_high_audio else 0,
                abr or float(fmt.get('tbr') or 0),
                audio_channels,
                size or 0,
            )
            audio_candidates.append((key, score, {
                'id': fmt_id,
                'label': label,
                'abr': abr,
                'codec': codec,
                'channels': audio_channels,
                'is_premium': is_high_audio,
                'tier': 'premium' if is_yt_premium_audio else ('high' if is_high_audio else 'standard'),
                'ext': ext,
                'lang': lang,
                'lang_pref': lang_pref,
                'is_drc': is_drc,
                'size': size,
            }))

    videos = []
    for bucket in sorted(by_bucket.keys(), key=lambda b: (b[0], 1 if b[1] else 0), reverse=True):
        entry = by_bucket[bucket]
        entry.pop('_score', None)
        videos.append(entry)

    if not videos:
        videos = [{
            'id': '',
            'height': None,
            'fps': 0,
            'hdr': False,
            'is_premium': False,
            'label': 'Best',
            'vcodec': '',
            'tbr': 0,
            'ext': (info.get('ext') or 'mp4').lower(),
            'size': _estimate_size(info, duration),
            'muxed_only': True,
        }]

    # Deduplicate audio tracks; prefer original/default language, then Premium & highest bitrate.
    best_audio_by_key = {}
    for key, score, item in audio_candidates:
        prev = best_audio_by_key.get(key)
        if prev is None or score > prev[0]:
            best_audio_by_key[key] = (score, item)

    distinct_langs = {item['lang'] for _, item in best_audio_by_key.values() if item['lang']}
    tier_rank = {'premium': 2, 'high': 1, 'standard': 0}
    sorted_audio = sorted(
        best_audio_by_key.values(),
        key=lambda x: (
            x[1]['lang_pref'],
            tier_rank.get(x[1]['tier'], 0),
            0 if x[1]['is_drc'] else 1,
            x[1]['abr'],
            x[1]['size'] or 0,
        ),
        reverse=True,
    )
    audios = []
    for _, item in sorted_audio[:8]:
        out_item = dict(item)
        if len(distinct_langs) > 1 and out_item['lang']:
            out_item['label'] = f"{out_item['label']} ({out_item['lang']})"
        out_item.pop('lang_pref', None)
        out_item.pop('is_drc', None)
        audios.append(out_item)

    if not raw_formats and info.get('url'):
        playable_count = 1

    return {
        'meta': meta,
        'videos': videos,
        'audios': audios,
        'playable_count': playable_count,
        'has_premium': any(v['is_premium'] for v in videos) or any(a['is_premium'] for a in audios),
        'popular_formats': YTDLP_POPULAR_FORMATS,
    }


def _build_ytdlp_format_args(video_id, height, audio_id, out_format, muxed_only=False):
    """Build yt-dlp -f and container/postprocess flags and return (args, mode)."""
    if out_format in ('mp3', 'm4a'):
        if audio_id and audio_id not in ('best', 'none'):
            fmt = f"{audio_id}/ba/b"
        else:
            fmt = 'ba/b'
        return ['-f', fmt, '-x', '--audio-format', out_format, '--audio-quality', '0'], 'a'

    if audio_id == 'none':
        if video_id:
            fmt = f"{video_id}/bv*[height={height}]/bv*/b" if height is not None else f"{video_id}/bv*/b"
        elif height is not None:
            fmt = f"bv[height={height}]/bv*[height={height}]/bv*[height<={height}]/b[height<={height}]"
        else:
            fmt = 'bv*/b'
        return ['-f', fmt, '--remux-video', out_format], 'v'

    # Keep true highest audio quality (e.g. 256k Premium AAC/Opus) when 'best' is chosen,
    # and fall back cleanly to 'ba' if a specific format_id becomes unavailable.
    a_sel = f'({audio_id}/ba)' if (audio_id and audio_id != 'best') else 'ba'

    if video_id:
        if muxed_only:
            fmt = f"{video_id}/b[height={height}]/bv*+ba/b" if height is not None else f"{video_id}/bv*+ba/b"
        elif height is not None:
            fmt = (
                f"{video_id}+{a_sel}/"
                f"bv[height={height}]+{a_sel}/"
                f"bv*[height={height}]+{a_sel}/"
                f"b[height={height}]/bv*+ba/b"
            )
        else:
            fmt = f"{video_id}+{a_sel}/bv*+{a_sel}/bv*+ba/b"
    elif height is not None:
        fmt = (
            f"bv[height={height}]+{a_sel}/"
            f"bv*[height={height}]+{a_sel}/"
            f"b[height={height}]/"
            f"bv*[height<={height}]+{a_sel}/"
            f"b[height<={height}]/bv*+ba/b"
        )
    else:
        fmt = f"bv*+{a_sel}/bv*+ba/b" if a_sel != 'ba' else 'bv*+ba/b'

    return ['-f', fmt, '--merge-output-format', out_format, '--remux-video', out_format], 'va'


@app.route('/ytdlp/browsers', methods=['GET'])
def ytdlp_browsers():
    rt_name, _ = _find_js_runtime()
    return jsonify({
        'browsers': list(YTDLP_ALLOWED_BROWSERS),
        'detected': _detect_installed_browsers(),
        'js_runtime': rt_name,
    })


@app.route('/ytdlp/info', methods=['POST'])
def ytdlp_info():
    ytdlp_bin = _find_ytdlp()
    if not ytdlp_bin:
        return jsonify({'success': False, 'error': 'yt-dlp was not found on PATH or in ~/.local/bin.'})

    data = request.get_json(force=True)
    try:
        url = _validate_http_url(data.get('url'))
        cookies_browser = _validate_cookies_browser(data.get('cookies_browser'))
    except ValueError as e:
        return jsonify({'success': False, 'error': str(e)})

    use_cookies = (cookies_browser != 'none') and _is_youtube_url(url)
    js_args, rt_name = _ytdlp_js_args()
    cmd = [*_ytdlp_cmd(ytdlp_bin), '-J', '--no-playlist', *js_args]
    if use_cookies:
        cmd += ['--cookies-from-browser', cookies_browser, '--extractor-args', 'youtube:player_client=default,web_music']
    cmd += ['--', url]

    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            errors='replace',
            timeout=45,
            env=_ytdlp_env(),
        )
    except subprocess.TimeoutExpired:
        return jsonify({'success': False, 'error': 'Timed out while fetching video info. Try again.'})
    except OSError as e:
        return jsonify({'success': False, 'error': f'Could not run yt-dlp: {e}'})

    if result.returncode != 0 or not (result.stdout or '').strip():
        return jsonify({
            'success': False,
            'error': _format_ytdlp_error(
                result.stderr,
                'Could not fetch formats for this URL.',
                used_cookies=use_cookies,
                has_js_runtime=bool(rt_name),
            ),
        })

    try:
        info = json.loads(result.stdout)
    except json.JSONDecodeError:
        return jsonify({'success': False, 'error': 'yt-dlp returned invalid metadata JSON.'})

    payload = _extract_ytdlp_options(info)
    warnings = _extract_ytdlp_warnings(result.stderr)
    if use_cookies and not rt_name and payload['playable_count'] == 0:
        return jsonify({
            'success': False,
            'error': (
                'YouTube Premium cookies need Deno (a JavaScript runtime) in yt-dlp 2026.11.23 to unlock video/audio streams. '
                'Install Deno in your terminal: curl -fsSL https://deno.land/install.sh | sh  (then click Fetch Qualities again — no server restart needed). '
                'Or switch YouTube cookies to Off (Public) for non-Premium downloads.'
            ),
        })
    if _is_youtube_url(url) and not rt_name and not warnings:
        warnings.append(
            'Deno JS runtime not found — install Deno (curl -fsSL https://deno.land/install.sh | sh) to unlock all YouTube Premium formats.'
        )
    payload['success'] = True
    payload['cookies_browser'] = cookies_browser
    payload['cookies_used'] = use_cookies
    payload['js_runtime'] = rt_name
    payload['warnings'] = warnings
    return jsonify(payload)


@app.route('/ytdlp/download', methods=['POST'])
def ytdlp_download():
    ytdlp_bin = _find_ytdlp()
    if not ytdlp_bin:
        return jsonify({'success': False, 'error': 'yt-dlp was not found on PATH or in ~/.local/bin.'})

    data = request.get_json(force=True)
    try:
        url = _validate_http_url(data.get('url'))
        cookies_browser = _validate_cookies_browser(data.get('cookies_browser'))
        video_id = _validate_format_id(data.get('video_id') or '')
        audio_id = _validate_format_id(data.get('audio_id') or 'best', allow_special=('best', 'none')) or 'best'
    except ValueError as e:
        return jsonify({'success': False, 'error': str(e)})

    out_format = (data.get('out_format') or 'mp4').strip().lower()
    if out_format not in YTDLP_ALLOWED_FORMATS:
        return jsonify({'success': False, 'error': f'Unsupported output format: {out_format}'})

    raw_height = data.get('height')
    if raw_height in (None, '', 'best'):
        height = None
    else:
        try:
            height = int(raw_height)
        except (TypeError, ValueError):
            return jsonify({'success': False, 'error': 'Invalid resolution value.'})

    muxed_only = bool(data.get('muxed_only'))
    safe_name = _sanitize_filename(data.get('output_name') or '')

    job_id = str(uuid.uuid4())
    os.makedirs('downloads', exist_ok=True)
    work_dir = os.path.join('work', f'yt_{job_id}')
    os.makedirs(work_dir, exist_ok=True)

    fmt_args, mode = _build_ytdlp_format_args(video_id, height, audio_id, out_format, muxed_only=muxed_only)
    out_tmpl = f"{safe_name}.%(ext)s" if safe_name else "%(title).120B.%(ext)s"

    js_args, rt_name = _ytdlp_js_args()
    cmd = [
        *_ytdlp_cmd(ytdlp_bin),
        '--no-playlist',
        '--force-overwrites',
        '--windows-filenames',
        '--newline',
        '--progress',
        '-P', f'temp:{work_dir}',
        '-P', 'home:downloads',
        '-o', out_tmpl,
        '--progress-template', 'download:DL:%(info.format_id)s|%(info.vcodec)s|%(info.acodec)s|%(progress)j',
        '--progress-template', 'postprocess:PP:%(progress)j||%(info.filepath)s',
        *js_args,
    ]
    use_cookies = (cookies_browser != 'none') and _is_youtube_url(url)
    if use_cookies:
        cmd += ['--cookies-from-browser', cookies_browser, '--extractor-args', 'youtube:player_client=default,web_music']
    cmd += [*fmt_args, '--', url]

    yt_jobs[job_id] = {
        'status': 'running',
        'stage': 'prepare',
        'mode': mode,
        'pct': 0,
        'msg': 'Starting yt-dlp…',
        'total': 0,
        'done': 0,
        'combined': 0,
        'segs': '',
        'bytes': 0,
        'total_bytes': 0,
        'speed': None,
        'eta': None,
        'v_text': '0%',
        'a_text': '–',
        'm_text': '–',
        'file': None,
        'cancelled': False,
        'proc': None,
    }

    thread = threading.Thread(
        target=_ytdlp_worker,
        args=(job_id, cmd, work_dir, mode, out_format, safe_name, use_cookies, bool(rt_name)),
        daemon=True,
    )
    thread.start()

    return jsonify({'job_id': job_id})


def _ytdlp_worker(job_id, cmd, work_dir, mode, out_format, safe_name, used_cookies=False, has_js_runtime=True):
    """Run yt-dlp subprocess and translate progress lines into live chunk state."""
    job = yt_jobs[job_id]
    stderr_lines = []
    final_basename = None
    finished_bytes = 0
    seen_files = []
    stream_frags = {}
    VIRTUAL_CELLS = 50

    def _read_stderr(pipe):
        for ln in pipe:
            s = ln.strip()
            if s:
                stderr_lines.append(s)
                if len(stderr_lines) > 20:
                    stderr_lines.pop(0)

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            errors='replace',
            bufsize=1,
            env=_ytdlp_env(),
        )
        job['proc'] = proc
        err_thread = threading.Thread(target=_read_stderr, args=(proc.stderr,), daemon=True)
        err_thread.start()

        for raw_line in proc.stdout:
            if job['cancelled']:
                break
            line = raw_line.rstrip('\r\n')

            if line.startswith('DL:'):
                parts = line[3:].split('|', 3)
                if len(parts) != 4:
                    continue
                _, vcodec, acodec, payload_raw = parts
                try:
                    p = json.loads(payload_raw)
                except json.JSONDecodeError:
                    continue

                fname = p.get('filename') or ''
                if fname and fname not in seen_files:
                    seen_files.append(fname)
                    if not final_basename:
                        final_basename = os.path.basename(fname)

                # Identify whether this stream is video or audio.
                if mode == 'a' or vcodec == 'none':
                    role = 'audio'
                elif vcodec not in ('none', 'NA', '', None) and acodec == 'none':
                    role = 'video'
                elif len(seen_files) >= 2 and mode == 'va':
                    role = 'audio'
                else:
                    role = 'video'

                job['stage'] = role
                dl_status = p.get('status')
                cur_bytes = int(p.get('downloaded_bytes') or 0)
                est_total = int(p.get('total_bytes') or p.get('total_bytes_estimate') or 0)
                frag_count = int(p.get('fragment_count') or 0)
                frag_idx = int(p.get('fragment_index') or 0)
                if frag_count > 0:
                    stream_frags[fname] = frag_count
                elif fname in stream_frags:
                    frag_count = stream_frags[fname]

                if frag_count > 0:
                    if dl_status == 'finished':
                        done_n = frag_count
                        segs = '2' * frag_count
                    else:
                        done_n = max(0, min(frag_idx, frag_count))
                        rem = max(0, frag_count - done_n - 1)
                        segs = ('2' * done_n) + ('1' if done_n < frag_count else '') + ('0' * rem)
                    total_n = frag_count
                    step_label = f"{done_n}/{frag_count}"
                    stream_pct = (done_n / frag_count) * 100
                else:
                    if dl_status == 'finished':
                        frac = 1.0
                    elif est_total > 0:
                        frac = min(1.0, cur_bytes / est_total)
                    else:
                        frac = min(1.0, float(p.get('_percent') or 0) / 100.0)
                    done_n = min(VIRTUAL_CELLS, int(frac * VIRTUAL_CELLS))
                    rem = max(0, VIRTUAL_CELLS - done_n - 1)
                    segs = ('2' * done_n) + ('1' if done_n < VIRTUAL_CELLS else '') + ('0' * rem)
                    total_n = VIRTUAL_CELLS
                    step_label = f"{int(round(frac * 100))}%"
                    stream_pct = frac * 100

                job['total'] = total_n
                job['done'] = done_n
                job['segs'] = segs
                job['bytes'] = finished_bytes + cur_bytes
                job['total_bytes'] = est_total
                job['speed'] = p.get('speed')
                job['eta'] = p.get('eta')

                if role == 'video':
                    job['v_text'] = '✓' if dl_status == 'finished' else step_label
                    job['pct'] = int(stream_pct * (0.65 if mode == 'va' else 0.90))
                    job['msg'] = 'Downloading video…'
                else:
                    if mode == 'va':
                        job['v_text'] = '✓'
                        job['pct'] = 65 + int(stream_pct * 0.25)
                    else:
                        job['pct'] = int(stream_pct * 0.90)
                    job['a_text'] = '✓' if dl_status == 'finished' else step_label
                    job['msg'] = 'Downloading audio…'

                if dl_status == 'finished':
                    finished_bytes += cur_bytes

            elif line.startswith('PP:'):
                body = line[3:]
                pp_json, _, fp = body.partition('||')
                try:
                    pp = json.loads(pp_json)
                except json.JSONDecodeError:
                    pp = {}
                if fp and fp != 'NA':
                    final_basename = os.path.basename(fp)

                pp_name = pp.get('postprocessor') or ''
                job['stage'] = 'merge'
                if mode == 'va':
                    job['v_text'] = '✓'
                    job['a_text'] = '✓'
                elif mode == 'a':
                    job['a_text'] = '✓'
                else:
                    job['v_text'] = '✓'
                job['m_text'] = '…'
                job['pct'] = 95
                if job['total']:
                    job['done'] = job['total']
                    job['combined'] = job['total']
                    job['segs'] = '2' * job['total']
                job['speed'] = None
                job['eta'] = None
                if 'ExtractAudio' in pp_name:
                    job['msg'] = f'Converting audio to {out_format.upper()}…'
                elif 'Merger' in pp_name:
                    job['msg'] = 'Merging video and audio…'
                elif 'Remux' in pp_name:
                    job['msg'] = f'Remuxing to {out_format.upper()}…'
                else:
                    job['msg'] = 'Finalizing file…'

        rc = proc.wait()
        err_thread.join(timeout=2)

        if job['cancelled']:
            job['status'] = 'cancelled'
            job['msg'] = 'Download cancelled.'
            return

        if rc != 0:
            raise RuntimeError(
                _format_ytdlp_error(
                    '\n'.join(stderr_lines),
                    f'yt-dlp exited with code {rc}',
                    used_cookies=used_cookies,
                    has_js_runtime=has_js_runtime,
                )
            )

        # Verify actual file in downloads/.
        chosen_file = None
        if safe_name and os.path.exists(os.path.join('downloads', f"{safe_name}.{out_format}")):
            chosen_file = f"{safe_name}.{out_format}"
        elif final_basename and os.path.exists(os.path.join('downloads', final_basename)):
            chosen_file = final_basename
        elif final_basename:
            stem = os.path.splitext(final_basename)[0]
            stem = re.sub(r'\.f[0-9A-Za-z_-]+$', '', stem)
            candidate = f"{stem}.{out_format}"
            if os.path.exists(os.path.join('downloads', candidate)):
                chosen_file = candidate
            else:
                chosen_file = final_basename

        job['stage'] = 'done'
        job['status'] = 'done'
        job['pct'] = 100
        job['m_text'] = '✓'
        if job['total']:
            job['done'] = job['total']
            job['combined'] = job['total']
            job['segs'] = '2' * job['total']
        job['speed'] = None
        job['eta'] = None
        job['file'] = chosen_file or f"{safe_name or 'video'}.{out_format}"
        job['msg'] = 'Done!'

    except Exception as e:
        if job['cancelled']:
            job['status'] = 'cancelled'
            job['msg'] = 'Download cancelled.'
        else:
            job['status'] = 'error'
            job['msg'] = str(e)
    finally:
        job['proc'] = None
        shutil.rmtree(work_dir, ignore_errors=True)


@app.route('/ytdlp/cancel/<job_id>', methods=['POST'])
def ytdlp_cancel(job_id):
    job = yt_jobs.get(job_id)
    if not job:
        return jsonify({'success': False, 'error': 'Job not found.'})
    job['cancelled'] = True
    proc = job.get('proc')
    if proc and proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
        except OSError:
            pass
    return jsonify({'success': True})


@app.route('/ytdlp/progress/<job_id>')
def ytdlp_progress(job_id):
    def generate():
        if job_id not in yt_jobs:
            yield f"data: {json.dumps({'pct': 0, 'msg': 'Job not found.', 'status': 'error'})}\n\n"
            yield "data: [DONE]\n\n"
            return

        while True:
            job = yt_jobs[job_id]
            payload = {
                'status': job['status'],
                'stage': job['stage'],
                'mode': job['mode'],
                'pct': job['pct'],
                'msg': job['msg'],
                'total': job['total'],
                'done': job['done'],
                'combined': job['combined'],
                'segs': job['segs'],
                'bytes': job['bytes'],
                'total_bytes': job['total_bytes'],
                'speed': job['speed'],
                'eta': job['eta'],
                'v_text': job['v_text'],
                'a_text': job['a_text'],
                'm_text': job['m_text'],
                'file': job['file'],
            }
            yield f"data: {json.dumps(payload)}\n\n"

            if job['status'] in ('done', 'error', 'cancelled'):
                yield "data: [DONE]\n\n"
                yt_jobs.pop(job_id, None)
                return

            time.sleep(0.3)

    return Response(generate(), mimetype='text/event-stream',
                    headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})


if __name__ == '__main__':
    print("\nServer is running. Open http://127.0.0.1:5000 in your browser.")
    app.run(host='0.0.0.0', port=5000)




